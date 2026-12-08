'use strict';

// Logo do site de cada versão (Blend IT ou taxbraERP), configurável pelo administrador: o endereço /marca/logo
// entrega o logo da versão de quem chamou (domínio ou atalho /blendit, /taxbraerp). Sem logo cadastrado,
// vale o arquivo padrão do repositório. "Voltar ao padrão" só limpa o cadastro; nada mais é apagado.

const path = require('node:path');
const express = require('express');
const { pool } = require('./repositorio');
const { MARCAS, idMarca, pagina, definirLogoEscuro, definirTema, temaDe, definirTamanhoLogo, tamanhoLogoDe, TAMANHO_MIN, TAMANHO_MAX } = require('./marca');
const { lerLogo, lerUrl, enviarLogo, rota, ErroParceiro } = require('./parceiros');

// Endereço principal de cada versão (quem chama a calculadora), mostrado na aba Configuração.
const ENDERECO = { blend: 'calculadorartc.blendit.com', taxbraerp: 'taxbraerp.com.br' };

const PADRAO = {
  blend: path.join(__dirname, '..', 'public', 'logo-blendit.png'),
  taxbraerp: path.join(__dirname, '..', 'public', 'marcas', 'taxbraerp-logo.png'),
};

async function logoCadastrado(id, escuro) {
  if (escuro) {
    const { rows } = await pool.query(
      'SELECT logo_escuro AS logo, logo_escuro_tipo AS logo_tipo, atualizado_em FROM marca_logo WHERE marca = $1 AND logo_escuro IS NOT NULL', [id]);
    if (rows[0]) return rows[0];
  }
  const { rows } = await pool.query('SELECT logo, logo_tipo, atualizado_em FROM marca_logo WHERE marca = $1 AND logo IS NOT NULL', [id]);
  return rows[0] || null;
}

/** Logo da versão; escuro = o da versão escura, ou o normal quando só há um. */
async function entregar(res, id, escuro = false) {
  let linha = null;
  try { linha = await logoCadastrado(id, escuro); } catch { /* banco fora do ar: vale o padrão */ }
  if (!linha) {
    res.set('Cache-Control', 'no-cache');
    return res.sendFile(PADRAO[id]);
  }
  return enviarLogo(res, linha, 'no-cache'); // troca de logo aparece na hora
}

// Tema de cada versão: lido do banco ao iniciar e a cada minuto (e na hora em que o admin salva).
const TEMAS_VALIDOS = ['auto', 'claro', 'escuro'];
async function carregarTemas() {
  try {
    const { rows } = await pool.query('SELECT marca, tema, logo_tamanho, logo_escuro IS NOT NULL AS tem_escuro FROM marca_logo');
    for (const id of Object.keys(MARCAS)) {
      const r = rows.find((x) => x.marca === id);
      definirTema(id, r?.tema);
      definirTamanhoLogo(id, r?.logo_tamanho);
      definirLogoEscuro(id, r?.tem_escuro);
    }
  } catch { /* banco fora do ar: mantém o que já estava */ }
}
function iniciarTemas() {
  carregarTemas();
  setInterval(carregarTemas, 60 * 1000).unref();
}

// ---------------------------------------------------------------- Público

const rotasPublicas = express.Router();
rotasPublicas.get('/marca/logo', (req, res, next) => entregar(res, idMarca()).catch(next));
rotasPublicas.get('/marca/logo/escuro', (req, res, next) => entregar(res, idMarca(), true).catch(next));
rotasPublicas.get('/marca/logo/:id(blend|taxbraerp)', (req, res, next) => entregar(res, req.params.id).catch(next));
rotasPublicas.get('/marca/logo/:id(blend|taxbraerp)/escuro', (req, res, next) => entregar(res, req.params.id, true).catch(next));

// Termo de uso de uma versão, para o administrador conferir sem trocar a versão do navegador.
rotasPublicas.get('/marca/termo/:id(blend|taxbraerp)', (req, res) => {
  res.set('Cache-Control', 'no-cache').type('html').send(pagina('termo-de-uso.html', req.params.id));
});

// Clique no logo: vai para a "URL principal" cadastrada da versão; sem cadastro, o site padrão da marca.
rotasPublicas.get('/marca/site', async (req, res) => {
  const id = idMarca();
  let url = null;
  try {
    const { rows } = await pool.query('SELECT url FROM marca_logo WHERE marca = $1', [id]);
    url = rows[0]?.url || null;
  } catch { /* banco fora do ar: vale o padrão */ }
  res.set('Cache-Control', 'no-cache');
  res.redirect(302, url || MARCAS[id].site);
});

// ---------------------------------------------------------------- Administrador

const rotasAdmin = express.Router();
rotasAdmin.use((req, res, next) => (req.usuario?.admin ? next() : res.status(403).json({ erro: 'Somente o administrador.' })));

