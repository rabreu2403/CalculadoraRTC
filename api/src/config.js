'use strict';

const env = process.env;

module.exports = {
  porta: Number(env.PORTA || 3000),
  databaseUrl: env.DATABASE_URL || 'postgres://simulador:simulador@localhost:5432/simulador',
  // Serviços oficiais da Receita Federal (nomes de serviço do docker compose)
  calcRegimeRegular: env.CALC_REGIME_REGULAR_URL || 'http://localhost:8080/api',
  calcSimplesNacional: env.CALC_SIMPLES_NACIONAL_URL || 'http://localhost:8082/api',
  danfse: env.DANFSE_URL || 'http://localhost:8090',
  timeoutMs: Number(env.TIMEOUT_OFICIAIS_MS || 30000),
  // Arquivo de log escrito pelo agente de atualização (volume compartilhado)
  logAtualizacoes: env.LOG_ATUALIZACOES || '/estado/atualizacoes.jsonl',
  versoesArquivo: env.VERSOES_ARQUIVO || '/estado/versoes.json',
};
