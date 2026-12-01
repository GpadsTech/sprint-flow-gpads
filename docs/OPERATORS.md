# Operação do SprintFlow

Use este documento para turnos, releases, manutenção e incidentes. Itens **[gate]** bloqueiam produção. Itens **[plano — não implementado]** não existem no código atual e não devem ser apresentados como funcionalidade disponível.

> **Regra de falha:** o aplicativo não possui fallback silencioso para `localStorage`/`sessionStorage` nem para o backup JSON legado. Uma falha de banco, migration, importação ou storage deve ser detectada, contenida e escalada; o sistema não deve continuar em um estado parcialmente importado.

## Inventário de comandos

| Comando | Uso | Observação |
|---|---|---|
| `npm ci` | instalação determinística | use o lockfile |
| `npm run dev` | desenvolvimento completo | API + Vite; não use em produção |
| `npm run build` | build do frontend e syntax check da API | `build:api` não empacota a API |
| `npm start` | processo Fastify | em produção serve também a SPA de `dist/` quando `SERVE_FRONTEND=true` |
| `node server/workers/email-worker.js` | processa um lote da outbox | agende externamente; uma execução trata até 50 mensagens |
| `npm run db:migrate` | aplica migrations | faça backup antes; forward-only |
| `npm run db:import:backup` | importa o backup | invoca `server/scripts/import-backup.js` |
| `node server/scripts/import-backup.js` | importador executável | use quando precisar explicitar argumentos |
| `node server/scripts/promote-admin.js --email ...` | promove um usuário | mudança sensível; registre autorização |
| `npm run audit:backup` | auditoria do backup | código diferente de zero é gate enquanto houver lacunas/órfãos |
| `npm run migrate:legacy-files` | baixa URLs HTTP(S) de arquivos presentes no backup | exige origem autorizada, depende da rede e regenera o manifesto |
| `npm run verify:independence` | verificação estática de independência | falha bloqueia release |
| `npm run check` | gate completo | lint, typecheck, testes, build e independência |
| `npm run preview` | preview do Vite | não substitui static hosting/proxy de produção |

## Responsabilidades

| Papel | Responsabilidades |
|---|---|
| Responsável da aplicação | aprova funcionalidade, smoke tests, cutover e rollback; mantém responsáveis por dados |
| Operador de plataforma | implantação, segredos, banco, rede, TLS, agendador, backups, restore e monitoração |
| Desenvolvedor | código, migrations, testes, correções e análise técnica de incidentes |
| Segurança | aprova checklist, rate limiting, hardening, resposta a vulnerabilidade e rotação de chaves |
| Responsável por dados | classifica dados, define retenção, aprova exportação/importação e rollback de dados |
| Release manager | agenda janela, registra decisões, aprova smoke tests e comunica usuários |
| QA | executa e registra smoke/regressão com dados sintéticos |

Uma pessoa pode acumular papéis em uma equipe pequena, mas as aprovações devem ser explícitas e registradas.

## Checklist antes de qualquer deploy

### Código e artefato

- [ ] **[gate]** commit/tag exato identificado e artefato protegido contra alteração;
- [ ] **[gate]** `npm ci` executado em ambiente limpo;
- [ ] **[gate]** `npm run check` aprovado;
- [ ] `npm run build` aprovado e `dist/` no destino correto;
- [ ] versão Node no runtime satisfaz `>=22.0.0`;
- [ ] changelog, rollback e responsável de incidente preparados;
- [ ] nenhuma mudança em dependências, lockfile, backup ou legado foi incluída sem aprovação.

### Configuração e segredos

