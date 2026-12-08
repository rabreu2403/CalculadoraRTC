'use strict';

// Padrões tributários da aba Configuração do administrador: regra da base do IBS/CBS (excluir ICMS, ISS e
// outras exclusões), ISS padrão dos serviços e ICMS padrão de cada UF. Ficam na tabela configuracao_tributaria
// e em memória (tributos-transicao.js), para o cálculo de cada nota usar sem consultar o banco.
// "Voltar ao padrão" grava os valores de fábrica; nada é apagado.

const express = require('express');
const { pool } = require('./repositorio');
const transicao = require('./tributos-transicao');

const CHAVE = 'padroes';
const RELER_MS = 60 * 1000; // outra instância pode ter mudado os padrões
let lidoEm = 0;
let atualizadoEm = null;

async function carregar() {
  const { rows } = await pool.query('SELECT valor, atualizado_em FROM configuracao_tributaria WHERE chave = $1', [CHAVE]);
  try { transicao.definirPadroes(rows[0]?.valor || null); } catch { transicao.definirPadroes(null); }
  atualizadoEm = rows[0]?.atualizado_em || null;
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
    reducaoTransicao: { 2026: 1, 2027: 1, 2028: 1, 2029: 0.9, 2030: 0.8, 2031: 0.7, 2032: 0.6, 2033: 0 },
  };
}

const rota = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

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

module.exports = { carregar, atualizar, rotas, rotasAdmin };
