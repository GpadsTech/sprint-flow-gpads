# Produção do SprintFlow

## Finalidade e estado

Este documento descreve como operar a aplicação independente SprintFlow. Ele não declara a aplicação liberada para produção: os gates de código, migração, segurança, dados e infraestrutura ainda precisam ser atendidos.

> **Hospedagem confirmada: Vercel.** O alvo final aprovado é a Vercel, com PostgreSQL e storage S3 do Supabase. O guia de publicação correspondente é [VERCEL_DEPLOY.md](VERCEL_DEPLOY.md). Este documento cobre o modelo de processo Node.js autohospedado, que permanece disponível para environments de staging ou para uma reversão de infraestrutura.

> **Cutover de dados bloqueado.** O backup de referência contém seis coleções; `BacklogItem`, `Meeting`, `TaskActivity` e `TimeEntry` ainda não foram fornecidas nem importadas. As 27 ocorrências órfãs em 9 valores são preservadas literalmente e aguardam reconciliação e aprovação formal. Os 10 arquivos legados foram extraídos, mas sua persistência no storage de destino ainda não foi comprovada. A plataforma antiga está desativada: nenhuma autenticação, extração remota ou publicação por ela faz parte do fluxo. As quatro coleções dependem de um artefato alternativo fornecido pelo responsável por dados ou de uma decisão formal de aceitá-las como indisponíveis. Consulte [MIGRATION_RUNBOOK.md](MIGRATION_RUNBOOK.md).

O frontend e a API usam a mesma origem. O frontend consome somente `/api`; o edge separa rotas de API/health do conteúdo estático.

```text
Internet
  │
  ▼
CDN / WAF / proxy reverso HTTPS
  ├── /api/*                         ──► Fastify (`npm start`)
  ├── /health, /api/health           ──► Fastify
  └── demais rotas SPA               ──► dist/ (backend por padrão; host estático opcional)
                                               │
                         ┌─────────────────────┼──────────────────────┐
                         ▼                     ▼                      ▼
                    PostgreSQL          storage S3/local        SMTP/OIDC/SMS/LLM
                                               │
                                      worker de e-mail (lote)
```

O backend serve a SPA a partir de `dist/` quando `SERVE_FRONTEND=true`. Esse é o padrão em produção; em desenvolvimento o padrão é `false`, porque o Vite serve a SPA. A publicação em host estático separado continua possível com `SERVE_FRONTEND=false` e configuração equivalente no edge.

O WAF e a limitação global de taxa no edge são controles de infraestrutura ainda não implementados no repositório. O runtime independente possui limitadores de taxa para fluxos de autenticação, armazenados no PostgreSQL; eles não equivalem à proteção global de todas as rotas HTTP.

Para funções serverless, siga o [guia da Vercel](VERCEL_DEPLOY.md), que usa
`server.js`, Supabase PostgreSQL e S3. As instruções de processo persistente
abaixo usam `server/index.js` via `npm start`.

O padrão `SERVE_FRONTEND=true` só se aplica em produção quando a variável é
omitida. O `.env.example` define `false`; ao reutilizar sua configuração,
defina explicitamente `true` para servir a SPA pelo backend.

## Responsabilidades

| Papel | Responsabilidades |
|---|---|
| Responsável pela aplicação | aprova funcionalidade, smoke tests, cutover e rollback; mantém o responsável por dados |
| Operador de plataforma | implantação, segredos, banco, rede, TLS, agendador, backups, restauração e monitoração |
| Desenvolvedor | código, migrações, testes, correções e análise de incidente técnico |
| Segurança | aprova checklist, limitação de taxa, hardening, resposta a vulnerabilidade e rotação de chaves |
| Responsável por dados | classifica dados, define retenção, aprova exportação/importação e rollback de dados |
| Responsável pela liberação | agenda janela, registra decisões, aprova smoke tests e comunica usuários |

Uma pessoa pode acumular papéis em uma equipe pequena, mas as aprovações devem ser explícitas e registradas.

## Requisitos de infraestrutura

### API

