# Ambiente de testes contínuos

## Fluxo

1. O processo `agent-worker` envia heartbeat para o portal e consulta a fila interna.
2. O portal reserva atomicamente um agente habilitado e cria uma execução com estado sintético novo.
3. A política do agente observa o estado retornado e escolhe sua próxima ação de acordo com objetivos.
4. O endpoint de simulação aplica regras e devolve o resultado. O worker verifica aceitação, transições e invariantes, além de confirmar que ações rejeitadas não causaram mutação.
5. O resultado e a trilha ficam persistidos, e o painel mostra as execuções.

Cada agente possui um intervalo de 60 segundos. O worker consulta a fila a cada 5 segundos por padrão e conduz uma execução de cada vez. O botão Executar agora antecipa a elegibilidade; se um run já está em progresso, a solicitação aguarda a conclusão. Pausar impede novas execuções, mas não cancela uma já iniciada. O worker fica online enquanto seu heartbeat tem menos de 45 segundos. Execuções sem atualização por 120 segundos são encerradas como falha na próxima consulta. O histórico conserva execuções finalizadas das últimas 48 horas, preservando métricas de 24 horas, e os 1.000 eventos administrativos mais recentes. A lista de execuções no painel exibe as 60 mais recentes.

## Cenários

| Agente | Objetivo | Validação negativa |
| --- | --- | --- |
| Explorador | Conectar, visitar duas zonas e voltar à base | Movimento por uma rota não permitida não altera o estado |
| Coletor | Coletar dois recursos, validar gasto de energia e depositar | Depósito fora da base é rejeitado sem mutação |
| Comerciante | Comprar e vender, comparar saldo e inventário | Compra acima do saldo não consome créditos ou itens |

Os perfis fazem escolhas orientadas ao estado, de forma determinística. Não são LLMs e não dependem de assinatura de IA. A abstração não possui acesso ao servidor upstream ou aos dados de jogadores, e usa um mundo original mínimo de QA.

## Interfaces

- `GET /healthz`: verificação de saúde.
- `/api/auth/*`: sessão de administrador.
- `/api/accounts`, `/api/agents`, `/api/runs`, `/api/audit`, `/api/dashboard`: APIs da administração.
- `POST /internal/heartbeat`, `/internal/claim`, `/internal/runs/:id/action`, `/internal/runs/:id/finish`: protocolo privado do worker, autenticado por `AGENT_TOKEN`, distinto da senha administrativa.

O serviço interno usa uma reserva transacional, sequência de ações e replay idempotente da mesma solicitação. Resultados fora de sequência são rejeitados. Cada execução possui estado independente dos demais agentes e das contas administrativas.

## Segurança e limitações

- O armazenamento SQLite do MVP suporta processo único do portal; o worker não acessa o banco diretamente. MariaDB continua opcional e sem integração implementada nesta versão.
- A autenticação administrativa usa scrypt e sessões com token aleatório armazenado como hash, cookie HttpOnly e proteção CSRF. O limitador de tentativas de login é local ao processo. Configure restrições de acesso e HTTPS antes da exposição pública.
- Existe cadastro e login independente de jogadores no portal. Ainda não existe integração com jogo, confirmação de e-mail, recuperação de senha, gateway de pagamento, autorização multiadministrador, MFA, backup automatizado nem teste de carga da VPS.
- Testes sintéticos verificam apenas o simulador e a API implementada; não demonstram funcionamento de um servidor MMORPG real.
- Para integrar um ambiente de jogo futuro, definir uma API de testes autorizada e isolada, com credenciais próprias e limites de execução. Não executar agentes em produção sem um projeto de testes específico.

## Testes automatizados

Execute `npm test`. A suíte cobre autenticação/CSRF, cadastro/busca/status, cadastro público e login de jogadores, revogação de sessões, migração, limitador de cadastro, auditoria, três cenários de agentes, replay, conflito de sequência, falhas, persistência e invariantes do mundo sintético.
