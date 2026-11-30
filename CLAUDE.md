# Regras do projeto (CalculadoraRTC)

- Responder e escrever em português.
- Toda mudança vai por pull request para revisão do Roberto; nunca push direto na `main`.

## Dados dos usuários: atualizações nunca apagam nada

Contas, notas (com XML e DANFE importados), itens, chamados, mensagens, anexos, aceite do termo de uso
e contadores de uso ficam no PostgreSQL (`DATABASE_URL`). Uma atualização (`npm run atualizar`, Redeploy,
reinício da app) **nunca** pode apagar, esvaziar ou reescrever esses dados.

- Os scripts em `api/db/*.sql` rodam inteiros a cada atualização e a cada início da app. Eles só podem
  **acrescentar**: `CREATE TABLE/INDEX IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`.
  Proibido: `DROP TABLE/COLUMN/SCHEMA/DATABASE`, `DROP ... CASCADE`, `TRUNCATE`, `DELETE`, `UPDATE` que não seja
  só para preencher vazios (`WHERE coluna IS NULL`), `ALTER COLUMN ... TYPE`, `RENAME`, `SET UNLOGGED`.
- `api/src/protecao-migracoes.js` recusa esses comandos antes de tocar no banco, e
  `api/test/protecao-dados.test.js` falha se algum entrar no repositório. Não desligue, não pule e não
  afrouxe essa guarda nem o teste. Funcionalidade que deixou de existir: a tabela/coluna fica no banco, sem uso.
- Se uma remoção de dados for mesmo necessária, pare e peça aprovação explícita do Roberto, com backup feito antes.
- Código da app (`api/src`) não muda estrutura do banco (`ALTER TABLE`, `DROP`, `TRUNCATE`); isso fica só em `api/db`.
- Apagar dados só acontece por escolha do próprio usuário ("Apagar meus dados": diária às 23h59, ao sair ou na hora)
  e sempre filtrado por `usuario_id`. Isso é intencional e continua.
- `npm run atualizar` faz backup do banco (`npm run backup`, pasta `.backups/`, 10 mais novos) antes do
  `db:migrar` e não mexe no banco se o backup falhar. Restaurar: `npm run restaurar -- <arquivo>` (só acrescenta).
- `.backups/` tem dados pessoais: nunca versionar nem anexar em PR.
