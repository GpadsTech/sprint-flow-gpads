# Runbook de migração, cutover e rollback

## Objetivo

Este runbook migra os dados e arquivos do SprintFlow legado para a aplicação PostgreSQL independente e define a liberação, o cutover e o rollback.

A execução deve ser feita primeiro em staging. O runbook não autoriza acesso ao legado, mudança de dados, criação de usuários fictícios nem edição do backup.

## Gates que bloqueiam o cutover final

O cutover **não pode ser liberado** enquanto qualquer item abaixo existir:

1. `BacklogItem` ainda não foi fornecida em um artefato alternativo auditável;
2. `Meeting` ainda não foi fornecida;
3. `TaskActivity` ainda não foi fornecida;
4. `TimeEntry` ainda não foi fornecida;
5. as **27 referências órfãs** do backup atual (26 referências a `User` e 1 a `Project`, agrupadas em 9 valores) não foram resolvidas de forma autorizada e rastreável;
6. o backup de referência não contém as quatro coleções pendentes; o importador suporta as dez coleções lógicas, mas os caminhos das quatro ainda precisam ser exercitados contra o artefato final;
7. os 10 arquivos legados não foram persistidos e verificados no storage de destino;
8. contagens, IDs, hashes e smoke tests não foram reconciliados e aprovados;
9. não há backup/restore verificado e rollback pronto.

A existência das tabelas `backlog_items`, `meetings`, `task_activities` e `time_entries` no PostgreSQL não significa que seus dados foram migrados.

> **Não existe fallback silencioso.** O runtime não salva os dados de negócio em `localStorage`/`sessionStorage` e não volta automaticamente ao backup JSON legado. Se o banco, migration, importador, storage ou reconciliação falhar, interrompa o cutover. Reverter proxy sem reconciliar dados pode criar split-brain e perda de escritas.

## Inventário factual auditado

### Backup de referência

| Campo | Valor observado |
|---|---|
| Arquivo | `data/backup-sprintflow-2026-11-17.json` |
| Bytes | 498.497 |
| Exportado em | 2026-11-17T21:24:03.854Z |
| Aplicação declarada | SprintFlow IDIS |
| SHA-256 | `a4c90b803da6f6a78375558cc58bb6e39c337c339fd09e97d3c9ab78b051c54a` |
| Auditoria | `npm run audit:backup` em 18/11/2026 |

O hash identifica exatamente o arquivo auditado. Se o hash mudar, audite o novo artefato e substitua as contagens deste documento.

### Coleções

| Coleção lógica | Registros no backup de referência | Estado |
|---|---:|---|
| `projects` / `Project` | 9 | disponível |
| `sprints` / `Sprint` | 9 | disponível |
| `tasks` / `Task` | 308 | disponível |
| `notes` / `Note` | 12 | disponível |
| `comments` / `Comment` | 26 | disponível |
| `users` / `User` | 25 | disponível |
| `backlogItems` / `BacklogItem` | — | **ausente; artefato alternativo pendente** |
| `meetings` / `Meeting` | — | **ausente; artefato alternativo pendente** |
| `taskActivities` / `TaskActivity` | — | **ausente; artefato alternativo pendente** |
| `timeEntries` / `TimeEntry` | — | **ausente; artefato alternativo pendente** |

### Referências órfãs

A auditoria de referência encontrou:

- 27 ocorrências;
- 9 valores distintos;
- 26 ocorrências de referência a `User`;
- 1 ocorrência de referência a `Project`.

O importador atual preserva referências não resolvidas literalmente. Isso permite uma carga controlada de staging, mas **não resolve** o gate final. O responsável por dados deve identificar a origem legítima de cada referência e autorizar uma das seguintes correções:

- corrigir o novo artefato-fonte por processo autorizado e auditável; ou
- implementar e testar uma transformação/mapeamento explícito no importador, com relatório de cada valor de origem e destino.

