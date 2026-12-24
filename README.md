# Projeto MMORPG — desenvolvimento

Repositório de trabalho do projeto, separado de dependências de terceiros e de recursos do jogo.

## Referência upstream

- Projeto: [rAthena](https://github.com/rathena/rathena)
- Branch upstream: `master`
- Licença informada pelo upstream: GPL-3.0.

A referência ao rAthena não inclui uma cópia do cliente original nem de seus mapas, sprites, músicas ou outros arquivos proprietários. Recursos do jogo devem ser próprios ou devidamente autorizados. As licenças dos componentes deverão ser preservadas.

## Arquitetura inicial

- VPS Linux de 4 GB de RAM.
- Docker Compose para serviços de infraestrutura.
- MariaDB para o banco de dados independente do portal.
- Portal de administração e contas (a implementar).
- Cliente web e sistema multiplayer com recursos próprios ou autorizados (a definir).
- Proxy HTTPS e domínio (a configurar).

## Ambiente local

Após instalar Docker e Docker Compose, copie `.env.example` para `.env` e defina senhas fortes e distintas. Execute:

```bash
docker compose up -d
docker compose ps
```

O Compose inicial disponibiliza somente o banco de dados na rede interna do projeto. Não publica a porta do banco na internet.

## Próximas etapas

- [ ] Validar a infraestrutura local.
- [ ] Implementar autenticação e painel administrativo independente.
- [ ] Definir o modelo de contas, permissões e auditoria.
- [ ] Planejar o cliente web e os recursos autorizados.
- [ ] Configurar backups, HTTPS e monitoramento.
- [ ] Testar a capacidade da VPS antes de publicar serviços.

Nunca enviar senhas, tokens, backups ou arquivos privados ao repositório.
