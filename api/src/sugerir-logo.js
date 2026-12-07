'use strict';

// "Sugerir logo" do cadastro de parceiros: abre o site informado e devolve até 4 imagens candidatas
// (imagem com "logo" no nome, ícone do site, og:image, favicon). Só o administrador usa.
// Cuidados: só http(s), nada de endereço interno (localhost, rede privada), tempo e tamanho limitados.

const dns = require('node:dns').promises;
const net = require('node:net');
const { lerUrl, lerLogo, ErroParceiro, MAX_LOGO } = require('./parceiros');

const TEMPO_MS = 8000;
const MAX_HTML = 1024 * 1024;
const MAX_SUGESTOES = 4;
const NAVEGADOR = 'Mozilla/5.0 (compatible; CalculadoraRTC/1.0; +sugerir-logo)';

function ipInterno(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return ipInterno(v.slice(7));
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8')
    || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
}

async function conferirEndereco(url) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('protocolo');
  if (u.username || u.password) throw new Error('credenciais');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((r) => r.address);
  if (!ips.length || ips.some(ipInterno)) throw new Error('endereço interno');
}

/** GET com limite de tempo e tamanho; segue até 3 redirecionamentos, conferindo cada destino. */
async function baixar(url, limite) {
  let atual = url;
  for (let i = 0; i < 4; i++) {
    await conferirEndereco(atual);
    const r = await fetch(atual, {
      redirect: 'manual', signal: AbortSignal.timeout(TEMPO_MS),
      headers: { 'User-Agent': NAVEGADOR, Accept: 'text/html,image/*;q=0.9,*/*;q=0.5' },
    });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      atual = new URL(r.headers.get('location'), atual).href;
      continue;
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const partes = [];
    let total = 0;
    for await (const parte of r.body) {
      total += parte.length;
      if (total > limite) throw new Error('grande demais');
      partes.push(parte);
    }
    return { url: atual, tipo: (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), dados: Buffer.concat(partes) };
  }
  throw new Error('redirecionamentos demais');
}

const atributos = (tag) => {
  const a = {};
  for (const m of tag.matchAll(/([a-z:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi)) a[m[1].toLowerCase()] = m[3] ?? m[4] ?? m[5];
  return a;
};
const tamanho = (sizes) => Math.max(0, ...String(sizes || '').split(/\s+/).map((s) => Number(s.split('x')[0]) || 0));

/** Endereços candidatos, do mais provável de ser o logo para o menos. */
function candidatos(html, base) {
  const lista = [];
  const add = (href, peso) => {
    if (!href || /^data:/i.test(href)) return;
    try { lista.push({ url: new URL(href.trim(), base).href, peso }); } catch { /* endereço inválido */ }
  };
  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    const a = atributos(tag);
    const texto = `${a.src || ''} ${a.alt || ''} ${a.class || ''} ${a.id || ''}`;
    if (/logo|marca|brand/i.test(texto)) add(a.src || a['data-src'], /\.svg(\?|$)/i.test(a.src || '') ? 100 : 90);
  }
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = atributos(tag);
    const rel = String(a.rel || '').toLowerCase();
    if (rel.includes('apple-touch-icon')) add(a.href, 70 + Math.min(tamanho(a.sizes), 512) / 100);
    else if (/\bicon\b/.test(rel)) add(a.href, (/svg/i.test(a.type || a.href || '') ? 65 : 50) + Math.min(tamanho(a.sizes), 512) / 100);
  }
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = atributos(tag);
    if (/^(og:image|og:logo|twitter:image)$/i.test(a.property || a.name || '')) add(a.content, 40);
  }
  add('/apple-touch-icon.png', 30);
  add('/favicon.png', 20);
  add('/favicon.ico', 10);
  const vistos = new Set();
  return lista.sort((x, y) => y.peso - x.peso).filter((c) => !vistos.has(c.url) && vistos.add(c.url));
}

/** Tipo pela assinatura do arquivo (o servidor às vezes informa errado). */
function tipoReal(dados) {
  for (const tipo of ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']) {
    try { return lerLogo({ tipo, base64: dados.toString('base64') }).tipo; } catch { /* tenta o próximo */ }
  }
  return null;
}

async function sugerirLogos(endereco) {
  const url = lerUrl(endereco);
  if (!url) throw new ErroParceiro('Informe o site da empresa para sugerir o logo.');
  let pagina;
  try {
    pagina = await baixar(url, MAX_HTML);
  } catch {
    throw new ErroParceiro('Não foi possível abrir esse site. Confira o endereço ou envie o logo pelo arquivo.');
  }
  const html = /html|xml|text/.test(pagina.tipo) ? pagina.dados.toString('utf8') : '';
  const sugestoes = [];
  for (const c of candidatos(html, pagina.url)) {
    if (sugestoes.length >= MAX_SUGESTOES) break;
    try {
      const img = await baixar(c.url, MAX_LOGO);
      const tipo = tipoReal(img.dados);
      if (!tipo) continue;
      const base64 = img.dados.toString('base64');
      if (sugestoes.some((s) => s.base64 === base64)) continue;
      sugestoes.push({ tipo, base64, origem: c.url });
    } catch { /* candidato indisponível: segue */ }
  }
  if (!sugestoes.length) throw new ErroParceiro('Não achei um logo nesse site. Envie o arquivo do logo.');
  return { site: url, sugestoes };
}

module.exports = { sugerirLogos, candidatos, ipInterno };