rotasAdmin.get('/', rota(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { TERMO_VERSOES, termoDaVersao } = require('./auth');
  const { rows } = await pool.query('SELECT marca, logo IS NOT NULL AS tem_logo, logo_escuro IS NOT NULL AS tem_escuro, url, atualizado_em FROM marca_logo');
  const aceites = (await pool.query(
    'SELECT termo_versao, count(*)::int AS n FROM usuario WHERE termo_aceito_em IS NOT NULL GROUP BY termo_versao')).rows;
  res.json(Object.values(MARCAS).map((m) => {
    const r = rows.find((x) => x.marca === m.id);
    const termo = m.id === 'taxbraerp' ? 'taxbraerp' : 'blendit';
    return { id: m.id, nome: m.nome, endereco: ENDERECO[m.id], tema: temaDe(m.id), tamanhoLogo: tamanhoLogoDe(m.id), personalizado: Boolean(r?.tem_logo), url: r?.url || null, urlPadrao: m.site,
      termo: { nome: termo, versao: TERMO_VERSOES[m.id], url: `/marca/termo/${m.id}`,
        aceites: aceites.filter((a) => termoDaVersao(a.termo_versao) === termo).reduce((t, a) => t + a.n, 0) },
      atualizadoEm: r?.atualizado_em || null, logoUrl: `/marca/logo/${m.id}?v=${r ? new Date(r.atualizado_em).getTime() : 0}`,
      logoEscuro: Boolean(r?.tem_escuro), logoEscuroUrl: `/marca/logo/${m.id}/escuro?v=${r ? new Date(r.atualizado_em).getTime() : 0}` };
  }));
}));

// { logo: { tipo, base64 } } troca o logo; { logo: null } volta ao logo padrão. { logoEscuro } faz o mesmo com o
// logo da versão escura ({ logoEscuro: null } tira: volta a valer o logo normal nas duas versões). { url } muda a URL principal
// (vazio = site padrão). Cada campo só muda se vier no corpo.
rotasAdmin.put('/:id(blend|taxbraerp)', rota(async (req, res) => {
  const corpo = req.body || {};
  const temLogo = 'logo' in corpo;
  const temUrl = 'url' in corpo;
  const temTema = 'tema' in corpo;
  const temTamanho = 'tamanhoLogo' in corpo;
  const temEscuro = 'logoEscuro' in corpo;
  if (!temLogo && !temUrl && !temTema && !temTamanho && !temEscuro) throw new ErroParceiro('Nada para salvar.');
  const tamanho = temTamanho ? Number(corpo.tamanhoLogo) : null;
  if (temTamanho && !(Number.isInteger(tamanho) && tamanho >= TAMANHO_MIN && tamanho <= TAMANHO_MAX)) {
    throw new ErroParceiro(`Tamanho do logo: informe um número inteiro de ${TAMANHO_MIN} a ${TAMANHO_MAX} (%).`);
  }
  if (temTema && !TEMAS_VALIDOS.includes(corpo.tema)) throw new ErroParceiro('Tema inválido: escolha automático, claro ou escuro.');
  const logo = temLogo && corpo.logo ? lerLogo(corpo.logo) : null;
  const logoEscuro = temEscuro && corpo.logoEscuro ? lerLogo(corpo.logoEscuro) : null;
  const url = temUrl ? lerUrl(corpo.url) : null;
  await pool.query('INSERT INTO marca_logo (marca) VALUES ($1) ON CONFLICT (marca) DO NOTHING', [req.params.id]);
  if (temLogo) {
    await pool.query('UPDATE marca_logo SET logo = $2, logo_tipo = $3, atualizado_em = now() WHERE marca = $1',
      [req.params.id, logo?.dados || null, logo?.tipo || null]);
  }
  if (temEscuro) {
    await pool.query('UPDATE marca_logo SET logo_escuro = $2, logo_escuro_tipo = $3, atualizado_em = now() WHERE marca = $1',
      [req.params.id, logoEscuro?.dados || null, logoEscuro?.tipo || null]);
    definirLogoEscuro(req.params.id, logoEscuro);
  }
  if (temUrl) await pool.query('UPDATE marca_logo SET url = $2, atualizado_em = now() WHERE marca = $1', [req.params.id, url]);
  if (temTema) {
    await pool.query('UPDATE marca_logo SET tema = $2, atualizado_em = now() WHERE marca = $1', [req.params.id, corpo.tema]);
    definirTema(req.params.id, corpo.tema);
  }
  if (temTamanho) {
    await pool.query('UPDATE marca_logo SET logo_tamanho = $2, atualizado_em = now() WHERE marca = $1', [req.params.id, tamanho]);
    definirTamanhoLogo(req.params.id, tamanho);
  }
  res.json({ ok: true });
}));

module.exports = { rotasPublicas, rotasAdmin, PADRAO, ENDERECO, carregarTemas, iniciarTemas };
