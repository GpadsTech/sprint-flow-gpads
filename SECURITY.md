# Segurança do SprintFlow

Este documento descreve o modelo de ameaça e os controles presentes no runtime independente. Ele não substitui o hardening da infraestrutura, a política de dados da organização nem um teste de segurança independente.

## Estado e versões suportadas

O diretório de trabalho examinado não contém metadados Git, tags ou histórico público de versões que permitam declarar uma linha `main`, um ciclo de suporte ou compatibilidade com versões anteriores. Antes da produção, identifique o repositório/artefato autoritativo, defina ciclo de vida, política de correção e política de fim de suporte.

A aplicação ainda tem gates abertos: MFA não é obrigatório por papel, não há antivírus/DLP, não há auditoria de runtime em `audit_events`, não há WAF/limitação global de taxa pronta e as integrações externas exigem configuração e verificação do operador. A limitação de taxa específica de autenticação existe no PostgreSQL, mas não protege todas as rotas HTTP.

## Resumo do modelo de ameaça

### Ativos protegidos

- senhas, hashes de senha, OTP, tokens de reset/convite e segredos MFA;
- tokens de sessão, tokens CSRF e transações OIDC;
- projetos, sprints, tarefas, notas, comentários, backlogs, reuniões, atividades e apontamentos de tempo;
- arquivos enviados, anexos e fotos de perfil;
- mensagens e erros da `email_outbox`;
- credenciais de PostgreSQL, SMTP, storage, OIDC, SMS e LLM;
- `SESSION_SECRET`, `ENCRYPTION_KEY` e chaves anteriores durante rotação;
- integridade do backup, manifesto, migrações e referências entre entidades.

### Fronteiras de confiança

1. **Navegador → API:** a API é a fronteira de autorização; a UI não é controle de acesso.
2. **API → PostgreSQL:** consultas são parametrizadas e nomes de tabela/entidade vêm de allowlists.
3. **API → storage:** objetos só são expostos por rota autenticada e metadados em `files`.
4. **API → serviços externos:** respostas de SMTP, webhook SMS, OIDC e LLM são não confiáveis.
5. **Backup/legado → destino:** JSON, manifesto e arquivos legados são entradas possivelmente malformadas e contendo PII.
6. **Edge → API:** cabeçalhos de proxy, IP de origem, TLS, limites e limitação global de taxa são configuração operacional.

### Adversários considerados

- usuário anônimo tentando abuso de login, cadastro, reset, OTP, MFA ou enumeração de contas;
- usuário autenticado tentando acessar ou alterar dados de terceiros;
- atacante com cookie de sessão, token CSRF ou challenge MFA obtido indevidamente;
- autor de upload tentando contornar tipo/tamanho, caminho ou controle de acesso;
- comprometimento de credencial de storage, SMTP, OIDC, SMS ou LLM;
- adulteração do backup, manifesto, migração ou dados já importados;
- operador ou processo com acesso indevido a `.env`, dumps, logs ou Storage local.

### Limites explícitos

O repositório não implementa WAF/limitação de taxa HTTP global, antivírus, DLP, SIEM, mTLS, auditoria de runtime em `audit_events`, rotação automática de chaves, recifragem automática de dados existentes ou política obrigatória de MFA por papel. Esses controles devem existir na infraestrutura ou ser implementados antes de depender deles.

## Senhas e tokens de autenticação

### Senhas

-derivação com `scrypt` (`N=16384`, `r=8`, `p=1`, saída de 64 bytes);
- salt aleatório de 16 bytes por senha e comparação em tempo constante;
- o formato armazenado inclui algoritmo, parâmetros, salt e hash;
- a senha em claro não é gravada no banco;
- `PASSWORD_MIN_LENGTH` tem padrão 10 e máximo técnico de 128 caracteres;
- não há regra de composição nem verificação contra listas de senhas comprometidas.

A política organizacional deve complementar o código com bloqueio de credenciais comprometidas e MFA obrigatório para administradores e outros papéis críticos.

### OTP, reset e convite

- OTP, reset e convite são armazenados como hash SHA-256, com expiração e consumo único;
- OTP de e-mail expira em 15 minutos e tem limite próprio de tentativas;
- reset de senha expira em uma hora e revoga todas as sessões do usuário após sucesso;
- login e reset retornam respostas que não revelam a existência de uma conta;
- o envio depende da outbox e, para entrega real, de SMTP configurado e worker executado.

## Sessões e cookies

### Sessão opaca

