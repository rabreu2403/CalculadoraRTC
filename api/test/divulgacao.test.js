'use strict';

// Páginas públicas de divulgação: /inicio e /calculadora-rtc (apresentação + perguntas frequentes).
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { rotas } = require('../src/divulgacao');

async function servidor() {
  const app = express();
  app.use(rotas);
  const srv = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  return { base: `http://127.0.0.1:${srv.address().port}`, fechar: () => srv.close() };
}

test('/calculadora-rtc entrega o texto pronto, sem depender de JavaScript', async () => {
  const { base, fechar } = await servidor();
  try {
    const r = await fetch(`${base}/calculadora-rtc`);
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.ok(!html.includes('{{'), 'sobrou marcador {{...}} sem preencher');
    assert.match(html, new RegExp(`<link rel="canonical" href="${base}/calculadora-rtc">`));
    assert.match(html, /<h1>[^<]*Calculadora RTC/);
    assert.match(html, /Bases de cálculo/);
    assert.match(html, /IRPJ e CSLL retidos/);
    // Perguntas frequentes: o JSON-LD é válido e cada pergunta aparece também no texto da página.
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    const faq = ld['@graph'].find((g) => g['@type'] === 'FAQPage');
    assert.ok(faq.mainEntity.length >= 10);
    for (const q of faq.mainEntity) assert.ok(html.includes(`<summary>${q.name}</summary>`), `pergunta fora da página: ${q.name}`);
    assert.equal((await fetch(`${base}/calculadora-rtc.html`)).status, 200);
  } finally { fechar(); }
});

test('robots.txt e sitemap.xml incluem /calculadora-rtc', async () => {
  const { base, fechar } = await servidor();
  try {
    assert.match(await (await fetch(`${base}/robots.txt`)).text(), /Allow: \/calculadora-rtc/);
    const mapa = await (await fetch(`${base}/sitemap.xml`)).text();
    assert.ok(mapa.includes(`<loc>${base}/inicio</loc>`));
    assert.ok(mapa.includes(`<loc>${base}/calculadora-rtc</loc>`));
  } finally { fechar(); }
});

test('/inicio continua igual e aponta para a página da Reforma', async () => {
  const { base, fechar } = await servidor();
  try {
    const html = await (await fetch(`${base}/inicio`)).text();
    assert.ok(!html.includes('{{'));
    assert.match(html, /href="\/calculadora-rtc"/);
  } finally { fechar(); }
});