- Node.js `>=22.0.0`;
- processo de longa execução gerenciado por serviços, orquestrador ou equivalente;
- réplicas sem estado de aplicação, apontando para o mesmo PostgreSQL;
- `SESSION_SECRET` e `ENCRYPTION_KEY` idênticos entre réplicas;
- verificações de vivacidade/prontidão usando `/health` e `/api/health`;
- encerramento gracioso: o processo trata `SIGINT`/`SIGTERM` e fecha o pool PostgreSQL;
- logs em stdout, coletados pela infraestrutura;
- conta de serviço sem privilégio administrativo no banco.

O repositório não inclui Dockerfile, unit file, Helm chart, Terraform ou pipeline. Docker não é requisito do projeto. Esses artefatos de implantação são responsabilidade da plataforma escolhida.

### Frontend

- `dist/` gerado por `npm run build:web`;
- no modelo integrado, `SERVE_FRONTEND=true` serve `STATIC_DIR`; no modelo separado, o edge publica `dist/`;
- política de cache: `index.html` sem cache; assets com hash podem ter cache longo;
- no modelo integrado, o fallback SPA atende somente rotas de navegação; no separado, configure o fallback no edge sem encaminhar `/api/*` ao frontend;
- CSP e demais cabeçalhos no edge/proxy reverso, não apenas no servidor de desenvolvimento do Vite.

### PostgreSQL

- PostgreSQL gerenciado ou autogerido com backup, retenção, TLS e controle de acesso;
- papel da aplicação com menor privilégio;
- banco/schema isolado da aplicação;
- espaço suficiente para crescimento de tarefas, atividades, apontamentos, outbox e metadados de arquivos;
- política de vacuum, monitoramento de locks/replicação e recuperação pontual no tempo;
- acesso ao banco e ao backup restrito.

A versão mínima de PostgreSQL não está declarada no projeto e deve ser definida/testada pela plataforma. PGlite serve para regressão local de migração/importação, não para aprovação de produção.

### Storage

Para produção com múltiplas réplicas, prefira S3 compatível:

- bucket privado, com bloqueio de acesso público;
- IAM limitado a `GetObject`, `PutObject`, `DeleteObject` e `HeadObject` no prefixo da aplicação;
- `S3_ENDPOINT` somente quando usar serviço compatível não AWS;
- `S3_FORCE_PATH_STYLE=true` quando o endpoint/path addressing exigir;
- SSE habilitado; a aplicação solicita `AES256` ao escrever;
- versionamento/lifecycle conforme retenção e rollback;
- replicação/backup testado conforme RPO/RTO.

O driver local só é aceitável para desenvolvimento ou host único com volume persistente, backup, permissões do sistema de arquivos e plano de restauração bem definidos.

### SMTP

- host, porta e TLS compatíveis com `SMTP_SECURE`;
- autenticação quando o provedor exigir;
- remetente `SMTP_FROM` autorizado;
- SPF, DKIM e DMARC configurados no domínio;
- retenção da outbox, alertas de falha e política de reprocessamento definidas;
- worker agendado.

SMTP é opcional no código, mas obrigatório para que OTP, convite, reset e notificações sejam entregues. Sem SMTP, as mensagens ficam na outbox.

### SMS, OIDC e LLM

- SMS usa webhook genérico; `SMS_WEBHOOK_URL` e `SMS_WEBHOOK_TOKEN` são obrigatórios para habilitá-lo;
- OIDC é opcional e por provedor; registre exatamente as URIs de redirecionamento públicas;
- LLM é opcional; o endpoint deve aceitar `POST /chat/completions`, devolver `choices[0].message.content` com JSON e atender ao schema esperado;
- nunca exponha `LLM_API_KEY`, `SMS_WEBHOOK_TOKEN` ou segredos de cliente ao frontend.

## Configuração de produção

### Obrigatória em todas as réplicas

| Variável | Requisito |
|---|---|
| `DATABASE_URL` | conexão do PostgreSQL de produção |
| `SESSION_SECRET` | segredo único, forte, 32+ caracteres, estável entre réplicas e versões |
| `ENCRYPTION_KEY` | segredo único, forte, 32+ caracteres, diferente de `SESSION_SECRET`, estável entre réplicas |
| `COOKIE_SECURE` | `true` |
| `APP_ORIGIN` | URL HTTPS do frontend |

A API recusa a inicialização se qualquer um desses gates não for atendido. Endpoints externos sensíveis configurados — `API_BASE_URL`, `SMS_WEBHOOK_URL`, `LLM_BASE_URL`, `S3_ENDPOINT` e emissores OIDC — também devem usar HTTPS em produção.

