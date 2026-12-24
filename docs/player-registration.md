# Cadastro e autenticação do jogador

## Funcionalidades

- Portal público em `/players`; formulário de criação de conta em `/players/register`.
- Nome de usuário de 3–32 caracteres, e-mail com formato validado e senha com 12–128 caracteres (com confirmação). Usuário e e-mail têm unicidade case-insensitive.
- Contas públicas nascem ativas para acesso ao portal e com e-mail não verificado. A inscrição inicia uma sessão do jogador.
- Login com nome de usuário ou e-mail, perfil, status e saída da conta.
- A administração em `/` exibe a origem do cadastro, o status e a existência de credencial, sem expor hashes ou salts.
- A desativação de uma conta revoga todas as sessões atuais de jogador e impede novos logins. Reativar não restaura sessões anteriores.
- A configuração `PLAYER_REGISTRATION_ENABLED=false` bloqueia novos registros, mas não o login dos existentes. A configuração é aplicada na inicialização do serviço.

## Modelo de dados e migração

A tabela `accounts` existente recebe `origin`, `password_hash`, `password_salt` e `email_verified`, sem remover registros. A origem de contas legadas e manuais permanece `admin`, e os registros sem credencial não podem acessar o portal público. Cadastrados por conta própria têm origem `player`.

Uma conta administrativa sem senha não pode ser tomada por cadastro público com o mesmo usuário ou e-mail. O fluxo de convite/vinculação e recuperação de credenciais será implementado em etapa posterior.

As senhas são derivadas com scrypt e salt aleatório individual de 16 bytes. A chave derivada de 32 bytes e o salt são persistidos; a senha em texto puro não é gravada. A checagem de senha tem limite de quatro operações simultâneas por processo.

A tabela `player_sessions` mantém hash SHA-256 do token aleatório, identidade da conta, CSRF e expiração de 12 horas. O cookie `mmorpg_player` é HttpOnly, SameSite=Strict e separado do cookie administrativo. Com `COOKIE_SECURE=true`, os cookies requerem HTTPS. A administração não consegue reutilizar cookie de jogador, e jogador não consegue utilizar APIs administrativas.

## API

| Método | Endpoint | Resultado |
| --- | --- | --- |
| GET | `/api/player/config` | Informa se cadastros estão abertos |
| POST | `/api/player/register` | Cadastro com `username`, `email`, `password`, `passwordConfirmation`; cria sessão |
| POST | `/api/player/login` | Login com `identifier` (usuário ou e-mail) e `password` |
| GET | `/api/player/session` | Perfil e token CSRF da sessão |
| POST | `/api/player/logout` | Revoga sessão (header `x-csrf-token` obrigatório) |

As operações esperam JSON, não há CORS configurado. Rate limiting interno: 10 tentativas de registro e 15 logins por endereço de peer a cada dez minutos. Não confiar em cabeçalhos de identidade do cliente enviados por um navegador; configurar controle de abuso no proxy antes de publicação. O limitador é local ao processo.

## Validação

```bash
npm test
```

A suíte cobre novo cadastro, entradas inválidas, unicidade, verificação de hash/salt, login por e-mail/usuário, segregação de sessão, CSRF, revogação administrativa, reativação, fechamento de inscrição, migração legada e rate limiting. Os testes de QA sintéticos não cadastram jogadores no banco real.

## Pendências antes de publicação

- Confirmação do endereço de e-mail, recuperação segura de senha e convite de contas manuais.
- HTTPS, proxy e proteção adicional contra automatização abusiva, além de backups e revisão de privacidade.
- Integração com autenticação e perfil de um jogo autorizado; cadastro atual funciona apenas no portal.
- Não há envio de e-mails, personagens, pagamentos nem criação de acesso a um servidor rAthena nesta versão.