- o navegador recebe um token opaco aleatório de 32 bytes em cookie `HttpOnly`;
- o PostgreSQL armazena somente `SHA-256(token)`, expiração, `User-Agent`, IP e estado de revogação;
- logout revoga a sessão;
- redefinição de senha revoga todas as sessões do usuário;
- a sessão é recusada quando está expirada, revogada ou o usuário está desabilitado;
- a duração é controlada por `SESSION_TTL_HOURS` (168 horas por padrão);
- o token de sessão não é armazenado em `localStorage`/`sessionStorage`.

Trocar `SESSION_SECRET` invalida as sessões/CSRF existentes, pois o token CSRF é derivado do segredo e do token da sessão. Faça a rotação de forma coordenada e aceite reautenticação.

### Cookies

O cookie de sessão usa:

- `HttpOnly`;
- `SameSite=Lax`;
- `Secure` quando `COOKIE_SECURE=true` (obrigatório em produção);
- `Path=/`;
- expiração igual à sessão.

O cookie CSRF é legível pelo JavaScript (`HttpOnly=false`), também com `SameSite=Lax`, `Secure` conforme configuração e `Path=/`. Ele não substitui o cookie de sessão.

O cookie de transferência do challenge MFA é `HttpOnly`, restrito a `/api/auth/mfa`, usa `Secure` em produção e contém payload cifrado. Ele não expõe o segredo TOTP nem o telefone em claro.

O cookie de vínculo do fluxo OIDC é `HttpOnly`, usa `SameSite=Lax`, fica restrito a `/api/auth/oauth` e expira em dez minutos. Ele vincula o callback ao navegador que iniciou a transação e é removido após o callback.

O cookie de dispositivo confiável é `HttpOnly`, usa `SameSite=Lax` e dura 30 dias. Ele contém um token aleatório; somente o digest é persistido, junto com o fator MFA verificado. A revogação do fator ou do dispositivo invalida esse cookie. A migração `005_auth_hardening.sql` adiciona os campos de vínculo do navegador e do fator/token revogável usados por esses controles.

## CSRF e origem

Todas as requisições de mutação (`POST`, `PUT`, `PATCH`, `DELETE`) sob `/api/` exigem, por padrão:

1. token CSRF no cabeçalho `x-csrf-token`;
2. o mesmo token no cookie CSRF;
3. igualdade em tempo constante;
4. para sessão autenticada, vínculo com o token CSRF derivado da sessão persistida.

A API também rejeita:

- `Origin` fora de `APP_ORIGIN`/`ALLOWED_ORIGINS`;
- requisição cross-site sem origem permitido, identificada por `Sec-Fetch-Site: cross-site`.

São isentas de CSRF:

- `/api/auth/login`;
- `/api/auth/register`;
- `/api/auth/password/forgot`;
- `/api/auth/password/reset`;
- callback OIDC.

A exclusão do callback OIDC é limitada ao fluxo OIDC. O callback valida `state`, `nonce`, PKCE, expiração e vínculo com o navegador que iniciou a transação; o caminho de retorno é reduzido a um caminho interno de mesma origem. As rotas isentas ainda validam o corpo, limitam a taxa quando aplicável e devem ficar protegidas no edge.

## Limitação de taxa

O runtime mantém limitadores de taxa de autenticação no PostgreSQL, em `rate_limit_buckets` (migração `004_security_hardening.sql`). O estado é compartilhado entre réplicas. Os identificadores de origem (IP, e-mail, token, challenge ou fator) são armazenados apenas como digest HMAC derivado de `ENCRYPTION_KEY`.

### Janela e limites padrão

| Controle | Padrão |
|---|---:|
| janela | 900 segundos |
| IP por ação | 50 tentativas |
| login por identidade | 5 |
| registro por identidade | 5 |
| início de OIDC por provedor | 20 |
| OTP de e-mail por identidade | 5 |
| reenvio de OTP por identidade | 3 |
| solicitação de reset por identidade | 5 |
| reset por token | 5 |
| verificação/setup MFA por challenge/fator | 5 |
| reenvio MFA por challenge/fator | 3 |
| challenge MFA por usuário | 10 |

O limite por identidade e o limite por IP são avaliados juntos. Tentativas bem-sucedidas decrementam o contador. A resposta de bloqueio é HTTP 429 com `Retry-After`. O cadastro por convite usa a mesma rota e o mesmo limite de registro.

