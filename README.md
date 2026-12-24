# Projeto MMORPG — desenvolvimento

Portal administrativo independente e ambiente de QA sintético. O portal permite cadastrar e autenticar jogadores, administrar contas, acompanhar auditoria e executar agentes autônomos de teste continuamente.

## Referência upstream

- Projeto: [rAthena](https://github.com/rathena/rathena)
- Branch upstream: `master`
- Licença informada pelo upstream: GPL-3.0.

O upstream é mantido como referência técnica em `docs/upstream.md`. Este repositório não contém cliente original, mapas, sprites, músicas ou outros recursos proprietários; recursos futuros devem ser próprios ou autorizados. Não há integração executada com um servidor de jogo.

## O que está implementado

- Portal web responsivo, login de administrador, sessão HttpOnly, proteção CSRF.
- Cadastro público de jogadores, senha armazenada com scrypt e salt individual, login por usuário ou e-mail e área da conta.
- Administração de contas, origem do cadastro, busca, ativação/desativação, revogação de sessões e trilha de auditoria. Registros manuais são metadados e não possuem credenciais; a autenticação de jogadores é independente da administração. Não há integração a um servidor de jogo.
- Worker de QA separado da aplicação web. Três agentes autônomos orientados por objetivos: Explorador, Coletor e Comerciante.
- Cada agente verifica ações válidas, negativas e invariantes; as execuções possuem status, detalhes, histórico e resultado.
- Pausa, retomada, execução sob demanda e recorrência de 60 segundos por agente.
- Simulação isolada: nenhum agente utiliza contas reais, serviços externos ou um modelo de linguagem. São políticas de decisão determinísticas baseadas em observações do ambiente.
- Persistência SQLite local, sem bibliotecas npm externas, para manter o MVP leve na VPS de 4 GB. MariaDB foi preservado como serviço opcional em `compose.mariadb.yaml` para integrações futuras.

## Testar em um GitHub Codespace privado

O repositório inclui `.devcontainer/devcontainer.json`, que executa os testes e inicia o portal e o worker automaticamente no ambiente de desenvolvimento GitHub Codespaces.

1. No repositório, abra **Code → Codespaces → Create codespace on main** (ou use o botão de criação de Codespaces).
2. Aguarde a preparação e abra a porta **8080** na aba **Ports**. Confirme que sua visibilidade é **Private**, não pública.
3. Na demonstração privada, entre com usuário `admin` e senha `admin`.
4. A página `/players/register` permite experimentar o cadastro; os dados de demonstração ficam em `data/demo/portal.sqlite`.

O script `bash scripts/start-demo.sh` inicia o ambiente manualmente se necessário. Use `bash scripts/stop-demo.sh` para encerrar os processos. O token interno é gerado localmente e não é publicado. Não exponha a porta de demonstração publicamente; `admin/admin` não é uma credencial de produção. GitHub Codespaces pode consumir a cota de horas e armazenamento da sua conta.

**Administrador persistido:** a aplicação cria o registro em `administrators` na primeira inicialização, armazenando somente o hash e o salt. A credencial inicial é preservada em reinicializações; para alterá-la explicitamente, informe uma nova senha forte e `ADMIN_RESET_PASSWORD=true` na inicialização (depois desative o indicador). O modo demo aceita a senha padrão apenas com Node em desenvolvimento e servidor em loopback. Para a VPS use a configuração de produção com senha forte.

## Iniciar com Docker Compose

Requisitos: Docker Engine e Docker Compose v2.

```bash
cp .env.example .env
# Edite .env e informe ADMIN_PASSWORD (12+ caracteres) e AGENT_TOKEN (32+).
# Para gerar valores aleatórios, execute cada comando separadamente:
openssl rand -hex 24
openssl rand -hex 32
docker compose up -d --build
docker compose ps
docker compose logs -f agent-worker
```

O portal fica em `http://127.0.0.1:8080` no servidor (porta configurável). A conexão é limitada à interface de loopback; o worker não possui porta publicada. Para acessar com segurança durante desenvolvimento remoto, use um túnel SSH (substitua os valores pelos dados da VPS):

```bash
ssh -L 8080:127.0.0.1:8080 usuario@IP_DA_VPS
```

Então abra `http://localhost:8080/` no seu computador. Faça login com `ADMIN_USER` e `ADMIN_PASSWORD` definidos em `.env`.

### Portal de jogadores

- `http://localhost:8080/players/register`: novo cadastro.
- `http://localhost:8080/players`: entrada e área do jogador.
- Para suspender novos cadastros, altere `PLAYER_REGISTRATION_ENABLED=false` em `.env` e recrie o serviço do portal. Jogadores já registrados continuam podendo entrar.

As contas públicas aparecem imediatamente na administração. O e-mail é validado apenas no formato e permanece não verificado. Não há envio de e-mails, recuperação de senha ou vínculo com o jogo ainda. Veja `docs/player-registration.md`.

### Publicação

Antes de expor publicamente, configure HTTPS e controle de acesso no proxy/rede, ajuste o encaminhamento da aplicação e defina `COOKIE_SECURE=true`. Bloqueie a rota `/internal/` no proxy público. Não exponha MariaDB ou serviços internos externamente. A publicação com domínio e Cloudflare ainda não foi realizada. O portal usa um administrador inicial configurado por ambiente; funções adicionais e MFA permanecem como próximos passos. Configure rate limiting no proxy público: os limites internos são por endereço do peer de rede (não confiam em cabeçalhos encaminhados). Revise proteção antiabuso, confirmação de e-mail, recuperação de senha e política de privacidade antes de abrir o cadastro publicamente.

## Desenvolvimento e testes

Node.js 24+ (com SQLite integrado), sem instalação de dependências npm.

```bash
npm test
node --env-file=.env portal/server.mjs
# Em outro terminal, no mesmo ambiente local:
PORTAL_URL=http://127.0.0.1:8080 node --env-file=.env agent-worker/worker.mjs
```

O comando local do portal utiliza `./data/portal.sqlite` por padrão. A variável `DB_PATH` pode trocar o caminho. Em Docker, os dados são persistidos no volume `portal_data`. O Compose usa limites de memória de 256 MiB (portal) e 192 MiB (worker); são limites de configuração, não medições de uso real.

## Organização

- `portal/`: API, armazenamento e interface web.
- `agent-worker/`: processo contínuo e políticas dos agentes.
- `shared/`: mundo sintético de testes.
- `test/`: testes automatizados.
- `docs/testing.md`: arquitetura, cenários, segurança e limitações.
- `compose.yaml`: portal e worker; `compose.mariadb.yaml`: banco opcional preservado.

## Próximas etapas

- [x] Autenticação e painel administrativo independente.
- [x] Registro administrativo de contas, status e auditoria.
- [x] Cadastro público, login e área de jogador no portal.
- [ ] Confirmar e-mail, recuperação de senha e vinculação das contas legadas.
- [x] Agentes de QA e histórico de testes recorrentes.
- [ ] Validar implantação Docker real na VPS.
- [ ] Backup automatizado, domínio e HTTPS.
- [ ] Integração com um sistema de gameplay e recursos próprios ou autorizados.
- [ ] Gerenciamento de múltiplos administradores, MFA, loja e pagamentos.

Nunca envie segredos, tokens, backups ou dados reais de jogadores ao repositório.