Não crie usuários, projetos ou qualquer outro registro apenas para satisfazer a contagem. Não altere manualmente o JSON de backup sem registrar a transformação em change de dados e gerar um novo hash.

### Arquivos

O manifesto `data/legacy-files/manifest.json` observado registra:

- `expected_files`: 10;
- `migrated_files`: 10;
- `failed_files`: 0;
- tamanho, MIME e SHA-256 por objeto.

O SHA-256 do manifesto observado em 18/11/2026 é `5256b598a61fb8f5ad9ad112614a6b16389b436f4d84798f3e614a61f16d8b5f`. Reexecutar a extração regenera o manifesto e, portanto, muda esse hash.

“Extraído” significa apenas que o objeto foi baixado para `data/legacy-files/`. Para aceite, o objeto deve estar no driver de destino, seu metadado em `files` e o hash deve continuar igual.

## Pré-requisitos e preflight

### Ferramentas

- Node.js `>=22.0.0` e npm;
- cliente PostgreSQL e `pg_dump`/`pg_restore` ou utilitários equivalentes;
- `pg_dump`/`pg_restore` para backup e restore do banco;
- acesso ao bucket/volume de destino;
- acesso de leitura ao backup e ao manifesto;
- mecanismo autorizado e não dependente da plataforma antiga para receber uma exportação somente leitura, quando disponível;
- armazenamento seguro e imutável para backups, hashes e relatórios.

Docker não é requisito. PGlite pode ser usado na regressão local de migration/importação, mas o aceite exige PostgreSQL real em staging.

### Identidade, autorização e origem do artefato

A plataforma antiga está desativada. Este runbook **não autoriza** autenticação, CLI, API ou qualquer operação remota por ela. O responsável por dados deve entregar um artefato alternativo obtido por uma fonte autorizada, ou registrar formalmente que as quatro coleções estão indisponíveis e que sua ausência foi aceita.

Para qualquer artefato entregue, registre:

- identidade e papel de quem autorizou a exportação;
- ambiente e sistema de origem, sem credenciais;
- finalidade, janela e escopo somente leitura;
- consulta ou método de exportação utilizado;
- horário, contagens declaradas e SHA-256 do arquivo.

Não tente reconstruir credenciais, contornar a desativação da plataforma ou registrar tokens. O artefato deve ser imutável, receber um hash e passar pela auditoria antes da importação.

### Checklist de preflight

- [ ] janela de mudança, rollback e escalonamento abertos;
- [ ] commit/artefato exato identificado;
- [ ] responsável por dados, release manager e operador disponíveis;
- [ ] backup e manifesto com hash conferidos e copiados para armazenamento imutável;
- [ ] cópias de trabalho marcadas somente-leitura;
- [ ] PostgreSQL de staging vazio e acessível apenas por operadores;
- [ ] storage de staging vazio, privado e com política de restore;
- [ ] `SESSION_SECRET` e `ENCRYPTION_KEY` novos, distintos e registrados no secret manager;
- [ ] `DATABASE_URL`, `APP_ORIGIN`, `API_BASE_URL` e storage de staging conferidos;
- [ ] SMTP/OIDC/SMS/LLM que fazem parte do aceite configurados e testados com dados sintéticos;
- [ ] scripts de smoke test e dados sintéticos preparados;
- [ ] plano para confirmar ausência de tráfego na plataforma desativada e congelar escritas no destino;
- [ ] snapshot/backup de rollback criado e verificado;
- [ ] ausência de fallback silencioso para `localStorage`/backup confirmada como invariante.

## Fase 0 — Contenção, inventário e hashes

1. abra a janela e registre data/hora, responsáveis, commit e artefato;
2. tire snapshot do banco de destino e preserve, se acessível, o snapshot arquivado da fonte;
3. copie o backup e o manifesto para armazenamento imutável;
4. verifique os hashes sem alterar os arquivos;
5. rode a auditoria e guarde o JSON completo com acesso restrito;
6. inventarie todas as URLs/DOM references legadas ainda presentes;
7. confirme que `data/backup-sprintflow-2026-11-17.json` e `data/legacy-files/manifest.json` não serão editados;
8. registre as dez coleções esperadas e as 27 referências órfãs de referência.