- [ ] **[gate]** `DATABASE_URL` presente, sem imprimir o valor;
- [ ] **[gate]** `SESSION_SECRET` presente, 32+ caracteres e igual entre réplicas;
- [ ] **[gate]** `ENCRYPTION_KEY` presente, 32+ caracteres, diferente de `SESSION_SECRET` e igual entre réplicas;
- [ ] **[gate]** `COOKIE_SECURE=true`;
- [ ] **[gate]** `APP_ORIGIN` usa HTTPS;
- [ ] endpoints externos sensíveis configurados (`API_BASE_URL`, `SMS_WEBHOOK_URL`, `LLM_BASE_URL`, `S3_ENDPOINT` e emissores OIDC) usam HTTPS;
- [ ] `API_BASE_URL` corresponde à URL pública da API e ao uso de `APP_ORIGIN`;
- [ ] `ALLOWED_ORIGINS` contém apenas origens aprovadas;
- [ ] `TRUSTED_PROXY_CIDRS` corresponde somente aos proxies confiáveis do ambiente;
- [ ] `SERVE_FRONTEND` e `STATIC_DIR` correspondem à topologia aprovada;
- [ ] no processo integrado, `STATIC_DIR` contém `dist/index.html` no artefato;
- [ ] segredos vêm do gerenciador de segredos, não da imagem, repositório ou logs;
- [ ] `.env` não está versionado nem anexado ao change record;
- [ ] rotação/expiração das credenciais externas tem data e responsável.

### Banco e migrations

- [ ] **[gate]** backup verificado antes da migration;
- [ ] **[gate]** restore testado recentemente no ambiente pretendido;
- [ ] `npm run db:migrate` executado uma única vez;
- [ ] migrations `001` a `005` e checksums conferidos;
- [ ] nenhuma migration aplicada foi editada;
- [ ] locks, replication, vacuum, espaço e pool observados;
- [ ] queries e migrations irreversíveis têm plano de recuperação.

### Storage

- [ ] driver e `LOCAL_STORAGE_PATH`/`S3_BUCKET` conferidos;
- [ ] para S3: bucket privado, IAM mínimo, endpoint/CA e path style conferidos;
- [ ] upload, download, signed URL e delete testados com arquivo sintético;
- [ ] backup/versionamento do storage coordenado com o banco;
- [ ] filesystem local tem volume persistente, backup, permissões e quota;
- [ ] limite de upload e allowlist de MIME revisados;
- [ ] objetos e metadados `files` são restaurados juntos.

### E-mail

- [ ] `SMTP_HOST`, porta, TLS, autenticação e `SMTP_FROM` configurados;
- [ ] SPF/DKIM/DMARC verificados;
- [ ] worker agendado com uma execução por vez ou concorrência testada;
- [ ] outbox monitorada por atraso e falha;
- [ ] retenção de `email_outbox` definida;
- [ ] mensagem sintética entrou, foi processada e teve status `sent` somente após aceite SMTP.

### SMS, OIDC e LLM

- [ ] somente os provedores desejados têm issuer/client ID;
- [ ] redirect URI corresponde exatamente a `${API_BASE_URL}/api/auth/oauth/{provider}/callback`;
- [ ] state, nonce, PKCE, clock e claims foram testados;
- [ ] segredos de cliente rotacionados e restritos;
- [ ] webhook SMS validado com número sintético e token sem log;
- [ ] para LLM: endpoint, auth, modelo, JSON e schema foram testados;
- [ ] conteúdo enviado ao LLM foi aprovado pela política de dados;
- [ ] quando não usados, as variáveis OIDC/SMS/LLM permanecem ausentes.

### Rede e edge

- [ ] TLS válido e HSTS conforme política;
- [ ] no processo integrado, o edge encaminha `/api/*`, `/health` e as rotas SPA ao Fastify;
- [ ] com host estático separado, o edge encaminha `/api/*`, `/health` e `/api/health` à API e as demais rotas ao frontend;
- [ ] `index.html` não recebe cache longo; assets com hash podem;
- [ ] CSP e headers de segurança configurados;
- [ ] rate limiting de borda para login, registro, reset, OTP, convite, MFA e upload;
- [ ] tamanho de request e timeout limitados no proxy;
- [ ] `TRUSTED_PROXY_CIDRS` corresponde aos CIDRs do edge e não aceita faixas arbitrárias;
- [ ] `trustProxy`/IP de origem configurado de forma coerente com o edge;
- [ ] logs do edge não gravam cookies, tokens, senhas ou bodies sensíveis.

## Operação diária

### API e edge