### Condicional/recomendada

- `API_BASE_URL` com a URL pública da API para callbacks OIDC; se omitida, o runtime usa `APP_ORIGIN`;
- `ALLOWED_ORIGINS` para origens adicionais explicitamente permitidas;
- `TRUSTED_PROXY_CIDRS` com os CIDRs dos proxies confiáveis quando houver proxy reverso;
- `SERVE_FRONTEND=true` no modelo de processo único; `false` somente com host estático separado;
- `STATIC_DIR` quando a SPA não estiver no diretório padrão `<raiz-do-projeto>/dist`;
- `DATABASE_SSL=true` quando o provedor oferece TLS válido;
- `STORAGE_DRIVER=s3` e variáveis S3 em produção;
- `SMTP_*` quando e-mail faz parte do aceite;
- `OIDC_*` somente para provedores habilitados;
- `SMS_WEBHOOK_*` somente quando SMS MFA for habilitado;
- `LLM_*` somente se a importação Markdown estiver no escopo habilitado.

O modelo completo está em [`.env.example`](../.env.example). Nunca copie o arquivo para a imagem; injete os valores pelo gerenciador de segredos.

## Build e artefato

### Estágio de build

```bash
npm ci
npm run build
```

`npm run build` executa:

- `build:web`: gera a SPA em `dist/`;
- `build:api`: `node --check server/index.js` e `node --check server.js`; não empacota a API.

O artefato de runtime precisa incluir:

- `server/`;
- `dist/` quando `SERVE_FRONTEND=true`;
- `package.json` e `package-lock.json`;
- arquivos de configuração necessários à operação.

### Dependências de runtime

Em ambiente limpo:

```bash
npm ci --omit=dev
```

Não copie `node_modules` do build sem validar o lockfile e o sistema de arquivos de destino.

## Implantação

### Fluxo recomendado

1. aprove a versão e o commit exatos; registre checksums do artefato;
2. rode os gates:

   ```bash
   npm ci
   npm run check
   ```

3. gere o frontend:

   ```bash
   npm run build:web
   ```

4. crie imagem/artefato de runtime com dependências de produção;
5. injete segredos pelo gerenciador de segredos; não copie `.env` para a imagem;
6. aplique as migrações antes de substituir a API:

   ```bash
   npm run db:migrate
   ```

7. mantenha `dist/` no artefato para o servidor estático integrado ou publique-o no host estático separado;
8. inicie/reinicie a API:

   ```bash
   npm start
   ```

9. agende o worker de e-mail:

   ```bash
   node server/workers/email-worker.js
   ```

10. execute health checks e smoke tests;
11. libere tráfego gradualmente e observe logs/erros.

No modelo recomendado, `npm start` executa um processo único que serve API e `dist/`. Para usar host estático separado, defina `SERVE_FRONTEND=false` e configure o edge para separar `/api/*`, `/health` e `/api/health` do frontend. Não misture as duas formas sem validar cache, cabeçalhos, fallback SPA e rotas de API.

## Migrações

- as migrações ficam em `server/db/migrations/*.sql`;
- `npm run db:migrate` ordena por nome, calcula SHA-256, registra em `schema_migrations` e rejeita alteração de migração já aplicada;
- cada migração roda em transação própria;
- não edite uma migração aplicada; crie uma migração nova;
- não há migrações `down`; rollback de schema exige nova migração corretiva ou restauração;
- tire backup antes de migração destrutiva;
- em múltiplas réplicas, execute uma vez para evitar corrida.

Ordem atual:

1. `001_initial.sql`;
2. `002_legacy_file_metadata.sql`;
3. `003_task_hours_baseline.sql`;
4. `004_security_hardening.sql`;
5. `005_auth_hardening.sql` — vínculo do fluxo OIDC ao navegador e dispositivos confiáveis baseados em token revogável e fator MFA.

### Rotação de chaves