### Verificação de hash

Windows PowerShell:

```powershell
Get-FileHash -Algorithm SHA256 'data/backup-sprintflow-2026-11-17.json','data/legacy-files/manifest.json'
```

Linux/macOS:

```bash
sha256sum data/backup-sprintflow-2026-11-17.json data/legacy-files/manifest.json
```

### Auditoria

```bash
npm run audit:backup
```

No backup de referência, o resultado esperado é:

- hash `a4c90b803da6f6a78375558cc58bb6e39c337c339fd09e97d3c9ab78b051c54a`;
- seis coleções presentes;
- quatro coleções ausentes;
- 27 ocorrências órfãs em 9 valores.

O comando usa código diferente de zero enquanto houver lacunas. Guarde o relatório como evidência; não anexe o backup a um ticket público.

**Gate:** hashes conferidos, inventário completo e responsável por dados disponível.

## Fase 1 — Obter as quatro coleções pendentes

Não existe script local de extração destas quatro coleções neste repositório, e a plataforma antiga não deve ser reativada para produzi-las. Não invente um comando operacional.

O responsável por dados deve:

1. fornecer um artefato alternativo, exportado somente leitura de uma fonte autorizada e independente da plataforma desativada;
2. salvar o resultado em um arquivo novo, sem sobrescrever o backup de referência;
3. produzir um formato compatível com `data` do backup, usando as chaves `backlogItems`, `meetings`, `taskActivities` e `timeEntries`;
4. registrar origem, horário, consulta/método utilizado, operador e SHA-256;
5. declarar as contagens das dez coleções no novo backup;
6. executar a auditoria sobre o novo arquivo;
7. confirmar que as quatro coleções não aparecem em `missingCollections`;
8. confirmar que não há divergência entre contagens declaradas e reais;
9. reauditar todas as referências, inclusive as quatro coleções novas.

Se a fonte não puder fornecer essas coleções, o responsável por dados deve registrar uma decisão formal de que elas estão indisponíveis. Essa decisão precisa listar o impacto aprovado para o cutover; tabelas vazias e suposições não são equivalentes.

Não marque a fase como concluída apenas porque um arquivo retornou JSON. O artefato precisa ser imutável, auditado e compatível.

**Gate:** novo backup com dez coleções, hash registrado e auditoria reproduzível — ou decisão formal de indisponibilidade com impacto aprovado. As referências órfãs ainda podem bloquear o cutover mesmo que as quatro coleções apareçam.

## Fase 2 — Resolver as referências órfãs

Faça esta fase antes do cutover final, usando o novo backup.

1. gere o inventário completo de referências órfãs, sem publicar IDs em canais abertos;
2. para cada ocorrência, determine a origem autorizada do vínculo;
3. escolha uma correção no artefato-fonte ou uma transformação no importador;
4. registre regra, responsável, aprovação e contagem afetada;
5. gere um novo backup/artefato-fonte e um novo hash;
6. execute novamente `npm run audit:backup`;
7. confirme zero `unresolvedReferences` no artefato final;
8. valide que a correção não removeu usuários, projetos ou referências válidas.

Não fabrique registros. Não troque um ID órfão por um ID qualquer. Não aceite “preservado” como “resolvido” para o cutover final.

**Gate:** auditoria final sem referências órfãs e transformação aprovada.

## Fase 3 — Extrair e reconciliar os arquivos

```bash
npm run migrate:legacy-files
```

Use o comando somente quando houver uma fonte autorizada de objetos, todas as URLs estiverem acessíveis e for apropriado regenerar/validar o manifesto. Ele baixa URLs HTTP(S) presentes no backup; não usa autenticação nem uma API da plataforma antiga, mas sua execução continua exigindo autorização sobre a origem. Faça uma cópia do manifesto anterior se ele for evidência de aceite.