- [ ] processo ativo e sem restart loop;
- [ ] `GET /health` responde 200;
- [ ] `GET /api/health` responde 200 com `database: true`;
- [ ] taxa de erro 5xx e latência dentro do baseline;
- [ ] CPU, memória e disco da aplicação dentro do limite;
- [ ] TLS, headers, `/api/*` e rota SPA verificados após mudança de edge;
- [ ] IP seen by API confere with the approved `TRUSTED_PROXY_CIDRS`;
- [ ] `SERVE_FRONTEND`, `STATIC_DIR` e presença de `dist/index.html` conferidos no processo integrado;
- [ ] logs apresentam erros acionáveis sem PII/segredos.

### PostgreSQL

- [ ] sem locks longos ou queries fora do baseline;
- [ ] vacuum/replication sem alertas;
- [ ] pool sem exaustão;
- [ ] espaço do banco e storage suficiente;
- [ ] backup diário concluído e registrado;
- [ ] `schema_migrations` sem checksum inesperado;
- [ ] `rate_limit_buckets` expira entradas antigas sem crescimento descontrolado.

### Storage

- [ ] objetos e metadados `files` continuam consistentes;
- [ ] sem erro S3/DNS/TLS/CA ou erro de escrita no volume;
- [ ] URL assinada expira conforme `S3_SIGNED_URL_SECONDS`;
- [ ] objetos de teste do dia foram removidos segundo a política.

### E-mail

- [ ] worker executou no intervalo esperado;
- [ ] não há mensagem `sending` antiga;
- [ ] backlog `pending` não cresce continuamente;
- [ ] `failed` não cresce; a causa foi identificada antes de retry;
- [ ] SMTP não apresenta falhas de autenticação/DNS/TLS;
- [ ] nenhuma mensagem foi declarada `sent` sem aceite do provedor.

### Autenticação e segurança

- [ ] MFA/SSO e cookies `Secure` funcionam quando habilitados;
- [ ] falhas de rate limit não indicam abuso nem bloqueiam usuários legítimos;
- [ ] nenhum segredo novo apareceu em logs/relatórios;
- [ ] sessões antigas/órfãs não indicam abuso evidente;
- [ ] alertas de segurança e vulnerabilidades foram tratados;
- [ ] `audit_events` não foi tratado como trilha de auditoria ativa: o runtime ainda não escreve nessa tabela.

## Operação semanal

- [ ] revisar falhas e tendências de logs;
- [ ] revisar aging da outbox e retries SMTP;
- [ ] revisar contagens, órfãos e relacionamentos de dados novos;
- [ ] confirmar o backup e a rotação ou o teste de restore;
- [ ] revisar acessos de administradores, papéis, clientes OIDC e tokens de integração;
- [ ] revisar expirações de segredos e credenciais;
- [ ] conferir espaço de crescimento e retenção;
- [ ] atualizar runbooks após mudança de infraestrutura;
- [ ] registrar riscos, incidentes e ações subsequentes com responsável e prazo;
- [ ] revisar tentativas de login/reset/MFA por IP/identidade sem registrar subjects de rate limit em claro.

## Operação mensal ou por calendário

- [ ] revisar RPO/RTO e exercício de restore quando devido;
- [ ] revisar acessos a bucket, banco, dumps, manifesto e backups;
- [ ] revisar dependências e imagem de runtime;
- [ ] revisar rotação de `SESSION_SECRET` e `ENCRYPTION_KEY` (janelas, aprovações e chaves anteriores);
- [ ] revisar política de retenção/expurgo de outbox, sessões, tokens e arquivos;
- [ ] revisar MFA de contas administrativas;
- [ ] revisar contatos de incidente, suporte, segurança e reporte de vulnerabilidade.

## Manutenção planejada

### Banco

```bash
npm run db:migrate
```

Use somente migrations forward-only. Faça backup antes. Não edite migration aplicada. Em múltiplas réplicas, execute uma vez para evitar corrida.

### E-mail

```bash
node server/workers/email-worker.js
```

Uma execução processa até 50 mensagens. Observe o resumo; não cole conteúdo/HTML da outbox em relatórios.

### Storage local

1. pare ou coordene o processo para evitar gravação concorrente;
2. faça snapshot/cópia preservando estrutura e permissões;
3. restaure em diretório vazio;
4. valide `files.storage_key` e hashes disponíveis;
5. reinicie e execute smoke de download.

