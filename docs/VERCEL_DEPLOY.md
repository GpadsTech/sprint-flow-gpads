# Deploy do SprintFlow na Vercel

## Modelo de implantação

Este guia descreve a configuração prevista no repositório; não comprova que
o ambiente remoto esteja publicado ou validado. Para o servidor persistente,
consulte [PRODUCTION.md](PRODUCTION.md).

- Vite gera `dist/`; o ponto de entrada `server.js` inicia o Fastify como função Node.js da Vercel.
- `vercel.json` fixa o preset `fastify` e `outputDirectory: null`: o projeto também
  parece um app Vite, e sem o preset explícito a Vercel pode escolher o preset
  errado e não publicar a função da API.
- O preset Fastify da Vercel só aceita um entrypoint cujo próprio código importe
  `fastify`. Por isso `server.js` importa `fastify` e repassa a fábrica para
  `buildApp`; o teste `server/test/vercel-deploy.test.js` trava esse contrato.
- Fastify serve a SPA de `dist/` e as rotas `/api` na mesma origem. O preset
  Fastify detecta `server.js` na raiz e cria a função da aplicação; não configure
  `functions.server.js`, pois os padrões de `functions` precisam corresponder a
  arquivos-fonte de funções em `api/`.
- PostgreSQL continua no Supabase; sessões e limitadores ficam no banco, não na memória da função.
- Uploads usam bucket S3 privado. O filesystem das funções não é usado para persistência.
- Uploads ficam limitados a 3 MiB para caber no limite padrão de request da função sem depender do beta de payload ampliado.

## Preparação já presente no repositório

- `vercel.json` define build, preset de framework e cabeçalhos básicos. A duração padrão da função pode ser ajustada em **Settings → Functions** na Vercel.
- A função reaproveita o Fastify e seus hooks de autenticação, CSRF e autorização.
- Em produção na Vercel, a configuração recusa storage local ou uploads maiores que 3 MiB.
- `DATABASE_SSL_CA` aceita caminho de arquivo local ou conteúdo PEM, para cadastrar o CA do Supabase como variável da Vercel.
- `npm run migrate:storage:s3` copia arquivos locais para o bucket, compara tamanho e SHA-256 com o banco, confere o objeto gravado e só então atualiza o metadado. O script gera `data/storage-s3-migration-report.json` com o resultado por arquivo e mantém as cópias locais.

## O que o operador precisa configurar

### 1. Repositório e projeto Vercel

1. Enviar este código para um repositório Git privado.
2. Importar o repositório na Vercel com a raiz do projeto na pasta que contém `package.json` e `vercel.json`.
3. Manter o Framework Preset como **Fastify**, o Build Command como `npm run build` e o Output Directory vazio. Não adicionar uma entrada `functions.server.js`: o `server.js` da raiz é detectado pelo preset Fastify. Depois do deploy, confirmar que a raiz e os assets da SPA carregam.
4. Escolher um plano que permita o uso pretendido pela equipe e habilitar proteção de deploy para previews enquanto eles usarem dados reais.
5. Escolher o domínio estável que a equipe utilizará. O valor exato desse domínio será usado em `APP_ORIGIN`.
6. Para homologação, usar um projeto Vercel separado (por exemplo, `sprintflow-homolog`) ligado ao branch `main` e somente ao banco, bucket e segredos de teste. O primeiro deploy de um projeto Vercel novo é um deploy de Production dentro daquele projeto; não o apontar para recursos de produção.
7. Usar um domínio estável de homologação e permitir que o colega de aceite acesse esse domínio. A autenticação da aplicação continua ativa; a proteção de deploy da Vercel não pode bloquear o colega.

### 2. Bucket S3 compatível

1. Criar um bucket privado chamado `sprintflow` ou outro nome reservado para o projeto.
2. Bloquear acesso público e criar credencial restrita ao bucket/prefixo da aplicação, com leitura, gravação, exclusão e consulta de metadados de objetos.
3. Habilitar criptografia no bucket. Configurar região e endpoint somente conforme o provedor escolhido.
4. Antes do deploy, preencher localmente as variáveis S3 no ambiente usado para operar a migração, sem enviá-las pelo chat.
5. Executar `npm run migrate:storage:s3` e confirmar a mensagem de sucesso. O script não apaga as cópias locais e grava `data/storage-s3-migration-report.json`; revise o relatório antes de continuar. As cópias locais só podem ser removidas depois do aceite do cutover, e a remoção precisa ser registrada na janela de mudança.
6. Confirmar que todos os registros da tabela `files` apontam para `s3` e testar leitura autorizada pelo app.

### 3. Variáveis na Vercel

Configurar para Production; não colar segredos no Git ou em mensagens:

| Variável | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `APP_ORIGIN` | origem HTTPS estável, sem barra final |
| `API_BASE_URL` | igual a `APP_ORIGIN` no modelo de mesma origem |
| `COOKIE_SECURE` | `true` |
| `SERVE_FRONTEND` | `true` |
| `DATABASE_URL` | URI do Transaction Pooler do Supabase (porta `6543`), recomendado para funções serverless; manter username, database e senha codificados conforme fornecidos |
| `DATABASE_SSL` | `true` |
| `DATABASE_SSL_CA` | conteúdo PEM do certificado CA usado na conexão Supabase |
| `DATABASE_POOL_MAX` | `1` como ponto inicial; aumentar somente se houver evidência de fila por conexão na instância |
| `SESSION_SECRET` | segredo aleatório com pelo menos 32 caracteres, estável entre deploys |
| `ENCRYPTION_KEY` | outro segredo aleatório, diferente de `SESSION_SECRET`, estável entre deploys |
| `STORAGE_DRIVER` | `s3` |
| `S3_BUCKET` | nome do bucket privado |
| `S3_REGION` | região do bucket |
| `S3_ENDPOINT` | endpoint HTTPS, somente se o provedor não for AWS |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | credenciais restritas do bucket |
| `S3_FORCE_PATH_STYLE` | `true` apenas se exigido pelo provedor compatível |
| `MAX_UPLOAD_BYTES` | `3145728` |
| `ALLOW_SELF_REGISTRATION` | `false` |

Deixar SMS, LLM e OIDC sem configuração se não forem usados no piloto. SMTP pode ser omitido se a equipe não depender de convite, OTP, recuperação de senha ou notificações por e-mail; sem SMTP, as mensagens ficam na outbox.

O SprintFlow usa autenticação própria, com usuários e sessões no PostgreSQL; não usa Supabase Auth para o login da aplicação. Em uma base de homologação vazia, `/setup` não funciona em produção. Para criar o primeiro administrador, configure SMTP, habilite temporariamente `ALLOW_SELF_REGISTRATION=true` apenas na homologação, registre e verifique uma conta de teste e execute `node server/scripts/promote-admin.js --email <email>` apontando para o mesmo banco de teste. Depois, volte `ALLOW_SELF_REGISTRATION=false` e faça novo deploy. Sem SMTP, o cadastro coloca o código de verificação na outbox e a pessoa não consegue concluir o login pelo fluxo normal.

Execute `npm run db:migrate` uma vez, como operação de implantação, contra o banco de teste antes de abrir a aplicação. O servidor não aplica migrações automaticamente ao iniciar. Para o runtime da Vercel, copie a URI do Transaction Pooler no painel **Connect** do Supabase; para uma operação local de migração, use uma URI de conexão que permita executar a migração e nunca a salve no Git.

### 4. Banco e dados

1. Confirmar que as migrações 001–006 já estão aplicadas no Supabase antes de apontar tráfego.
2. Conferir o usuário administrador e as contagens importadas antes do primeiro deploy. `/setup` funciona somente em desenvolvimento local com banco sem usuários; não está disponível na Vercel. O script `promote-admin.js` exige uma conta existente.
3. Fazer backup do PostgreSQL e validar como restaurá-lo antes de qualquer alteração de dados.
4. As quatro coleções ausentes e 27 referências órfãs permanecem limitações de dados conhecidas; documentar a aceitação do piloto. Não inventar registros para preenchê-las.

### 5. Deploy e smoke test

1. Fazer deploy sem apontar usuários ainda; esperar build verde. Se o build falhar
   com `No entrypoint found which imports fastify`, o `server.js` da raiz deixou de
   importar `fastify` diretamente — restaurá-lo antes de novo deploy.
2. Em `/api/health`, confirmar resposta da API e conexão ao Supabase.
3. Abrir a raiz do site e confirmar que a SPA carrega (o HTML e os assets com hash
   precisam estar disponíveis no deployment). Se a API responder mas a SPA der 404,
   conferir os logs do build, a detecção do preset Fastify e o Output Directory vazio.
4. Entrar com o administrador e conferir projetos, sprints e tarefas importados.
5. Validar autorização de um usuário comum e negar uma operação administrativa a essa conta.
6. Enviar um arquivo pequeno, baixá-lo com usuário autorizado e confirmar que o objeto continua no bucket.
7. Testar logout, login novamente, navegação por URL direta e recarregamento de uma rota SPA.
8. Só depois do aceite, associar/liberar o domínio estável e comunicar a equipe.

## Limitações operacionais do piloto

- O worker de e-mail atual é um processo CLI, não um daemon de função. Sem SMTP e execução agendada, e-mails enfileirados não são enviados. Pode-se liberar o piloto com contas existentes e fluxo manual de suporte; para usar e-mail, implementar e validar um endpoint cron protegido antes de depender dele.
- O limite padrão de payload da Vercel é 4,5 MB; por isso os uploads do app são configurados em 3 MiB. Arquivos maiores exigem uma estratégia de upload direto para storage ou uma configuração de payload ampliado disponível no plano/runtime.
- A função Node da Vercel executa por padrão em `iad1`. Depois de confirmar a região do projeto Supabase, alinhar a região da função para reduzir latência.
- O plano Hobby da Vercel é restrito a uso pessoal não comercial; validar o plano/termos adequados ao uso da equipe.