Em produção, `TRUSTED_PROXY_CIDRS` deve identificar os proxies confiáveis. Sem essa configuração, o runtime registra um alerta porque clientes atrás de um proxy reverso podem ser agrupados em um único bucket por IP.

### Lacunas que exigem edge

Não há limitação de taxa da aplicação para todas as rotas, para upload, para o início do setup de MFA e para tráfego geral. Use WAF/limitação de taxa no edge por IP e por conta para:

- login, registro, reset, OTP e convite;
- MFA, setup, reenvio e recuperação;
- uploads e funções de importação;
- qualquer endpoint público de alto custo.

O limitador da aplicação depende do PostgreSQL. Não o contorne degradando o banco; se o estado não puder ser lido, a rota deve falhar de forma segura. O controle de autenticação no PostgreSQL não equivale a WAF ou limitação global de requisições.

## MFA

- TOTP e SMS são suportados;
- a política exposta por `/api/auth/options` é `optional`;
- quando existe um fator habilitado, login por senha ou OIDC exige challenge MFA;
- challenges duram `MFA_CHALLENGE_TTL_SECONDS` (600 segundos por padrão), são de uso único e aceitam no máximo cinco tentativas inválidas;
- códigos TOTP não podem ser reutilizados porque o último contador aceito é persistido;
- o segredo TOTP e o telefone SMS são cifrados com `ENCRYPTION_KEY` e propósito separado;
- SMS usa `SMS_WEBHOOK_URL` e `SMS_WEBHOOK_TOKEN`; não existe integração direta com operadora;
- dispositivos confiáveis são opcionais, duram 30 dias e são identificados por um token aleatório, revogável e vinculado ao usuário e ao fator MFA verificado;
- somente o digest do token é persistido; o `User-Agent` é apenas um dado auxiliar e não autentica o dispositivo;
- a desativação de SMS exige challenge e código; a de TOTP exige o código do fator.

Antes da produção, a organização deve decidir se MFA será obrigatório para administradores, como recuperar contas e como revogar fatores. O código não implementa recuperação administrativa nem política de obrigatoriedade por papel.

## OIDC

Provedores suportados: `google`, `microsoft`, `apple` e `sso`. Um provedor só aparece quando `ISSUER` e `CLIENT_ID` estão configurados.

- discovery do emissor é feito no servidor;
- a URI de redirecionamento é `${API_BASE_URL}/api/auth/oauth/{provider}/callback`;
- são usados `state`, `nonce`, PKCE S256 e os escopos `openid email profile`;
- a transação expira em 10 minutos e é consumida uma única vez;
- `state`, verifier PKCE e `nonce` são cifrados com `ENCRYPTION_KEY`;
- o código é trocado no callback e as declarações exigem `sub` e `email`;
- cliente público sem `CLIENT_SECRET` é aceito por usar PKCE;
- o vínculo OIDC é salvo pelos campos `(provider, provider_subject)`;
- uma conta local existente pode ser vinculada pelo e-mail retornado pelo provedor somente quando a declaração `email_verified` é explicitamente `true`;
- criação e vínculo de contas por OIDC exigem e-mail confirmado pelo provedor;
- contas locais desabilitadas são recusadas.

Produção deve exigir HTTPS, URIs de redirecionamento exatas, emissor confiável, rotação do segredo do cliente e teste de vínculo de contas. O código não consome tokens de API do provedor nem persiste tokens de acesso/refresh.

## Cifragem, separação e rotação de chaves

### Separação de responsabilidades

- `SESSION_SECRET` protege a derivação do token CSRF e é segredo de sessão;
- `ENCRYPTION_KEY` protege segredos persistidos: fatores TOTP, telefones SMS, transações OIDC, payload de transferência MFA e identificadores dos limitadores de taxa;
- as chaves são derivadas por propósito, de modo que o mesmo segredo não é reutilizado diretamente para contextos diferentes;
- AES-256-GCM usa IV aleatório e tag de autenticação por valor;
- `ENCRYPTION_KEY` e `ENCRYPTION_KEY_PREVIOUS` não podem ser iguais a `SESSION_SECRET` nem duplicados;
- em produção, `ENCRYPTION_KEY` é obrigatório e precisa ter 32 caracteres ou mais.

### Rotação de `ENCRYPTION_KEY`

A rotação é suportada com leitura da chave anterior, mas não com recifragem automática:

