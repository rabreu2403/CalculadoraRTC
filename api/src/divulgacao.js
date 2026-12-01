'use strict';

// Páginas públicas de divulgação, abertas e sem login:
//  - /inicio: chamada para o simulador, com metatags para prévia de link (WhatsApp, LinkedIn etc.);
//  - /calculadora-rtc: apresentação da Reforma Tributária (CBS, IBS, IS, bases de cálculo) e perguntas
//    frequentes, em texto puro para buscadores e IAs (ChatGPT, Perplexity, resumos do Google).
// Robôs não rodam JavaScript, então o endereço absoluto da página e da imagem é preenchido aqui no servidor.

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const env = process.env;
const PUBLICO = path.join(__dirname, '..', 'public');
// Relê o HTML quando o arquivo muda (ex.: depois do npm run atualizar), sem precisar reiniciar.
const modelosCache = new Map();
function modelo(arquivo) {
  const caminho = path.join(PUBLICO, arquivo);
  const { mtimeMs } = fs.statSync(caminho);
  const atual = modelosCache.get(caminho);
  if (atual && atual.mtimeMs === mtimeMs) return atual.texto;
  const texto = fs.readFileSync(caminho, 'utf8');
  modelosCache.set(caminho, { mtimeMs, texto });
  return texto;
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

function render(req, arquivo = 'inicio.html') {
  const valores = { URL_BASE: urlBase(req), LINK_ESPECIALISTA: linkEspecialista() };
  return modelo(arquivo).replace(/\{\{(URL_BASE|LINK_ESPECIALISTA)\}\}/g, (_, k) => esc(valores[k]));
}

const rotas = express.Router();

rotas.get(['/inicio', '/inicio.html'], (req, res) => {
  res.set('Cache-Control', 'no-cache').type('html').send(render(req));
});

rotas.get(['/calculadora-rtc', '/calculadora-rtc.html'], (req, res) => {
  res.set('Cache-Control', 'no-cache').type('html').send(render(req, 'calculadora-rtc.html'));
});

rotas.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(`User-agent: *\nAllow: /inicio\nAllow: /calculadora-rtc\nAllow: /entrar.html\nDisallow: /api/\nSitemap: ${urlBase(req)}/sitemap.xml\n`);
});

rotas.get('/sitemap.xml', (req, res) => {
  res.type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`
    + `<url><loc>${esc(urlBase(req))}/inicio</loc><changefreq>weekly</changefreq></url>`
    + `<url><loc>${esc(urlBase(req))}/calculadora-rtc</loc><changefreq>weekly</changefreq></url></urlset>\n`,
  );
});

module.exports = { rotas, urlBase, linkEspecialista };