Validações:

- `expected_files == migrated_files`;
- `failed_files == 0`;
- todo arquivo tem tamanho, MIME e SHA-256;
- todo hash local confere com o manifesto;
- não existem URLs legadas sem entrada no manifesto;
- os arquivos permanecem fora da raiz pública.

Este passo não prova persistência no storage de destino; isso acontece na importação.

**Gate:** manifesto íntegro e 10/10 arquivos localmente verificáveis.

## Fase 4 — Preparar o banco de destino

1. provisione um PostgreSQL vazio de staging;
2. configure `DATABASE_URL`, `APP_ORIGIN`, `API_BASE_URL`, `SESSION_SECRET`, `ENCRYPTION_KEY` e o storage;
3. aplique as migrations:

   ```bash
   npm run db:migrate
   ```

4. confirme em `schema_migrations` a aplicação de, nesta ordem:
   - `001_initial.sql`;
   - `002_legacy_file_metadata.sql`;
   - `003_task_hours_baseline.sql`;
   - `004_security_hardening.sql`;
   - `005_auth_hardening.sql`;
   - `006_auth_hardening_followup.sql`;
5. confirme que todas as tabelas de negócio e operacionais existem;
6. confirme que `rate_limit_buckets` existe antes de testar autenticação;
7. não rode o importador contra produção antes dos testes em staging.

Não edite migration aplicada. Não há rollback `down`.

**Gate:** staging migrado, vazio, acessível apenas por operadores e com migrations/checksums conferidos.

## Fase 5 — Importar no PostgreSQL e no storage

### Estado atual do importador

O importador suporta as dez coleções lógicas:

- `users`;
- `projects`;
- `sprints`;
- `tasks`;
- `notes`;
- `comments`;
- `backlogItems`;
- `meetings`;
- `taskActivities`;
- `timeEntries`.

O backup de referência contém somente as seis primeiras. As quatro últimas são reportadas como ausentes e não são importadas nem tratadas como vazias. Depois de receber o artefato alternativo, os quatro caminhos precisam ser exercitados com PGlite e PostgreSQL real e aparecerem no relatório final. Use `npm run audit:backup` como gate das dez.

### Comando

O comando suportado é:

```bash
npm run db:import:backup
```

Ele invoca `server/scripts/import-backup.js`. Para explicitar o backup e o manifesto, use o caminho direto:

```bash
node server/scripts/import-backup.js data/<novo-backup-auditado>.json
node server/scripts/import-backup.js data/<novo-backup-auditado>.json --manifest data/legacy-files/manifest.json
```

### Comportamento esperado

O importador deve:

- ler backup e manifesto sem alterá-los;
- executar as coleções suportadas em transação;
- abortar diante de ID inválido ou e-mail duplicado/conflitante;
- manter referências órfãs literalmente em uma carga controlada, sem fabricar registros;
- persistir arquivos e substituir URLs legadas por `/api/files/{id}`;
- reverter a transação e remover objetos novos se uma URL legada continuar presente;
- abortar a importação se o artefato não deixar nenhum administrador ativo;
- importar e reportar também as quatro coleções presentes no artefato final, sem assumir vazio para coleções ausentes.

O relatório precisa mostrar, no mínimo:

```text
ok: true
imported: true
filesImported: 10
filesFailed: 0
legacyUrlsRemaining: 0
referencesPreserved: true
```

Para o aceite das quatro coleções, o relatório final também deve listar todas as dez coleções e as contagens reconciliadas. `ok=false`, coleção ausente ou relatório parcial bloqueia o cutover.

**Gate:** relatório de importação completo, banco reconciliado e storage consistente.

## Fase 6 — Reconciliar contagens, IDs, órfãos e arquivos

### Totais por coleção