### Storage S3

1. confirme versionamento/lifecycle e política de backup;
2. preserve versões antes de qualquer limpeza;
3. teste clone/version restore em bucket separado;
4. restaure banco e objetos de forma coordenada;
5. valide hashes do manifesto legado e a titularidade.

### Rotação de `SESSION_SECRET`

1. avise usuários e coordene manutenção;
2. prepare reautenticação e invalidação de sessões/challenges;
3. troque em todas as instâncias de forma coordenada;
4. force reautenticação;
5. invalide transações OIDC pendentes;
6. confirme login, logout, CSRF e MFA;
7. mantenha o valor anterior apenas durante a janela técnica aprovada, em vault, e então descarte.

### Rotação de `ENCRYPTION_KEY`

1. gere uma chave nova, diferente de `SESSION_SECRET` e das chaves anteriores;
2. defina a nova chave em `ENCRYPTION_KEY`;
3. mova a chave antiga para `ENCRYPTION_KEY_PREVIOUS` durante a janela aprovada;
4. reinicie todas as réplicas de forma coordenada;
5. valide fatores TOTP/SMS e transações OIDC legíveis;
6. reescreva/re-encripte dados autorizados por procedimento auditável;
7. confirme que nenhum dado ativo depende da chave anterior;
8. remova `ENCRYPTION_KEY_PREVIOUS` e destrua a chave antiga.

Não há job de re-encriptação automática. Não remova a chave anterior enquanto houver valor cifrado que dependa dela.

## Backup e restore

- [ ] **[gate]** política de RPO/RTO aprovada;
- [ ] backup do PostgreSQL concluído e checksum conferido;
- [ ] backup/versionamento do storage concluído;
- [ ] metadados `files` e objetos restaurados juntos;
- [ ] restore em ambiente isolado executado e documentado;
- [ ] sessões/MFA/outbox avaliados na restore (podem exigir invalidação);
- [ ] restaurar e testar um pequeno conjunto de dados antes de declarar o backup saudável;
- [ ] acesso ao backup restrito e cifrado.

Backup sem restore testado não satisfaz o gate de produção.

## Consultas operacionais sanitizadas

```sql
SELECT count(*) FROM sessions WHERE expires_at > now();
SELECT count(*) FROM auth_tokens WHERE consumed_at IS NULL AND expires_at > now();
SELECT status, count(*) FROM email_outbox GROUP BY status;
SELECT count(*) FROM files;
```

Para a outbox, prefira status, contagem e idade:

```sql
SELECT status, count(*), max(created_at) AS oldest
FROM email_outbox
GROUP BY status
ORDER BY status;
```

Não publique `html`, `text_body`, `to_email`, token, cookie, erro de provedor ou identificador de usuário em canal aberto.

## Monitoramento e alertas

O runtime fornece logs estruturados, health checks e o estado da outbox, mas **não** fornece métricas, tracing, dashboards, SLOs ou alertas prontos. **[plano — não implementado]**.

O operador deve implementar na plataforma:

- uptime/readiness de `/health` e `/api/health`;
- taxa e latência de requests/5xx;
- uso do pool e erros PostgreSQL;
- latência/idade da `email_outbox`;
- falhas S3/local;
- taxa de falhas de login/OIDC/MFA sem payload sensível;
- crescimento de `rate_limit_buckets`;
- espaço do banco/storage;
- sucesso/falha de backup e restore;
- expiração de segredos;
- conectividade de SMTP/OIDC/SMS/LLM quando habilitados.

## Runbooks de incidentes

### API/banco indisponível

1. confirme liveness/readiness e status do provedor;
2. preserve logs e horário;
3. verifique env de conexão sem imprimir credencial;
4. decida failover, rollback ou contenção de escritas;
5. valide `/api/health`, contagens e smoke após recuperação.

### Login/MFA/OIDC com falha

1. classifique o código de erro;
2. verifique cookies, `Origin`, HTTPS, relógio e `SESSION_SECRET` compartilhado;
3. em rotação, verifique `ENCRYPTION_KEY` e `ENCRYPTION_KEY_PREVIOUS`;
4. teste por provider/método separadamente;
5. evite reset massivo sem avaliação de impacto;
6. teste novamente após correção.