1. gere uma chave nova, distinta de `SESSION_SECRET` e das chaves anteriores;
2. defina a nova chave em `ENCRYPTION_KEY`;
3. coloque a chave antiga em `ENCRYPTION_KEY_PREVIOUS`, separada por vírgula, durante a janela aprovada;
4. reinicie todas as réplicas de forma coordenada;
5. verifique login TOTP/SMS, OAuth em andamento e leitura dos objetos cifrados ainda existentes;
6. reescreva/recifre os valores autorizados para a chave atual por procedimento aprovado e auditável;
7. confirme que nenhum dado ativo depende da chave anterior;
8. remova `ENCRYPTION_KEY_PREVIOUS` e destrua a chave antiga conforme a política.

O código tenta a chave atual e depois as anteriores. Valores já cifrados permanecem cifrados com a chave anterior até serem reescritos; não há script/job de recifragem em massa. Os identificadores dos limitadores de taxa mudam com a chave, o que pode reiniciar contadores de forma esperada. O token de dispositivo confiável é armazenado como digest independente da chave de cifragem e permanece válido até expirar ou ser revogado. Os responsáveis de segurança e de dados devem aprovar a rotação.

### Rotação de `SESSION_SECRET`

1. avise usuários e coordene manutenção;
2. mantenha o valor anterior em local seguro para rollback durante a janela técnica aprovada, sem configurá-lo como uma chave anterior funcional;
3. troque em todas as réplicas de forma coordenada;
4. force reautenticação;
5. invalide challenges/sessões pendentes;
6. confirme login, logout, CSRF e MFA;
7. descarte o valor anterior.

A rotação de `SESSION_SECRET` não deve ser misturada à rotação de `ENCRYPTION_KEY` sem um plano explícito.

## Autorização

A autorização é aplicada no servidor:

- `Project`, `Sprint`, `BacklogItem` e criação de `Task` exigem administrador;
- membros de projeto podem ler projeto e listar apenas projetos dos quais participem;
- usuários comuns podem alterar em `Task` somente `status`, `completed_date`, `attachments` e `dependencies`, quando são responsáveis/membros;
- `Note` e `Comment` podem ser alterados/excluídos por autor/criador;
- `Meeting` pode ser alterada/excluída pelo criador;
- `TaskActivity` e `TimeEntry` são associadas ao usuário autenticado;
- `TimeEntry` é visível, alterável e removível pelo próprio usuário ou administrador;
- exportação completa (`backupData`), convite, importação Markdown e mudança de papel exigem administrador;
- administradores podem ler todos os arquivos; usuários comuns, apenas os seus ou arquivos vinculados a uma entidade existente.

O papel é relido do banco nas operações privilegiadas. A UI não é usada como controle de acesso.

## Uploads e storage

### Fluxo implementado

- upload exige sessão autenticada e `multipart/form-data`;
- há limite de tamanho por `MAX_UPLOAD_BYTES` (10 MiB por padrão), um arquivo por requisição e limite de corpo;
- o tipo MIME é normalizado e precisa estar em `ALLOWED_MIME_TYPES`;
- o nome no armazenamento é gerado no servidor; o nome original é sanitizado;
- o storage local fica fora da raiz pública e protege contra travessia de caminho;
- no S3, objetos são gravados com `ServerSideEncryption: AES256`;
- a leitura de arquivo S3 gera URL assinada temporária (`S3_SIGNED_URL_SECONDS`, padrão 300 segundos);
- metadados de titularidade ficam em `files`.

### Controle de acesso atual

A rota `GET /api/files/:id` exige sessão. Permite acesso ao:

- dono do arquivo;
- administrador;
- usuário autenticado quando o arquivo está vinculado a uma `Task` ou `User` existente.

O terceiro caso não verifica a participação do usuário na `Task` ou `User` vinculada. Se o modelo de dados exigir isolamento por projeto, restrinja a exposição ou corrija essa autorização antes de produção.

### Riscos residuais

- tipo MIME e nome chegam do cliente; a allowlist não substitui inspeção de conteúdo;
- não há antivírus, sandbox, DLP ou remoção de metadados;
- o bucket deve bloquear acesso público e limitar política IAM ao prefixo da aplicação;
- `S3_ENDPOINT` pode apontar para storage compatível; garanta TLS e validação de CA;
- o driver local exige volume persistente, backup, permissões do sistema de arquivos e isolamento entre réplicas;
- URLs S3 assinadas podem vazar para logs/histórico do navegador durante a validade;
- o upload não valida que o conteúdo corresponde à extensão/nome;
- o acesso de arquivo vinculado no código atual não verifica a participação do usuário na `Task`/`User` vinculada; restrinja a exposição ou corrija essa autorização antes de produção se o modelo de dados exigir isolamento por projeto.

