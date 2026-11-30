'use strict';

// Exclusão dos dados de cada usuário (as notas e seus itens; a conta, a senha e as chaves continuam):
// - diariamente às 23h59 (horário de Brasília), para quem ligou a opção;
// - ao sair (botão Sair), para quem ligou a opção;
// - sob demanda, confirmando com a senha.
// A tarefa diária roda dentro do próprio app (no Replit não há cron) e, se o app estava parado
// às 23h59, roda assim que ele volta.

const { pool } = require('./repositorio');

const TAREFA = 'apagar-dados-diario';
const HORA = 23;
const MINUTO = 59;
const FUSO_MIN = -180; // Brasília, UTC-3 (sem horário de verão desde 2019)

/** Data (AAAA-MM-DD) do último horário de 23h59 de Brasília que já passou. */
function ultimoHorario(agora = new Date()) {
  const local = new Date(agora.getTime() + FUSO_MIN * 60e3);
  const passou = local.getUTCHours() * 60 + local.getUTCMinutes() >= HORA * 60 + MINUTO;
  if (!passou) local.setUTCDate(local.getUTCDate() - 1);
  return local.toISOString().slice(0, 10);
}

/** Apaga as notas de um usuário. Devolve quantas foram apagadas. */
async function apagarDadosDoUsuario(usuarioId, cliente = pool) {
  const r = await cliente.query('DELETE FROM nota WHERE usuario_id=$1', [usuarioId]);
  await cliente.query('UPDATE usuario SET dados_apagados_em=now() WHERE id=$1', [usuarioId]);
  return r.rowCount;
}

/** Roda a limpeza diária se o horário de hoje (ou um que ficou para trás) ainda não foi feito. */
async function verificarLimpezaDiaria(agora = new Date()) {
  const dia = ultimoHorario(agora);
  // Primeira vez: só marca, para não apagar nada no momento em que o app é instalado.
  await pool.query(
    'INSERT INTO tarefa_agendada (nome, ultima_execucao) VALUES ($1, $2) ON CONFLICT (nome) DO NOTHING', [TAREFA, dia]);
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    // Só uma instância "pega" o dia (o UPDATE com a condição funciona como trava).
    const { rowCount } = await cliente.query(
      'UPDATE tarefa_agendada SET ultima_execucao=$2 WHERE nome=$1 AND ultima_execucao < $2', [TAREFA, dia]);
    if (!rowCount) { await cliente.query('ROLLBACK'); return null; }
    const { rows } = await cliente.query(
      `WITH alvo AS (SELECT id FROM usuario WHERE apagar_diariamente),
            apagadas AS (DELETE FROM nota WHERE usuario_id IN (SELECT id FROM alvo) RETURNING usuario_id)
       SELECT count(*)::int AS notas, count(DISTINCT usuario_id)::int AS usuarios FROM apagadas`);
    await cliente.query('UPDATE usuario SET dados_apagados_em=now() WHERE apagar_diariamente');
    await cliente.query('COMMIT');
    console.log(`[limpeza diária ${dia} 23h59] ${rows[0].notas} nota(s) de ${rows[0].usuarios} usuário(s) apagadas.`);
    return { dia, ...rows[0] };
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    cliente.release();
  }
}

let timer;
/** Confere a cada minuto (cobre reinícios e o horário exato das 23h59). */
function iniciarAgendador() {
  const conferir = () => verificarLimpezaDiaria().catch((e) => console.error('[limpeza diária]', e.message));
  conferir();
  timer = setInterval(conferir, 60e3);
  timer.unref();
}

module.exports = { ultimoHorario, apagarDadosDoUsuario, verificarLimpezaDiaria, iniciarAgendador };
