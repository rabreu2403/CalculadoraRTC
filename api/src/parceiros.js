'use strict';

// Empresas parceiras: o administrador cadastra nome, logo e ativo/inativo (aba "Parceiros", nas duas
// versões do site). As ativas aparecem no carrossel da página inicial da versão taxbraERP.
// Não há exclusão: parceiro que sai do ar fica inativo (atualizações e telas nunca apagam dados).

const express = require('express');
const { pool } = require('./repositorio');

const MAX_LOGO = 1024 * 1024; // 1 MB
const MAX_NOME = 120;
const MAX_URL = 300;
// Tipos aceitos e a assinatura dos primeiros bytes de cada um (o SVG é texto e é conferido à parte).
const TIPOS = {
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  'image/gif': (b) => /^GIF8[79]a/.test(b.subarray(0, 6).toString('latin1')),
  'image/svg+xml': (b) => /<svg[\s>]/i.test(b.subarray(0, 4096).toString('utf8')),
};

class ErroParceiro extends Error {
  constructor(mensagem, status = 400) { super(mensagem); this.status = status; }
}

const rota = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => {
  if (e instanceof ErroParceiro) return res.status(e.status).json({ erro: e.message });
  return next(e);
});

/** Arquivo de logo vindo da tela ({ tipo, base64 }): confere tipo, tamanho e os primeiros bytes. */
function lerLogo(logo) {
  const tipo = String(logo?.tipo || '').toLowerCase();
  if (!TIPOS[tipo]) throw new ErroParceiro('O logo precisa ser PNG, JPG, WEBP, GIF ou SVG.');
  const dados = Buffer.from(String(logo.base64 || '').replace(/^data:[^,]*,/, ''), 'base64');
  if (!dados.length) throw new ErroParceiro('O arquivo do logo está vazio.');
  if (dados.length > MAX_LOGO) throw new ErroParceiro('O logo pode ter até 1 MB.');
  if (!TIPOS[tipo](dados)) throw new ErroParceiro('O arquivo não parece ser uma imagem desse tipo.');
  return { tipo, dados };
}

/** Site do parceiro (opcional): "blendit.com" vira "https://blendit.com"; vazio apaga. Só http(s). */
function lerUrl(valor) {
  let texto = String(valor ?? '').trim();
  if (!texto) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(texto)) texto = `https://${texto.replace(/^\/+/, '')}`;
  let url;
  try { url = new URL(texto); } catch { url = null; }
  if (!url || !/^https?:$/.test(url.protocol) || !url.hostname.includes('.') || texto.length > MAX_URL) {
    throw new ErroParceiro('Informe um endereço de site válido (ex.: https://www.empresa.com.br) ou deixe em branco.');
  }
  return url.href;
}

/** Valida { nome, ativo, url, logo: { tipo, base64 } }. Em edição (parcial = true), cada campo é opcional. */
function validar(corpo, parcial = false) {
  const saida = {};
  if (!parcial || corpo?.nome !== undefined) {
    const nome = String(corpo?.nome ?? '').replace(/\s+/g, ' ').trim();
    if (nome.length < 2) throw new ErroParceiro('Informe o nome da empresa parceira.');
    if (nome.length > MAX_NOME) throw new ErroParceiro(`O nome pode ter até ${MAX_NOME} caracteres.`);
    saida.nome = nome;
  }
  if (corpo?.url !== undefined) saida.url = lerUrl(corpo.url);
  else if (!parcial) saida.url = null;
  if (corpo?.ativo !== undefined) saida.ativo = Boolean(corpo.ativo);
  else if (!parcial) saida.ativo = true;
  if (corpo?.logo) {
    saida.logo = lerLogo(corpo.logo);
  } else if (!parcial) {
    throw new ErroParceiro('Escolha o arquivo do logo.');
  }
  return saida;
}

const versao = (p) => new Date(p.atualizado_em).getTime();
const paraTela = (p) => ({
  id: Number(p.id),
  nome: p.nome,
  ativo: p.ativo,
  url: p.url || null,
  temLogo: Boolean(p.tem_logo),
  logoUrl: p.tem_logo ? `/api/parceiros/${p.id}/logo?v=${versao(p)}` : null,
  criadoEm: p.criado_em,
  atualizadoEm: p.atualizado_em,
});
const COLUNAS = 'id, nome, url, ativo, logo IS NOT NULL AS tem_logo, criado_em, atualizado_em';

