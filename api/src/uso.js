'use strict';

// Utilização de cada usuário, para o painel do administrador. Os contadores ficam na tabela
// usuario e são atualizados em segundo plano: uma falha aqui nunca derruba a operação do usuário.

const { pool } = require('./repositorio');

const CONTADORES = {
  simulacao: 'uso_simulacoes',
  notaCriada: 'uso_notas_criadas',
  recalculo: 'uso_recalculos',
  importacao: 'uso_importacoes',
  documento: 'uso_documentos',
};

/** Soma n ao contador do tipo indicado (simulacao, notaCriada, recalculo, importacao, documento). */
function registrar(usuarioId, tipo, n = 1) {
  const coluna = CONTADORES[tipo];
  if (!coluna || !usuarioId || !(n > 0)) return;
  pool.query(`UPDATE usuario SET ${coluna} = ${coluna} + $2 WHERE id=$1`, [usuarioId, Math.floor(n)])
    .catch((e) => console.error('[uso]', e.message));
}

/** Última atividade (qualquer chamada logada), gravada no máximo a cada 5 minutos por usuário. */
const ultimaMarcacao = new Map();
function marcarAtividade(usuarioId) {
  if (!usuarioId) return;
  const agora = Date.now();
  if (agora - (ultimaMarcacao.get(usuarioId) || 0) < 5 * 60e3) return;
  ultimaMarcacao.set(usuarioId, agora);
  pool.query('UPDATE usuario SET ultima_atividade=now() WHERE id=$1', [usuarioId])
    .catch((e) => console.error('[uso]', e.message));
}

/** Middleware: conta o uso quando a resposta termina com sucesso. */
const contar = (tipo, quantos = () => 1) => (req, res, next) => {
  res.on('finish', () => {
    if (res.statusCode < 400 && req.usuario) registrar(req.usuario.id, tipo, quantos(req, res));
  });
  next();
};

module.exports = { registrar, marcarAtividade, contar, CONTADORES };
