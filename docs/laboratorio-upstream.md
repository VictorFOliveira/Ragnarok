# Laboratório de integração upstream — rAthena e FluxCP

Validação realizada em 24/12/2026, no ambiente local isolado de desenvolvimento, sem exposição pública e sem uso de arquivos gráficos ou cliente do jogo proprietário.

## Revisões verificadas
- [rAthena](https://github.com/rathena/rathena/commit/1c3305835acb7387463b9e1395c2b58082bc8a1b) — código C++ oficial, login-server e char-server compilados diretamente.
- [FluxCP](https://github.com/rathena/FluxCP/commit/98cd4b8fd83228c11b36fb3d097b8e0f7c105a8d) — painel PHP oficial.
- MariaDB 11.8.9 e PHP 8.4.29, executados em uma instalação local sem Docker.

## Evidências
- Importação de `sql-files/main.sql` e `sql-files/logs.sql` no MariaDB: sucesso.
- Tabelas `login` e `char`: ambas presentes.
- Compilação dos dois executáveis de autenticação e personagem: sucesso.
- `login-server`: conectado ao banco e ouvindo somente no loopback durante o teste.
- FluxCP: instalador HTTP 200, autenticação do instalador e criação de 25 tabelas `cp_*`.
- Formulário de login original do FluxCP: HTTP 200.
- Login com conta administrativa sintética (grupo 99): HTTP 302 para a página inicial e registro de sucesso no banco. A conta e o registro de teste foram removidos.

## Limites
A validação não iniciou o mundo do jogo nem um cliente gráfico. O char-server foi compilado, mas não executado. Os serviços foram encerrados após a verificação. O ambiente local não oferece uma URL de acesso público persistente. A interface Sites anterior é um protótipo separado, não um servidor rAthena.

O código do FluxCP registra dados de credencial nos logs de autenticação nessa revisão; antes de qualquer teste com credenciais reais ou publicação, revisar o fluxo de autenticação, remover os registros sensíveis e reforçar o acesso. Em PHP 8.4 há avisos de depreciação que devem ser revisados. Nenhuma credencial, arte do jogo, mapa ou banco de dados local deve ser versionado.

A próxima etapa técnica é preparar um ambiente persistente de teste para estes componentes de código aberto, com acesso restrito. Um cliente web e quaisquer recursos do jogo exigem autorização própria e não fazem parte desta validação.