## Segredos e configuração

- segredos são somente do servidor e não devem usar prefixo `VITE_`;
- `.env` e `.env.*` estão ignorados, exceto `.env.example`;
- `SESSION_SECRET`, `ENCRYPTION_KEY`, senhas SMTP, chaves S3, tokens OIDC/SMS e `LLM_API_KEY` devem residir em um gerenciador de segredos;
- não registre `.env`, cabeçalhos de autorização, cookies, códigos OTP ou corpo completo de requisições;
- `LOG_LEVEL` controla o detalhe do Fastify, mas não é redação automática de PII;
- qualquer string de conexão, URL assinada ou erro de provedor deve ser sanitizado antes de ser publicado;
- segregue ambientes e credenciais de staging/produção;
- não reutilize credenciais de desenvolvimento em produção.

## Dados, privacidade e retenção

O backup e os arquivos legados podem conter nomes, e-mails, telefones, documentos e links de projetos. Antes de mover, copiar ou reter:

- classifique os dados e registre a base legal/uso autorizado;
- mantenha backups cifrados e com acesso restrito;
- restrinja logs e relatórios de auditoria a quem precisa conhecê-los;
- defina retenção e descarte de backups, `email_outbox`, sessões, tokens e arquivos órfãos;
- evite anexar backup ou manifesto a chamados públicos;
- considere que `email_outbox.html`, `last_error`, `User-Agent` e IP podem conter dados pessoais;
- documente o procedimento para responder a solicitação de acesso/correção/eliminação quando a base legal permitir.

O runtime atual não implementa DSR automatizado, expurgo automático de tokens/sessões ou retenção configurável da outbox.

## Checklist de segurança para produção

- [ ] `npm run check` aprovado no artefato exato;
- [ ] HTTPS obrigatório em `APP_ORIGIN`, `API_BASE_URL`, `SMS_WEBHOOK_URL`, `LLM_BASE_URL`, `S3_ENDPOINT` e emissores OIDC quando definidos;
- [ ] `COOKIE_SECURE=true`;
- [ ] `SESSION_SECRET` forte, estável e distinto de `ENCRYPTION_KEY`;
- [ ] `ENCRYPTION_KEY` forte, distinta e com procedimento de rotação testado;
- [ ] `ENCRYPTION_KEY_PREVIOUS` vazio ou formalmente justificado durante uma rotação;
- [ ] `TRUSTED_PROXY_CIDRS` corresponde aos proxies confiáveis em produção;
- [ ] sessão expiração/revogação e logout testados;
- [ ] CSRF, login, reset, OTP, MFA e OIDC testados com casos negativos;
- [ ] limitadores de taxa da aplicação testados para as rotas de autenticação;
- [ ] WAF/limitação global de taxa no edge para login/registro/reset/convite/MFA/uploads;
- [ ] MFA obrigatório para papéis críticos, se exigido;
- [ ] PostgreSQL com TLS, menor privilégio, backup e restauração testados;
- [ ] bucket S3 privado, IAM mínimo, SSE, ciclo de vida e URL assinada testados;
- [ ] SMTP real testado, SPF/DKIM/DMARC configurados e worker agendado, somente se e-mail estiver habilitado;
- [ ] SMS, OIDC e LLM testados somente quando habilitados;
- [ ] sanitização de logs e ausência de segredos/PII em relatórios;
- [ ] política de retenção/expurgo implementada ou formalmente aceita;
- [ ] vulnerabilidades de dependências e da imagem de runtime revisadas;
- [ ] plano de resposta a comprometimento de segredo ensaiado;
- [ ] canal privado de reporte de vulnerabilidade definido.

## Política de reporte

Não publique vulnerabilidades exploráveis, credenciais, tokens, cookies, dados pessoais ou conteúdo do banco em issue pública.

Até a organização definir um endereço/canal específico, use um canal privado já aprovado com o mantenedor do projeto. O reporte deve conter:

- rota, função ou componente afetado;
- versão/commit e ambiente;
- passos de reprodução com dados sintéticos;
- impacto e pré-condições;
- evidência sanitizada;
- mitigação conhecida, se houver.

O mantenedor deve confirmar o recebimento por canal privado, classificar a severidade, atribuir um responsável e comunicar a janela de correção. A política pública de suporte e os contatos de escalonamento ainda não estão definidos neste repositório e devem ser preenchidos antes da produção.
