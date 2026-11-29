'use strict';
// Cria/atualiza as tabelas do simulador no PostgreSQL (DATABASE_URL) e sai.
// Uso: npm run db:migrar   (os scripts em api/db são idempotentes)
const repo = require('./repositorio');

repo.migrar()
  .then(() => { console.log('Banco pronto.'); return repo.pool.end(); })
  .catch((e) => { console.error('Falha ao preparar o banco:', e.message); process.exit(1); });