### E-mail atrasado/falho

1. consulte status/idade da outbox;
2. verifique DNS/TLS/auth/sender;
3. execute um lote;
4. revise `last_error` sanitizado;
5. corrija e reprocesse sem duplicar convites/OTPs indevidamente.

### Storage indisponível

1. confirme driver, endpoint, bucket/volume, permissões e CA;
2. impedir uploads que não possam ser confirmados;
3. teste objeto sintético;
4. preserve objetos e metadados;
5. não troque o driver sem plano de cópia e reconciliação.

### Suspeita de comprometimento

1. conter e preservar evidências;
2. revogar credenciais expostas e sessões conforme o impacto;
3. rotacionar segredos com coordenação;
4. isolar instâncias;
5. preservar backup forense;
6. acionar segurança e o responsável por dados;
7. documentar causa, escopo, contenção e recuperação.

## Rollback de release

- [ ] **[gate]** artefato anterior disponível;
- [ ] `SESSION_SECRET` preservado;
- [ ] `ENCRYPTION_KEY` e chaves anteriores preservados conforme a fase da rotação;
- [ ] migrations e schema compatibility avaliadas;
- [ ] escritas congeladas quando necessário;
- [ ] proxy/frontend/API revertidos de forma coordenada;
- [ ] banco/storage restaurados somente se a decisão do responsável por dados exigir;
- [ ] smoke tests da versão anterior aprovados;
- [ ] incidente e decisões registradas.

Rollback de código não desfaz migration. Não existe fallback automático para backup/localStorage.

## O que o operador não deve fazer

- editar backup ou manifesto para “fazer a contagem passar”;
- fabricar usuários/projetos para substituir órfãos;
- declarar as quatro coleções ausentes como migradas;
- remover URLs/objetos legados antes do aceite de rollback;
- imprimir cookies, tokens, senhas, connection strings ou conteúdo da outbox;
- trocar `ENCRYPTION_KEY` sem chave anterior controlada e plano de re-encriptação;
- alterar migrations aplicadas, lockfile ou runtime durante uma janela sem change aprovado;
- reativar ou autenticar a plataforma antiga para completar a migração;
- continuar o cutover quando um gate ou smoke test falhou.

## Gates de dados conhecidos

- [ ] artefato alternativo com `BacklogItem`, `Meeting`, `TaskActivity` e `TimeEntry` recebido e auditado — ou indisponibilidade formalmente aceita pelo responsável por dados;
- [ ] caminhos do importador para as quatro coleções exercitados contra o backup final;
- [ ] 27 órfãos do backup de referência resolvidos; diferenças em um novo backup documentadas;
- [ ] auditoria final sem coleções ausentes e sem referências órfãs;
- [ ] 10 arquivos extraídos, persistidos e verificados por SHA-256;
- [ ] relatório do importador com `ok=true`, `filesImported=10`, `filesFailed=0`, `legacyUrlsRemaining=0` e as dez coleções;
- [ ] smoke tests de backlog, reunião, atividade e time entry aprovados;
- [ ] o responsável por dados e o release manager aprovam por escrito.

Consulte [MIGRATION_RUNBOOK.md](MIGRATION_RUNBOOK.md) para o procedimento completo.

## Contatos e escalonamento

O repositório não define e-mails, telefone, plantão ou canais privados. Antes da produção, preencher e controlar:

| Função | Nome | Canal privado | Escalonamento | Telefone de plantão |
|---|---|---|---|---|
| Release manager | _a preencher_ | _a preencher_ | _a preencher_ | _a preencher_ |
| Operador de plataforma | _a preencher_ | _a preencher_ | _a preencher_ | _a preencher_ |
| Dono de dados | _a preencher_ | _a preencher_ | _a preencher_ | _a preencher_ |
| Segurança | _a preencher_ | _a preencher_ | _a preencher_ | _a preencher_ |
| Suporte/Usuários | _a preencher_ | _a preencher_ | _a preencher_ | _a preencher_ |

Não usar issue pública para credenciais, incidente de segurança ou dados pessoais.