```sql
SELECT 'users' AS collection, count(*) FROM users
UNION ALL SELECT 'projects', count(*) FROM projects
UNION ALL SELECT 'sprints', count(*) FROM sprints
UNION ALL SELECT 'tasks', count(*) FROM tasks
UNION ALL SELECT 'notes', count(*) FROM notes
UNION ALL SELECT 'comments', count(*) FROM comments
UNION ALL SELECT 'backlog_items', count(*) FROM backlog_items
UNION ALL SELECT 'meetings', count(*) FROM meetings
UNION ALL SELECT 'task_activities', count(*) FROM task_activities
UNION ALL SELECT 'time_entries', count(*) FROM time_entries;
```

O resultado deve coincidir com o backup final **por coleção**. Compare também os IDs, não somente os totais. Gere listas de IDs do backup e do destino e use `EXCEPT` em ambos os sentidos; a ferramenta de comparação deve ser autorizada e não deve editar o backup.

### Arquivos

```sql
SELECT count(*) FROM files;
SELECT storage_driver, count(*) FROM files GROUP BY storage_driver;
SELECT count(*) FROM files WHERE sha256 IS NOT NULL;
```

Esperado após aceite completo: 10 registros de arquivo legado no storage de destino e nenhum URL legado em `users.photo_url` ou `tasks[].attachments[].url`.

### Referências

As 27 ocorrências de órfãos do backup de referência não podem permanecer como resultado final. Se o novo backup for diferente, registre e aprove toda diferença. A reconciliação SQL deve produzir zero referência sem destino para o artefato aprovado.

**Gate:** todas as contagens e todos os IDs reconciliados; zero órfãos no artefato final; 10/10 arquivos com hash.

## Fase 7 — Smoke tests

Use ambiente controlado e dados sintéticos, exceto quando o responsável por dados aprovar explicitamente dados reais mascarados.

### Autenticação e sessão

- [ ] `/api/auth/options` retorna política, provedores e CSRF;
- [ ] login com senha cria cookie de sessão e impede acesso sem cookie;
- [ ] mutação sem CSRF recebe 403;
- [ ] `Origin` indevido e cross-site são rejeitados;
- [ ] logout revoga a sessão;
- [ ] reset e OTP não revelam existência de conta;
- [ ] rate limit responde 429 e `Retry-After` após o limite;
- [ ] TOTP funciona e impede reutilização do contador;
- [ ] SMS funciona **somente se o webhook estiver configurado e testado**;
- [ ] OIDC funciona **somente para cada provider habilitado**, validando state/nonce/PKCE e redirect seguro.

### CRUD e permissões

- [ ] administrador cria projeto, sprint, task e backlog;
- [ ] membro não consegue criar projeto/sprint/backlog;
- [ ] task member altera apenas status/data de conclusão, dependências e anexos; a conclusão de uma tarefa atribuída também é aceita sem restrição exclusiva de administrador;
- [ ] board e modal bloqueiam a conclusão enquanto houver dependência pendente;
- [ ] autor altera nota/comentário próprio;
- [ ] usuário comum não acessa time entry alheia.

### Coleções presentes no backup de referência

- [ ] dashboard abre projetos e sprints;
- [ ] board lista tasks e dependencies;
- [ ] detalhes de task abrem notas, comentários e atividades importadas;
- [ ] total de horas combina `legacy_real_hours + time_entries` e não duplica horas.

### Coleções bloqueadas até o recebimento e a importação do artefato

Execute somente depois da Fase 1, da Fase 5 estendida e da reconciliação:

- [ ] backlog item é criado, editado, listado e vinculado ao projeto;
- [ ] reunião é criada, listada, editada pelo criador e notificada;
- [ ] atividade de tarefa aparece com usuário/ação corretos;
- [ ] time entry é criada, soma horas, não duplica em retry e remove corretamente;
- [ ] calendário exibe reuniões com datas e participantes;
- [ ] permissões de backlog, reunião, atividade e time entry funcionam.

### Arquivos e integrações

