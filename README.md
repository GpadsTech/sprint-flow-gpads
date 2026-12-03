# SprintFlow IDIS

Aplicação web para gestão de projetos, sprints e tarefas, com quadro Kanban, backlog, calendário, reuniões, notas, comentários, anexos e apontamentos de tempo. Inclui gestão de equipe, importação de tarefas e exportação de relatórios.

O sistema usa **React + Vite no frontend, Node.js + Fastify na API e PostgreSQL no banco**. O código atual funciona de forma independente da Base44, plataforma de origem do projeto. O cliente da aplicação está em `src/api/client.js` e acessa a API por `/api`.

## Navegação

- [Executar localmente](#executar-localmente)
- [Stack tecnológica](#stack-tecnológica)
- [Arquitetura e estrutura](#arquitetura-e-estrutura)
- [Onde alterar o sistema](#onde-alterar-o-sistema)
- [Comandos disponíveis](#comandos-disponíveis)
- [Configuração e integrações](#configuração-e-integrações)
- [Publicação](#publicação)
- [Dados legados](#dados-legados)
- [Solução de problemas](#solução-de-problemas)
- [Documentação complementar](#documentação-complementar)

## Executar localmente

### 1. Preparar o ambiente

Instale **Node.js >=22** com npm e tenha um **PostgreSQL acessível**, com um banco de desenvolvimento já criado. PGlite é usado nos testes, não como banco da API.

Na raiz do projeto:

```bash
npm ci
```

Copie o modelo de configuração, sem sobrescrever um `.env` que você já utiliza:

```powershell
# Windows / PowerShell
Copy-Item .env.example .env
```

```bash
# Linux / macOS
cp .env.example .env
```

### 2. Configurar o `.env`

Preencha `DATABASE_URL` com a conexão do seu banco. Exemplo de formato:

```dotenv
DATABASE_URL=postgresql://usuario:senha@localhost:5432/sprintflow
```

Gere dois segredos distintos executando o comando abaixo duas vezes. Coloque um resultado em `SESSION_SECRET` e o outro em `ENCRYPTION_KEY`:

```bash
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Mantenha os demais padrões locais do modelo: `NODE_ENV=development`, `APP_ORIGIN=http://localhost:5173`, `API_BASE_URL=http://localhost:5173`, `COOKIE_SECURE=false` e `SERVE_FRONTEND=false`. Para PostgreSQL remoto, configure também SSL conforme o provedor.

O servidor lê `.env`; os valores são literais, sem expansão de `${VARIAVEL}` ou comentários depois de `=`. Não versione credenciais nem as exponha em variáveis do frontend. Segredos omitidos em desenvolvimento são gerados novamente a cada reinício, invalidando sessões e dados cifrados anteriores.

### 3. Aplicar o schema e iniciar

```bash
npm run db:migrate
npm run dev
```

| Serviço | Endereço padrão |
|---|---|
| Aplicação | http://localhost:5173 |
| API | http://127.0.0.1:3001 |
| Processo ativo | http://127.0.0.1:3001/health |
| API e conexão ao banco | http://127.0.0.1:3001/api/health |

`npm run dev` inicia Vite e API juntos. Para executá-los em terminais separados, use `npm run dev:web` e `npm run dev:api`. O destino do proxy Vite pode ser alterado pela variável de ambiente `API_URL` no processo que inicia o Vite.

### 4. Criar o primeiro administrador

Com a tabela de usuários vazia, acesse **http://localhost:5173/setup**. Esse fluxo funciona apenas em desenvolvimento e quando a conexão recebida pela API vem de loopback, como no proxy local padrão. Ele cria o administrador e inicia a sessão sem exigir SMTP.

Se já houver usuários, o setup fica indisponível. Para promover uma conta existente, após aplicar as migrações:

```bash
node server/scripts/promote-admin.js --email usuario@example.org
```

O comando não cria usuários. O cadastro aberto permanece desabilitado por padrão (`ALLOW_SELF_REGISTRATION=false`); contas adicionais dependem do fluxo de convite ou da habilitação intencional do cadastro. O setup local não está disponível em produção.

## Stack tecnológica

| Camada | Tecnologias principais |
|---|---|
| Interface | React 18, Vite 6, React Router 7, TanStack Query 5 |
| Estilos e componentes | Tailwind CSS 3, shadcn/ui e Radix UI |
| API | Node.js 22+, Fastify 5, JavaScript ESM e Zod 4 |
| Persistência | PostgreSQL via `pg`, migrações SQL, arquivos locais ou S3 |
| Qualidade | ESLint 9, TypeScript 5 para checagem parcial, `node:test` e PGlite |
| Hospedagem documentada | Vercel (alvo final aprovado) + Supabase PostgreSQL + S3; servidor Node.js também suportado |

O [inventário completo da stack](docs/STACK.md) detalha versões, bibliotecas em uso, componentes disponíveis e integrações opcionais.

## Arquitetura e estrutura

```text
Navegador: React SPA
  └── /api → Fastify → PostgreSQL
                ├── arquivos privados: local ou S3
                ├── email_outbox → worker → SMTP
                └── integrações opcionais: OIDC, SMS e LLM
```

Em desenvolvimento, o Vite atende o frontend e encaminha `/api` para a API. Em produção, o Fastify pode servir também `dist/`, mantendo frontend e API na mesma origem. O banco é a fonte de verdade: não há fallback silencioso para backups JSON ou armazenamento do navegador.

## Onde alterar o sistema

| Quero alterar… | Começar por |
|---|---|
| Uma tela ou rota | [src/pages/](src/pages/) e [src/App.jsx](src/App.jsx) |
| Layout e componentes visuais | [src/components/](src/components/), biblioteca `ui/` e [src/index.css](src/index.css) |
| Chamadas HTTP e cache | [src/api/client.js](src/api/client.js) e [src/lib/query-client.js](src/lib/query-client.js) |
| Um endpoint | [server/routes/](server/routes/) e registro em [server/app.js](server/app.js) |
| Regras de acesso e entidades | [server/entities/](server/entities/) |
| Autenticação ou integrações | [server/services/](server/services/) e rotas correspondentes |
| Schema do banco | Nova migração em [server/db/migrations/](server/db/migrations/); não editar migração já aplicada |
| Variáveis de ambiente | [server/config.js](server/config.js) e [.env.example](.env.example) |
| Testes | [server/test/](server/test/) e arquivos `*.test.js` em [src/lib/](src/lib/) |
| Deploy ou operação | [docs/PRODUCTION.md](docs/PRODUCTION.md) e [docs/VERCEL_DEPLOY.md](docs/VERCEL_DEPLOY.md) |

Arquivos públicos ficam em `public/`; `dist/` é gerado pelo build. `data/` contém material legado, cujo tratamento segue o runbook de migração.


## Comandos disponíveis

| Comando | Finalidade |
|---|---|
| `npm run dev` | Iniciar API e frontend com recarga |
| `npm run dev:api` / `npm run dev:web` | Iniciar cada processo separadamente |
| `npm run db:migrate` | Aplicar migrações pendentes |
| `npm run build` | Gerar `dist/` e verificar sintaxe das entradas da API |
| `npm start` | Executar o servidor Node.js |
| `npm run preview` | Pré-visualizar o build pelo Vite; não inicia a API |
| `npm run lint` / `npm run lint:fix` | Verificar código / aplicar correções automáticas |
| `npm run typecheck` | Executar TypeScript conforme `jsconfig.json` |
| `npm test` | Executar testes de backend e utilitários do frontend |
| `npm run test:server` / `npm run test:frontend` | Executar cada suíte separadamente |
| `npm run test:watch` | Reexecutar testes do servidor ao editar |
| `npm run verify:independence` | Verificar referências proibidas ao runtime legado |
| `npm run check` | Executar lint, typecheck, testes, build e verificação de independência |
| `npm run audit:dependencies` | Auditar dependências pelo script do projeto |
| `npm run audit:backup` | Auditar integridade e lacunas do backup |
| `npm run db:import:backup` | Importar backup e arquivos conforme o runbook |
| `npm run migrate:legacy-files` | Extrair arquivos referenciados no backup |
| `npm run migrate:storage:s3` | Copiar arquivos locais para S3 e atualizar metadados |

`build:web` e `build:api` também podem ser executados separadamente. O segundo usa `node --check` em `server/index.js` e `server.js`; não empacota o backend.

Antes de entregar alterações de código, execute `npm run check`. Testes com PGlite não substituem integrações com PostgreSQL real; SMTP, S3, OIDC, SMS e LLM precisam de validação no serviço configurado.

## Configuração e integrações

A referência completa de variáveis é [`.env.example`](.env.example); as regras de validação estão em [`server/config.js`](server/config.js).

| Recurso | Variáveis principais | Quando configurar |
|---|---|---|
| Banco | `DATABASE_URL`, `DATABASE_SSL`, `DATABASE_SSL_CA`, `DATABASE_POOL_MAX` | Para persistência da API |
| Sessões e cifragem | `SESSION_SECRET`, `ENCRYPTION_KEY`, `COOKIE_SECURE` | Segredos estáveis; obrigatórios em produção |
| Origem e rede | `APP_ORIGIN`, `API_BASE_URL`, `ALLOWED_ORIGINS`, `TRUSTED_PROXY_CIDRS` | URLs públicas e proxies confiáveis |
| SPA integrada | `SERVE_FRONTEND`, `STATIC_DIR` | Para servir `dist/` pela API |
| Arquivos locais | `STORAGE_DRIVER=local`, `LOCAL_STORAGE_PATH` | Desenvolvimento ou host com volume persistente |
| S3 | `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT` e credenciais | Storage compartilhado e ambientes serverless |
| Uploads | `MAX_UPLOAD_BYTES`, `ALLOWED_MIME_TYPES` | Limites de tamanho e tipos aceitos |
| E-mail | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Convites, OTP, recuperação de senha e notificações |
| Login federado | `OIDC_<PROVEDOR>_ISSUER`, `OIDC_<PROVEDOR>_CLIENT_ID` e segredo quando aplicável | Apenas para provedores habilitados |
| SMS | `SMS_WEBHOOK_URL`, `SMS_WEBHOOK_TOKEN` | MFA por SMS |
| LLM | `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Importação Markdown assistida por IA |

E-mails são enfileirados no PostgreSQL. Para entregar um lote, com SMTP configurado:

```bash
node server/workers/email-worker.js
```

O worker termina após o lote; entrega contínua exige agendamento externo. Sem SMTP, as mensagens permanecem na outbox.

## Publicação

**Alvo final aprovado: Vercel + Supabase PostgreSQL + S3.** Siga o [guia de deploy na Vercel](docs/VERCEL_DEPLOY.md). Esse caminho usa `server.js` e `vercel.json`, exige storage S3 e configuração específica de banco/SSL. A preparação no repositório não comprova que um deploy esteja ativo ou validado.

**Servidor Node.js (modelo autohospedado, mantido como alternativa):** configure `NODE_ENV=production`, banco, segredos distintos de 32+ caracteres, `COOKIE_SECURE=true`, origem HTTPS e storage persistente. Para servir a SPA pelo backend, defina explicitamente `SERVE_FRONTEND=true`: o `.env.example` usa `false` para desenvolvimento.

```bash
npm ci
npm run build
npm run db:migrate
npm start
```

O ambiente de build precisa das dependências de desenvolvimento. O artefato de execução precisa de `server/`, `package.json`, `package-lock.json`, dependências de produção e `dist/` quando a SPA for servida pela API. Consulte o [guia de produção](docs/PRODUCTION.md) para proxy, TLS, backups e verificações de liberação.

**Vercel + Supabase PostgreSQL + S3:** o `vercel.json` fixa o preset de framework `fastify` e o entrypoint `server.js`; a SPA é empacotada dentro da função. Consulte o [guia de deploy na Vercel](docs/VERCEL_DEPLOY.md) para as variáveis de ambiente e os smoke tests.

## Dados legados

A importação do backup antigo é um procedimento separado da instalação com banco vazio. Consulte o [runbook de migração](docs/MIGRATION_RUNBOOK.md) antes de executar importadores.

**A transição definitiva dos dados continua bloqueada:** o backup de referência contém seis das dez coleções; faltam `BacklogItem`, `Meeting`, `TaskActivity` e `TimeEntry`. Existem também 27 referências órfãs preservadas pelo importador. As coleções ausentes exigem um artefato alternativo ou aceitação formal da indisponibilidade; as referências órfãs exigem reconciliação e aprovação do responsável pelos dados. Não trate ausência como coleção vazia.

Os dez arquivos legados extraídos precisam ter sua persistência comprovada no destino. Um relatório parcial de importação bem-sucedida não comprova a conclusão da migração. Os procedimentos, hashes, contagens, critérios de aceite e rollback estão no runbook.

## Solução de problemas

| Sintoma | O que verificar |
|---|---|
| `/api/health` falha | Conexão PostgreSQL, `DATABASE_URL`, SSL e migrações aplicadas |
| Frontend abre, mas dados não carregam | API em execução e destino do proxy `/api` no Vite |
| Setup inicial indisponível | Banco sem usuários, ambiente `development` e conexão local à API |
| Convite ou recuperação não chega | SMTP, registros na outbox e execução do worker |
| `npm start` não mostra a interface | Build existente em `dist/` e `SERVE_FRONTEND=true` |
| Login ou MFA quebra após reiniciar | Segredos estáveis em `.env`; não troque a chave de cifragem sem seguir o procedimento de rotação |
| Upload desaparece após deploy | Storage persistente; na Vercel, use S3 |

## Documentação complementar

| Documento | Conteúdo |
|---|---|
| [Stack detalhada](docs/STACK.md) | Inventário de tecnologias, uso e fontes de verificação |
| [API](server/README.md) | Endpoints, autenticação, MFA e detalhes de persistência |
| [Produção](docs/PRODUCTION.md) | Infraestrutura, implantação, backup/restauração e limitações |
| [Deploy na Vercel](docs/VERCEL_DEPLOY.md) | Configuração de Vercel, Supabase e S3 |
| [Operação](docs/OPERATORS.md) | Rotinas, incidentes, rotação de segredos e responsabilidades |
| [Migração](docs/MIGRATION_RUNBOOK.md) | Dados legados, auditoria, importação e transição definitiva |
| [Segurança](SECURITY.md) | Modelo de ameaça, controles e limitações conhecidas |

## Licença

O repositório não contém arquivo `LICENSE` nem declaração SPDX para o código da aplicação. As dependências mantêm suas próprias licenças e avisos, que devem ser preservados na distribuição.