- `ENCRYPTION_KEY` é obrigatório em produção, precisa ter 32 caracteres ou mais e deve ser diferente de `SESSION_SECRET`;
- durante uma rotação aprovada, mantenha a chave antiga em `ENCRYPTION_KEY_PREVIOUS`, separada por vírgula, e reinicie todas as réplicas de forma coordenada;
- confirme a leitura dos valores cifrados existentes; o código tenta a chave atual e depois as anteriores;
- não há recifragem automática em massa: reescreva os valores autorizados por procedimento auditável antes de remover a chave anterior;
- a troca de `SESSION_SECRET` invalida sessões e CSRF existentes e deve ser coordenada separadamente; o runtime não aceita uma lista de chaves de sessão anteriores.

O procedimento detalhado e os riscos estão em [SECURITY.md](../SECURITY.md).

## Publicação do frontend

### Opção recomendada: backend servindo `dist/`

1. mantenha `SERVE_FRONTEND=true` (o padrão em produção);
2. confirme que `dist/` existe em `STATIC_DIR` no artefato;
3. confirme que `/` e uma rota SPA carregam `index.html`;
4. confirme que `/api/rota-inexistente` continua retornando 404 JSON;
5. confirme que assets têm cache longo e `index.html` não;
6. confirme propagação de cookies e `Set-Cookie` pelo edge;
7. execute os smoke tests de frontend/API no processo único.

### Opção alternativa: host estático separado

1. defina `SERVE_FRONTEND=false`;
2. publique `dist/` em CDN/object storage;
3. encaminhe `/api/*`, `/health` e `/api/health` à API;
4. encaminhe assets e rotas SPA ao host estático;
5. faça fallback de rota de navegação para `index.html`;
6. não faça fallback de `/api/*` para `index.html`;
7. defina cache e cabeçalhos no edge.

## SMTP e worker de e-mail

Fluxo atual:

1. a API grava em `email_outbox` com status `pending`;
2. o worker reivindica até 50 mensagens com `FOR UPDATE SKIP LOCKED`;
3. em sucesso, status `sent` e `sent_at` são gravados;
4. em falha, status `failed`, `attempts` é incrementado e `available_at` recebe backoff de cinco minutos por tentativa, limitado pelo intervalo calculado;
5. o worker processa somente `pending` e `failed` cujo `available_at` já passou.

O worker é um lote único. Para execução contínua, agende-o em intervalo curto com uma única instância por lote ou garanta que múltiplas instâncias são seguras; o `SKIP LOCKED` reduz a corrida, mas a concorrência precisa ser testada.

Observabilidade mínima:

```sql
SELECT status, count(*), max(created_at) AS oldest
FROM email_outbox
GROUP BY status
ORDER BY status;

SELECT id, status, attempts, available_at, left(last_error, 200) AS error_summary
FROM email_outbox
WHERE status = 'failed'
ORDER BY available_at
LIMIT 50;
```

Não publique a query completa com `html`, `text_body`, `to_email` ou erro de provedor em canais abertos.

## Verificações de saúde

| Endpoint | Semântica | Uso |
|---|---|---|
| `GET /health` | processo Fastify respondeu; não consulta o banco | vivacidade |
| `GET /api/health` | `{ "status": "ok", "database": true|false }`; `database=false` se não há `DATABASE_URL` ou a consulta falha | prontidão/saúde da dependência |

As verificações externas devem:

- usar `/health` para vivacidade;
- usar `/api/health` e exigir `database: true` para prontidão;
- aceitar que os endpoints são públicos e não retornam segredos;
- usar timeout curto e não transformar em polling intenso;
- remover a instância do balanceador quando a API não consegue iniciar.

Não há endpoint dedicado a SMTP, S3, OIDC, SMS ou LLM. Valide esses serviços por testes sintéticos periódicos e alarmes externos.

## Backup e restauração

### O que incluir no backup

- PostgreSQL: todas as tabelas, incluindo `schema_migrations`, sessões, MFA, `files`, limitadores de taxa e `email_outbox` conforme retenção;
- storage local: diretório `LOCAL_STORAGE_PATH`, mantendo a mesma estrutura `files/{id}/{name}`;
- S3: objetos, versionamento e configuração de IAM do ambiente de restauração;
- configuração de implantação e hashes de artefatos, sem segredos nos dumps;
- manifestos de migração e relatórios de auditoria com acesso restrito.

### PostgreSQL

Comandos genéricos; não são scripts do projeto:

```bash
pg_dump --format=custom --no-owner --file=backup.dump "$DATABASE_URL"
pg_restore --clean --if-exists --no-owner --dbname="$RESTORE_DATABASE_URL" backup.dump
```

Adapte flags, papéis e TLS ao provedor. Um dump lógico deve ser complementado por PITR/snapshots conforme o RPO.

### Storage local

Faça snapshot do volume ou cópia preservando metadados e permissões. Teste a restauração em diretório vazio e valide a coexistência com `files.storage_key`.

### S3

Teste a restauração de clone/versão em um bucket separado, preservando objetos e metadados necessários. Restaurar o banco sem objeto, ou o objeto sem metadado, é uma inconsistência.

### Procedimento de restauração testado

1. provisione banco e storage isolados;
2. restaure o dump e, se necessário, aplique as migrações pendentes;
3. restaure/copie os objetos;
4. compare contagens de `files` com objetos esperados;
5. valide hashes do manifesto legado;
6. autentique e baixe uma amostra de arquivos;
7. registre data, operador, duração e resultado;
8. destrua ou segregue o ambiente de teste.

Backup sem restauração testada não satisfaz o gate de produção.

## Rollback

### Aplicação

- mantenha o artefato anterior disponível;
- reverta o proxy para a versão anterior;
- preserve `SESSION_SECRET` para não quebrar sessões/CSRF;
- preserve `ENCRYPTION_KEY` e `ENCRYPTION_KEY_PREVIOUS` conforme a fase da rotação;
- se a versão anterior não puder operar com o schema novo, pare de escrever e faça a restauração do banco conforme decisão do responsável por dados.

### Banco

- não há rollback automático de migração;
- prefira uma migração corretiva somente progressiva;
- para migração destrutiva, restaure o dump imediatamente anterior;
- coordene a restauração com arquivos externos e outbox;
- documente o ponto de perda de dados e o período em que escritas foram bloqueadas.

### Storage

- preserve versões/backup antes de limpar objetos;
- não sobrescreva o storage de rollback antes de validar a versão anterior.

### Critério

Acione rollback quando houver perda de dados, indisponibilidade persistente, corrupção, erro de segurança significativo ou impossibilidade de recuperar sem risco. O responsável pela liberação e o responsável por dados aprovam o corte; o operador executa e registra.

Não existe fallback silencioso para o backup JSON ou para armazenamento do navegador. O procedimento completo está em [MIGRATION_RUNBOOK.md](MIGRATION_RUNBOOK.md).

## Observabilidade

### Disponível hoje

- logs estruturados do Fastify/Pino em stdout, com nível `LOG_LEVEL`;
- mensagens de erro PostgreSQL no pool;
- verificações de saúde;
- estados `pending`, `sending`, `sent`, `failed` e `last_error` na outbox;
- limitadores de taxa persistidos em `rate_limit_buckets`;
- `audit_events` existe no schema, mas o runtime não escreve nessa tabela;
- não há métricas, tracing, dashboards, SLO ou alertas prontos.

### Alertas mínimos a criar na infraestrutura

| Alerta | Condição inicial sugerida | Ação |
|---|---|---|
| API indisponível | liveness falha por 3 janelas | investigar processo/porta |
| Banco indisponível | `/api/health` com `database=false` por 2–5 min | verificar conectividade, pool e provedor |
| Erros 5xx | taxa sobre baseline aprovado | contenção e logs |
| Outbox atrasada | `pending/sending` mais antigo acima do SLA | executar/inspecionar worker e SMTP |
| Outbox falhando | qualquer `failed` recente ou backlog crescente | corrigir credencial/DNS/TLS |
| Atraso de restore | restore excede RTO | escalar responsável de dados/plataforma |
| Segredo perto de expiração | política do secret manager | rotacionar de forma coordenada |
| Disco/fila local | espaço/IO fora do limite | preservar arquivos e expandir volume |

Os limiares acima são pontos de partida, não uma configuração pronta. **Plano — não implementado:** dashboards, exporters Prometheus, tracing, alertas e retenção centralizada não existem no repositório.

## Runbook de incidentes

### API não inicia