- [ ] upload de MIME permitido cria objeto e metadado;
- [ ] download pelo dono ou administrador funciona;
- [ ] usuário sem titularidade recebe 403/404;
- [ ] os 10 arquivos legados abrem pelos IDs migrados;
- [ ] OTP/invite/reset entram na outbox e são marcados `sent` somente após aceite SMTP;
- [ ] SMTP real, OIDC real, webhook SMS real e endpoint LLM real foram verificados **somente se estiverem no escopo habilitado**.

**Gate:** todos os smoke tests aplicáveis aprovados e evidências sanitizadas anexadas ao registro da mudança.

## Limitações de autorização conhecidas no piloto

A revisão de segurança do backend encontrou três pontos que **não** são regressões de
importação, mas que precisam de decisão explícita antes de expor a aplicação a um
grupo maior que a equipe atual:

1. **Leitura de entidades filhas não é escopada por projeto.** A leitura do
   registro `Project` exige criador, membro ou administrador, mas `Task`,
   `Sprint`, `Note`, `Comment`, `BacklogItem` e `Meeting` são legíveis por
   qualquer usuário autenticado. A correção exige uma coluna `project_id` em
   `tasks` (hoje o vínculo é o texto livre `tasks.project`), uma migração
   progressiva e a reconciliação dos 308 tasks importados antes de o filtro ser
   ativado. Não ative o filtro sem essa reconciliação: tarefas ficariam
   invisíveis para quem não constar em `projects.members`.
2. **Lista de usuários é um roster.** `listUsers` e a listagem de `User`
   devolvem e-mail, papel e estado das contas para qualquer usuário
   autenticado. É compatível com o comportamento da equipe única; se o piloto
   incluir clientes externos, restrinja a listagem a campos públicos.
3. **Convite para conta existente.** `inviteTeamMember` reaproveita uma conta
   já cadastrada e sobrescreve perfil e estado. O operador deve evitar o
   reenviar convite para e-mail já registrado e usar a edição de perfil.

Registre a decisão (aceitar no piloto ou corrigir antes do cutover) na janela de
mudança, com o nome do responsável.

## Restauração de contas após um restore

O backup **não** inclui `password_hash` nem `phone_encrypted`. O relatório de
backup declara esses campos em `omitted_fields` e as exigências em
`restore_requirements`. Consequências práticas:

- toda conta restaurada entra com `force_password_reset` e precisa redefinir a
  senha por e-mail (ou por um administrador, com SMTP configurado);
- a importação é abortada se o artefato não deixar nenhum administrador ativo;
- as contas importadas não recuperam MFA nem identidades OIDC anteriores.

## Fase 8 — Cutover

1. confirme que a plataforma antiga está desativada e sem tráfego;
2. confirme que nenhuma escrita está chegando à fonte ou ao destino fora da janela controlada;
3. tire backup final do destino e do storage;
4. execute a auditoria final do backup e confirme zero coleções ausentes/órfãs — ou a decisão formal de indisponibilidade já aprovada;
5. execute o importador final, se houve escritas desde staging;
6. reconcilie novamente as dez coleções e os 10 arquivos;
7. execute os smoke tests finais;
8. altere proxy/DNS de forma coordenada para a aplicação independente;
9. monitore erro, latência, banco, outbox, storage e autenticação;
10. confirme login, CRUD, upload e, quando habilitado, e-mail/OIDC/SMS/LLM;
11. mantenha o rollback pronto durante toda a janela de observação;
12. não apague backups, artefatos históricos ou URLs antigas antes do encerramento da janela e da aprovação do responsável por dados.

Registre no change log:

- data/hora e responsáveis;
- hashes do backup, manifesto e artefatos;
- contagens das dez coleções;
- resolução das referências órfãs;
- arquivos e hashes;
- resultado dos smoke tests;
- links/IDs do incidente, se houver;
- data da decisão de encerrar o rollback.

## Fase 9 — Observação pós-cutover

