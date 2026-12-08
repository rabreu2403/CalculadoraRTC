'use strict';

// Padrões tributários da aba Configuração do administrador: regra da base do IBS/CBS (excluir ICMS, ISS e
// outras exclusões), ISS padrão dos serviços e ICMS padrão de cada UF. Ficam na tabela configuracao_tributaria
// e em memória (tributos-transicao.js), para o cálculo de cada nota usar sem consultar o banco.
// "Voltar ao padrão" grava os valores de fábrica; nada é apagado.
// Também guarda as alíquotas de referência de CBS/IBS por decisão (tabela aliquota_referencia): sem exclusão,
// só editar ou inativar. A nota de 2027 em diante usa a decisão que vale na data quando a alíquota vem vazia.

const crypto = require('node:crypto');
const express = require('express');
const { pool } = require('./repositorio');
const transicao = require('./tributos-transicao');

const CHAVE = 'padroes';
const RELER_MS = 60 * 1000; // outra instância pode ter mudado os padrões
let lidoEm = 0;
let atualizadoEm = null;

const n = (v) => (v === null || v === undefined ? null : Number(v));
const dia = (v) => (v ? new Date(v).toISOString().slice(0, 10) : null);
function referenciaApi(r) {
  return {
    id: r.id, decisao: r.decisao, dataDecisao: dia(r.data_decisao), vigenciaInicio: dia(r.vigencia_inicio),
    vigenciaFim: dia(r.vigencia_fim), testeInicio: dia(r.teste_inicio), testeFim: dia(r.teste_fim), cbsReferencia: n(r.cbs_referencia), cbs: n(r.cbs), ibsUf: n(r.ibs_uf), ibsMun: n(r.ibs_mun),
    observacao: r.observacao, ativo: r.ativo, atualizadoEm: r.atualizado_em,
  };
}
async function listarReferencias() {
  const { rows } = await pool.query('SELECT * FROM aliquota_referencia ORDER BY vigencia_inicio DESC, data_decisao DESC NULLS LAST');
  return rows.map(referenciaApi);
}

async function carregar() {
  const { rows } = await pool.query('SELECT valor, atualizado_em FROM configuracao_tributaria WHERE chave = $1', [CHAVE]);
  try { transicao.definirPadroes(rows[0]?.valor || null); } catch { transicao.definirPadroes(null); }
  atualizadoEm = rows[0]?.atualizado_em || null;
  transicao.definirReferencias(await listarReferencias());
  lidoEm = Date.now();
}

/** Middleware: relê os padrões do banco no máximo a cada minuto (sem banco, continua com os que tem). */
function atualizar(req, res, next) {
  if (Date.now() - lidoEm < RELER_MS) return next();
  lidoEm = Date.now();
  return carregar().then(() => next(), () => next());
}

function resposta() {
  const p = transicao.padroes();
  return {
    ...p,
    fabrica: transicao.PADROES_FABRICA,
    atualizadoEm,
    referencias: transicao.referenciasAtivas(),
    reducaoTransicao: { 2026: 1, 2027: 1, 2028: 1, 2029: 0.9, 2030: 0.8, 2031: 0.7, 2032: 0.6, 2033: 0 },
  };
}

const rota = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Alíquota de referência que vale na data (para a tela da nota). */
function referenciaDaData(data) {
  const r = transicao.referenciaPara(data);
  return r ? {
    decisao: r.decisao, dataDecisao: r.dataDecisao, cbsReferencia: r.cbsReferencia, cbs: r.cbs, ibsUf: r.ibsUf, ibsMun: r.ibsMun,
    emTeste: !!r.emTeste, vigenciaInicio: r.vigenciaInicio,
  } : null;
}

// Qualquer usuário logado lê os padrões (a tela da nota começa com eles).
const rotas = express.Router();
rotas.get('/', atualizar, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(resposta());
});

const rotasAdmin = express.Router();
rotasAdmin.use((req, res, next) => (req.usuario?.admin ? next() : res.status(403).json({ erro: 'Somente o administrador.' })));
rotasAdmin.put('/', rota(async (req, res) => {
  let padroes;
  try {
    padroes = req.body?.fabrica === true ? { ...transicao.PADROES_FABRICA } : transicao.normalizarPadroes(req.body);
  } catch (e) {
    return res.status(400).json({ erro: e.message });
  }
  await pool.query(
    `INSERT INTO configuracao_tributaria (chave, valor, atualizado_em, atualizado_por) VALUES ($1, $2, now(), $3)
     ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, atualizado_em = now(), atualizado_por = EXCLUDED.atualizado_por`,
    [CHAVE, padroes, req.usuario.id || null]);
  await carregar();
  return res.json(resposta());
}));

// ---- Alíquotas de referência (cadastro por decisão; sem exclusão: inativar tira do cálculo)
rotasAdmin.get('/referencias', rota(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(await listarReferencias());
}));

async function gravarReferencia(id, corpo, novo) {
  const r = transicao.normalizarReferencia(corpo);
  const valores = [id, r.decisao, r.dataDecisao, r.vigenciaInicio, r.vigenciaFim, r.cbsReferencia, r.cbs, r.ibsUf, r.ibsMun,
    r.observacao, r.ativo, r.testeInicio, r.testeFim];
  const sql = novo
    ? `INSERT INTO aliquota_referencia (id, decisao, data_decisao, vigencia_inicio, vigencia_fim, cbs_referencia, cbs, ibs_uf, ibs_mun,
         observacao, ativo, teste_inicio, teste_fim) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`
    : `UPDATE aliquota_referencia SET decisao=$2, data_decisao=$3, vigencia_inicio=$4, vigencia_fim=$5, cbs_referencia=$6, cbs=$7,
         ibs_uf=$8, ibs_mun=$9, observacao=$10, ativo=$11, teste_inicio=$12, teste_fim=$13, atualizado_em=now() WHERE id=$1`;
  const resultado = await pool.query(sql, valores);
  await carregar();
  return resultado.rowCount;
}

const comErro400 = (fn) => rota(async (req, res) => {
  try { return await fn(req, res); } catch (e) {
    if (e.code || !e.message) throw e; // erro do banco: vai para o tratador geral
    return res.status(400).json({ erro: e.message });
  }
});

rotasAdmin.post('/referencias', comErro400(async (req, res) => {
  const id = crypto.randomUUID();
  await gravarReferencia(id, req.body, true);
  res.status(201).json(await listarReferencias());
}));

rotasAdmin.put('/referencias/:id', comErro400(async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(404).json({ erro: 'Decisão não encontrada.' });
  const n2 = await gravarReferencia(req.params.id, req.body, false);
  if (!n2) return res.status(404).json({ erro: 'Decisão não encontrada.' });
  return res.json(await listarReferencias());
}));

module.exports = { carregar, atualizar, rotas, rotasAdmin, referenciaDaData };
