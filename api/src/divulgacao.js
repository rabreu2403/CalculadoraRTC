'use strict';

// Página pública de divulgação (/inicio): aberta, sem login, com metatags para prévia de link
// (WhatsApp, LinkedIn etc.). Robôs de prévia não rodam JavaScript, então o endereço absoluto da
// página e da imagem é preenchido aqui no servidor.

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const env = process.env;
const ARQUIVO_MODELO = path.join(__dirname, '..', 'public', 'inicio.html');
// Relê o inicio.html quando o arquivo muda (ex.: depois do npm run atualizar), sem precisar reiniciar.
let modeloCache = { mtimeMs: -1, texto: '' };
function modelo() {
  const { mtimeMs } = fs.statSync(ARQUIVO_MODELO);
  if (mtimeMs !== modeloCache.mtimeMs) modeloCache = { mtimeMs, texto: fs.readFileSync(ARQUIVO_MODELO, 'utf8') };
  return modeloCache.texto;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Endereço público do site: Secret URL_PUBLICA ou, sem ele, o endereço pelo qual a pessoa chegou. */
function urlBase(req) {
  const fixa = (env.URL_PUBLICA || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\/[^/\s]+$/i.test(fixa)) return fixa;
  const host = String(req.get('host') || '').replace(/[^a-z0-9.:-]/gi, '');
  return `${req.protocol}://${host || 'localhost'}`;
}

/** Contato dos especialistas: WhatsApp (só números, com DDI), email ou o site da Blend IT. */
function linkEspecialista() {
  const wpp = String(env.CONTATO_WHATSAPP || '').replace(/\D/g, '');
  if (wpp.length >= 10) {
    const texto = 'Olá! Vim pelo Simulador de Nota Fiscal (CBS/IBS) e quero tirar uma dúvida sobre o motor de cálculo do SAP.';
    return `https://wa.me/${wpp}?text=${encodeURIComponent(texto)}`;
  }
  const email = String(env.CONTATO_EMAIL || '').trim();
  if (/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) {
    return `mailto:${email}?subject=${encodeURIComponent('Dúvida sobre o motor de cálculo SAP (CBS/IBS)')}`;
  }
  return 'https://blendit.com';
}

function render(req) {
  const valores = { URL_BASE: urlBase(req), LINK_ESPECIALISTA: linkEspecialista() };
  return modelo().replace(/\{\{(URL_BASE|LINK_ESPECIALISTA)\}\}/g, (_, k) => esc(valores[k]));
}

const rotas = express.Router();

rotas.get(['/inicio', '/inicio.html'], (req, res) => {
  res.set('Cache-Control', 'no-cache').type('html').send(render(req));
});

rotas.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(`User-agent: *\nAllow: /inicio\nAllow: /entrar.html\nDisallow: /api/\nSitemap: ${urlBase(req)}/sitemap.xml\n`);
});

rotas.get('/sitemap.xml', (req, res) => {
  res.type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`
    + `<url><loc>${esc(urlBase(req))}/inicio</loc><changefreq>weekly</changefreq></url></urlset>\n`,
  );
});

module.exports = { rotas, urlBase, linkEspecialista };
