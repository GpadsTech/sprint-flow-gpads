# Stack tecnológica do SprintFlow

[Voltar ao README](../README.md)

As versões abaixo indicam as linhas principais declaradas no [package.json](../package.json). O [package-lock.json](../package-lock.json) registra as versões exatas instaladas por `npm ci`. A presença de uma dependência ou integração no código não significa que o serviço externo esteja configurado em produção.

## Classificação de uso

A revisão estática de 30/11/2026 diferencia bibliotecas consumidas por telas e componentes, wrappers disponíveis sem consumidor encontrado e integrações opcionais que dependem de configuração. Isso não é uma medição do bundle final nem confirmação de serviços publicados.

### Frontend

| Área | Tecnologias | Uso no projeto |
|---|---|---|
| Linguagem e interface | JavaScript/JSX, React 18, React DOM 18 | Páginas e componentes da SPA |
| Build e desenvolvimento | Vite 6, `@vitejs/plugin-react` 4 | Servidor de desenvolvimento e geração de `dist/` |
| Navegação | React Router DOM 7 | Rotas da aplicação |
| Dados remotos | TanStack React Query 5 | Cache, consultas e mutações da API |
| Estilos | Tailwind CSS 3, PostCSS 8, Autoprefixer 10 | Classes utilitárias e processamento de CSS |
| Componentes | shadcn/ui, Radix UI | Componentes locais em `src/components/ui/`; configuração em `components.json` |
| Variantes e classes | `class-variance-authority`, `clsx`, `tailwind-merge` | Composição de estilos dos componentes |
| Ícones e animações | Lucide React, `tailwindcss-animate` | Ícones nas telas e animações dos componentes |
| Formulários disponíveis | React Hook Form 7 | Wrapper `ui/form.jsx`, sem consumidor encontrado nas telas |
| Drag-and-drop | `@hello-pangea/dnd` 17 | Movimentação de cartões no quadro |
| Gráficos | Recharts 2 | Gráficos e componentes de visualização |
| PDF | jsPDF 4 | Exportação de relatórios |
| Seleção e códigos | cmdk, input-otp | Consumidos por MFA; input-otp também pelo cadastro |
| Componentes disponíveis | Sonner, `next-themes`, Vaul, Embla Carousel | Wrappers `ui/sonner.jsx`, `ui/drawer.jsx` e `ui/carousel.jsx`, sem consumidor encontrado nas telas |

O frontend é predominantemente JavaScript/JSX, com um utilitário TypeScript em `src/utils/index.ts`. TypeScript 5 também fornece o comando de checagem; o escopo é o definido em `jsconfig.json`, com `checkJs=false` e exclusões, portanto não equivale à validação de tipos de todo o projeto.

### Backend e persistência

| Área | Tecnologias | Uso no projeto |
|---|---|---|
| Runtime | Node.js 22+, JavaScript ESM | API, scripts e worker |
| HTTP | Fastify 5 | Rotas, autenticação, autorização e health checks |
| Plugins HTTP | `@fastify/cookie`, `@fastify/multipart`, `@fastify/static` | Cookies, uploads e publicação da SPA |
| Validação | Zod 4 | Validação de dados recebidos pela API |
| Banco | PostgreSQL, driver `pg` 8 | Dados de negócio, sessões, MFA, limites de autenticação, arquivos e outbox |
| Schema | SQL versionado em `server/db/migrations/` | Migrações progressivas com validação de checksum, sem ORM |
| Autenticação | Sessões em cookies, CSRF, criptografia nativa do Node.js | Login e proteção de credenciais; MFA com TOTP/SMS |
| Login federado | `openid-client` 6 | OIDC opcional com discovery e PKCE |
| E-mail | Nodemailer 10, SMTP e outbox PostgreSQL | Entrega pelo worker executado em lotes |
| Arquivos | Filesystem privado ou S3 compatível, AWS SDK v3 | Uploads e URLs assinadas, com metadados no PostgreSQL |
| IA | API HTTP compatível com OpenAI | Importação Markdown assistida por LLM; integração opcional |
| SMS | Webhook HTTP | Entrega opcional de códigos MFA |

### Ferramentas e infraestrutura

| Área | Tecnologias | Situação |
|---|---|---|
| Pacotes e processos locais | npm, lockfile, concurrently 10 | Instalação reproduzível e execução conjunta de API/frontend |
| Qualidade | ESLint 9 e plugins React, Hooks e unused-imports | Análise estática |
| Testes | `node:test`, PGlite | Testes de servidor e utilitários; PGlite para regressões de banco |
| Banco real nos testes | PostgreSQL | Integrações condicionadas a `DATABASE_URL` |
| Hospedagem documentada | Vercel | Configuração em `vercel.json` e entrada em `server.js` |
| Banco gerenciado documentado | Supabase PostgreSQL | Usado como PostgreSQL via `pg`; autenticação é implementada pela própria API |
| Storage em serverless | Bucket S3 compatível | Necessário para uploads persistentes na Vercel |

Vercel e Supabase são o caminho de hospedagem descrito no guia de deploy, mas também é possível executar o servidor Node.js com outro PostgreSQL. Docker não é requisito; o repositório não inclui Dockerfile, Terraform, Helm ou pipeline de CI/CD.

## Manutenção do inventário

Confira versões em [package.json](../package.json) e [package-lock.json](../package-lock.json), consumo em [src/pages/](../src/pages/) e [src/components/](../src/components/), e configuração em [components.json](../components.json), [vite.config.js](../vite.config.js), [jsconfig.json](../jsconfig.json) e [server/config.js](../server/config.js). Ao adicionar ou remover uma tecnologia, atualize este inventário e o resumo do README.