1. verificar processo, exit code e logs de configuração sanitizados;
2. confirmar versão Node, `DATABASE_URL`, `SESSION_SECRET`, `ENCRYPTION_KEY`, `COOKIE_SECURE=true` e `APP_ORIGIN` HTTPS;
3. verificar conectividade com PostgreSQL e DNS;
4. executar `npm run db:migrate` se a falha indicar schema/checksum;
5. iniciar uma instância; validar `/health` e `/api/health`;
6. se necessário, reverter o artefato sem apagar dados.

### Banco indisponível ou degradação

1. confirmar status do provedor e latência;
2. verificar `DATABASE_POOL_MAX`, conexões e queries lentas;
3. impedir tráfego de escrita se houver risco de corrupção;
4. preservar logs e PIDs;
5. fazer failover/restore conforme procedimento do provedor;
6. validar contagens e smoke tests antes de reabrir.

### Login/sessão/MFA com falha

1. classificar erro por código (`INVALID_CREDENTIALS`, `EMAIL_NOT_VERIFIED`, CSRF, MFA, cookie);
2. verificar `APP_ORIGIN`, `API_BASE_URL`, proxy HTTPS, `COOKIE_SECURE` e propagação de `Set-Cookie`;
3. confirmar que todos os pods usam o mesmo `SESSION_SECRET`;
4. em rotação, confirmar `ENCRYPTION_KEY` e a chave anterior esperada;
5. verificar expiração de MFA/OIDC e relógio do servidor;
6. testar login por senha e OIDC com usuário sintético.

### E-mail não enviado

1. consultar status/contagem da outbox sem conteúdo;
2. confirmar `SMTP_HOST`, porta, TLS, autenticação e `SMTP_FROM`;
3. executar uma vez o worker e capturar apenas o resumo;
4. revisar `last_error` sanitizado;
5. verificar SPF/DKIM/DMARC e caixa de spam;
6. reprocessar mensagens `failed` somente após corrigir a causa.

### Falha S3/local

1. identificar driver e endpoint efetivo;
2. verificar DNS, CA, IAM/bucket ou volume local;
3. testar `Head`/leitura com um objeto sintético;
4. impedir upload se o storage não pode confirmar escrita;
5. preservar objetos e metadados; não trocar de driver sem plano de cópia.

### Falha OIDC

1. confirmar discovery do issuer e redirect URI exato;
2. verificar clock, `state`, nonce e expiração;
3. validar client id/secret e políticas do emissor;
4. testar um provider sintético e revisar claims `sub`/`email`;
5. desabilitar apenas o provider afetado se necessário.

### Falha LLM/importação Markdown

1. confirmar `LLM_BASE_URL`, modelo e autenticação;
2. validar que a resposta contém JSON no envelope esperado;
3. usar conteúdo sintético e limites de tamanho;
4. desabilitar a função de importação se o provider estiver indisponível;
5. revisar dados criados antes de repetir, pois a função pode criar sprints/tarefas em transação.

### Suspeita de comprometimento

1. preservar logs, horário, requisição e impacto sem expor segredo;
2. revogar credenciais externe e sessões quando aplicável;
3. rotacionar `SESSION_SECRET`/`ENCRYPTION_KEY` com coordenação;
4. isolar instâncias afetadas;
5. preservar backup forense antes de limpar;
6. acionar o responsável por segurança e o responsável por dados;
7. documentar causa, contenção, recuperação e ações preventivas.

## Gate final de produção

- [ ] backup e restore testados;
- [ ] `npm run check` aprovado;
- [ ] artefato alternativo com as quatro coleções ausentes recebido, importado e reconciliado — ou indisponibilidade formalmente aceita com impacto aprovado; enquanto isso não ocorrer, o cutover permanece bloqueado;
- [ ] 27 referências órfãs do backup de referência resolvidas e qualquer diferença de novo backup documentada;
- [ ] 10 arquivos legados persistidos e verificados por hash;
- [ ] PostgreSQL e storage reais testados;
- [ ] SMTP real testado se e-mail estiver habilitado;
- [ ] SMS, OIDC e LLM reais testados se houver habilitação correspondente;
- [ ] rate limiting de borda e headers de segurança configurados;
- [ ] MFA obrigatório para papéis críticos, se exigido;
- [ ] observabilidade, alertas, escala e rotação de segredos testados;
- [ ] smoke tests e rollback aprovados;
- [ ] canais de incidente, suporte e reporte de segurança preenchidos.