/** Entrega o logo. SVG vai com uma política que impede script, para não virar porta de ataque. */
function enviarLogo(res, linha, cache = 'public, max-age=86400') {
  res.set({
    'Content-Type': linha.logo_tipo,
    'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
  });
  res.send(linha.logo);
}

// ---------------------------------------------------------------- Público (carrossel da página inicial)

const rotasPublicas = express.Router();

rotasPublicas.get('/parceiros', rota(async (req, res) => {
  const { rows } = await pool.query(`SELECT ${COLUNAS} FROM parceiro WHERE ativo AND logo IS NOT NULL ORDER BY lower(nome), id`);
  res.set('Cache-Control', 'no-cache');
  res.json(rows.map((p) => ({ id: Number(p.id), nome: p.nome, url: p.url || null, logoUrl: paraTela(p).logoUrl })));
}));

// Logo de parceiro ativo: aberto a todos. Os inativos só o administrador vê (rota abaixo).
rotasPublicas.get('/parceiros/:id/logo', rota(async (req, res) => {
  if (!/^\d{1,15}$/.test(req.params.id)) return res.status(404).json({ erro: 'Logo não encontrado.' });
  const { rows } = await pool.query('SELECT logo, logo_tipo FROM parceiro WHERE id = $1 AND ativo AND logo IS NOT NULL', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ erro: 'Logo não encontrado.' });
  return enviarLogo(res, rows[0]);
}));

// ---------------------------------------------------------------- Administrador

const rotasAdmin = express.Router();
rotasAdmin.use((req, res, next) => (req.usuario?.admin ? next() : res.status(403).json({ erro: 'Somente o administrador.' })));

rotasAdmin.get('/', rota(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { rows } = await pool.query(`SELECT ${COLUNAS} FROM parceiro ORDER BY ativo DESC, lower(nome), id`);
  res.json(rows.map((p) => ({ ...paraTela(p), logoUrl: p.tem_logo ? `/api/admin/parceiros/${p.id}/logo?v=${versao(p)}` : null })));
}));

rotasAdmin.get('/:id(\\d+)/logo', rota(async (req, res) => {
  const { rows } = await pool.query('SELECT logo, logo_tipo FROM parceiro WHERE id = $1 AND logo IS NOT NULL', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ erro: 'Logo não encontrado.' });
  return enviarLogo(res, rows[0]);
}));

// "Sugerir logo": até 4 imagens achadas no site informado; o administrador escolhe uma (ou envia o arquivo).
rotasAdmin.post('/sugerir-logo', rota(async (req, res) => {
  res.json(await require('./sugerir-logo').sugerirLogos(req.body?.url));
}));

rotasAdmin.post('/', rota(async (req, res) => {
  const p = validar(req.body);
  const { rows } = await pool.query(
    `INSERT INTO parceiro (nome, ativo, logo, logo_tipo, url) VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUNAS}`,
    [p.nome, p.ativo, p.logo.dados, p.logo.tipo, p.url]);
  res.status(201).json(paraTela(rows[0]));
}));

rotasAdmin.put('/:id(\\d+)', rota(async (req, res) => {
  const p = validar(req.body, true);
  const sets = [];
  const valores = [req.params.id];
  const definir = (coluna, valor) => { valores.push(valor); sets.push(`${coluna} = $${valores.length}`); };
  if (p.nome !== undefined) definir('nome', p.nome);
  if (p.ativo !== undefined) definir('ativo', p.ativo);
  if (p.url !== undefined) definir('url', p.url);
  if (p.logo) { definir('logo', p.logo.dados); definir('logo_tipo', p.logo.tipo); }
  if (!sets.length) throw new ErroParceiro('Nada para alterar.');
  const { rows } = await pool.query(
    `UPDATE parceiro SET ${sets.join(', ')}, atualizado_em = now() WHERE id = $1 RETURNING ${COLUNAS}`, valores);
  if (!rows[0]) throw new ErroParceiro('Parceiro não encontrado.', 404);
  res.json(paraTela(rows[0]));
}));

module.exports = { rotasPublicas, rotasAdmin, validar, lerUrl, lerLogo, enviarLogo, rota, ErroParceiro, MAX_LOGO };