Nas primeiras 24 horas, acompanhe:

- taxa de erro e latência da API;
- disponibilidade e latência do PostgreSQL;
- falhas de login/OIDC/MFA sem registrar tokens;
- backlog/falhas da outbox;
- falhas de storage;
- reclamações de dados ausentes;
- tráfego ou requisições ainda destinados à plataforma desativada (o esperado é zero);
- crescimento de sessões, rate limits e arquivos.

Não reative a plataforma antiga nem elimine artefatos históricos antes do período de observação definido pelo responsável por dados.

## Critérios de rollback

Acione rollback quando ocorrer qualquer um destes eventos:

- perda, corrupção ou divergência de dados;
- erro de autenticação que impeça uso geral;
- indisponibilidade que não se recupera no prazo aprovado;
- inconsistência entre banco e storage;
- incidente de segurança que exija voltar à versão conhecida;
- impossibilidade de reconciliar escritas criados depois do cutover.

## Procedimento exato de rollback

1. **declare o rollback** e comunique release manager, responsável por dados, segurança e usuários;
2. **congele escritas** no destino: mantenha o serviço em manutenção ou aplique uma barreira no edge; preserve o estado atual;
3. **preserve evidências**: logs, relatório do importador, hashes, screenshots sanitizados e horário exato;
4. **não apague** banco, storage, backup ou objetos novos;
5. **não reverta proxy/DNS para a plataforma antiga**: ela está desativada e não é um destino de rollback autorizado;
6. reverta para a versão independente anterior comprovada, se existir uma release compatível e aprovada;
7. se não houver release anterior compatível, mantenha o serviço em manutenção e prepare uma correção forward-only ou um restore aprovado;
8. se houve escritas no destino, **não restaure silenciosamente**: marque a janela de perda potencial, preserve essas escritas e prepare reconciliação/import forward-only sob aprovação do responsável por dados;
9. se a decisão for restaurar banco/storage, use o snapshot imediatamente anterior ao cutover e restaure banco e objetos de forma coordenada;
10. migrations são forward-only; não tente “down” automático; use migration corretiva ou restore aprovado;
11. **valide a aplicação independente revertida** com health checks e smoke tests;
12. só reabra tráfego após o estado estar consistente e aprovado;
13. registre causa, janela de perda/duplicidade, dados reconciliados, decisões e próximos passos.

Não use o backup JSON como fallback silencioso de escrita. Qualquer restauração/reconciliação é uma operação explícita, registrada e aprovada.

## Responsabilidades e assinaturas

| Atividade | Executor | Verificador | Aprovador |
|---|---|---|---|
| Recebimento do artefato alternativo com as quatro coleções | responsável por dados + operador | segundo operador | release manager + responsável por dados |
| Auditoria do novo backup | operador | segundo operador | release manager |
| Resolução das referências órfãs | responsável por dados + operador | segundo operador | responsável por dados |
| Extração/reconciliação de arquivos | operador | segundo operador | release manager |
| Migration de staging | operador | desenvolvedor | responsável por dados |
| Import em staging | operador | desenvolvedor | responsável por dados |
| Reconciliação de contagens/IDs | operador | segundo operador | responsável por dados |
| Smoke tests | QA/desenvolvedor | release manager | responsável da aplicação |
| Cutover | operador | release manager | responsável por dados + responsável da aplicação |
| Rollback | operador | release manager | responsável por dados + responsável da aplicação |

O teste PGlite não substitui a reconciliação em PostgreSQL real.

## Registro mínimo da janela

```text
Data/hora:
Operador:
Release manager:
Responsável por dados:
Backup e SHA-256:
Manifesto e SHA-256:
Commit/artefato:
Contagens por coleção:
Órfãos resolvidos (origem/regra/aprovação):
Arquivos (importados/falhos/hashes):
Relatório do importador:
Smoke tests e evidências:
Decisão de cutover:
Janela de rollback até:
Observações:
```
