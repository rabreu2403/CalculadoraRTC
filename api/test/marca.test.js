'use strict';

// Duas versões de exibição pelo Secret URL_OWNER: Blend IT (padrão, como sempre foi) e taxbraERP.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { idMarca, aplicarMarca, pagina, marca } = require('../src/marca');
const { validar } = require('../src/parceiros');

const PUBLICO = path.join(__dirname, '..', 'public');
const paginas = fs.readdirSync(PUBLICO).filter((f) => f.endsWith('.html') && !f.endsWith('-taxbraerp.html'));
// O filtro do painel de usuários cita os dois termos ("blendit" e "taxbraerp") nas duas versões, de propósito.
const semFiltroTermo = (html) => html.replace(/<option value="termo-(blendit|taxbraerp)">[^<]*<\/option>/g, '');

test('URL_OWNER: ausente, vazio, "Blend" ou desconhecido = Blend IT; "taxbraERP" = taxbraERP', () => {
  for (const v of [undefined, '', '  ', 'Blend', 'blend', 'BlendIT', 'outra']) assert.equal(idMarca(v), 'blend', String(v));
  for (const v of ['taxbraERP', 'TAXBRAERP', ' taxbraerp ', 'taxbra-erp', 'taxbraerp.com.br']) assert.equal(idMarca(v), 'taxbraerp', v);
  assert.equal(marca('taxbraERP').nome, 'taxbraERP');
  assert.equal(marca().nome, process.env.URL_OWNER && idMarca() === 'taxbraerp' ? 'taxbraERP' : 'Blend IT');
});

test('aplicarMarca mantém só os trechos da marca pedida', () => {
  const html = '<p>A<!--se:blend-->B<!--/se--><!--se:taxbraerp-->T<!--/se--><!--se:blend,taxbraerp-->X<!--/se--> {{MARCA}}</p>';
  assert.equal(aplicarMarca(html, 'blend'), '<p>ABX blend</p>');
  assert.equal(aplicarMarca(html, 'taxbraerp'), '<p>ATX taxbraerp</p>');
});

test('nenhuma página sobra com marcador de marca, nas duas versões', () => {
  for (const f of paginas) {
    for (const id of ['blend', 'taxbraerp']) {
      const html = pagina(f, id);
      assert.doesNotMatch(html, /<!--\/?se[:-]/, `${f} (${id}) sobrou marcador`);
      assert.ok(!html.includes('{{MARCA}}'), `${f} (${id}) sobrou {{MARCA}}`);
    }
  }
});

test('versão Blend IT não mostra nada da taxbraERP', () => {
  for (const f of paginas) assert.doesNotMatch(semFiltroTermo(pagina(f, 'blend')), /taxbra|oracle\.svg/i, f);
  const inicio = pagina('inicio.html', 'blend');
  assert.match(inicio, /Desenvolvido por/);
  assert.match(inicio, /A Blend IT é SAP Silver Partner/);
  assert.doesNotMatch(inicio, /id="parceiros-faixa"/);
});

test('versão taxbraERP: logo taxbraERP, sem Blend IT, especialistas em SAP e Oracle, carrossel de parceiros', () => {
  for (const f of paginas) {
    const html = semFiltroTermo(pagina(f, 'taxbraerp'));
    assert.doesNotMatch(html, /sap-silver-partner|Silver Partner/i, `${f}: parceria SAP no rodapé`);
    assert.doesNotMatch(html, /Blend IT|blendit|BLEND IT/i, `${f}: menciona a Blend IT`);
  }
  const inicio = pagina('inicio.html', 'taxbraerp');
  assert.match(inicio, /logo-taxbra"[^>]*><img src="\/marca\/logo"/);
  assert.match(inicio, /soluções simples para evitar grandes problemas com a RTC/);
  assert.match(inicio, /Especialistas em SAP e Oracle/);
  assert.match(inicio, /src="\/marcas\/oracle\.svg"/);
  assert.doesNotMatch(inicio, /Desenvolvido por/);
  assert.match(inicio, /Tire dúvidas com especialistas no motor de cálculo do SAP e Oracle/);
  assert.match(inicio, /Nossos parceiros trabalham com a tributação no ERP SAP e Oracle no dia a dia/);
  assert.match(inicio, /id="parceiros-faixa"/);
  assert.match(inicio, /confira os valores que o seu ERP SAP ou Oracle calcula\./);
  assert.match(pagina('entrar.html', 'taxbraerp'), /logo-taxbra"><img src="\/marca\/logo"/);
  for (const f of ['marcas/taxbraerp-logo.png', 'marcas/taxbraerp-icone.png', 'marcas/oracle.svg', 'og-imagem-taxbraerp.jpg']) {
    assert.ok(fs.existsSync(path.join(PUBLICO, f)), `falta ${f}`);
  }
});

test('parceiros: nome e logo obrigatórios no cadastro; tipo e conteúdo do logo conferidos', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
  const ok = validar({ nome: '  Empresa   X ', logo: { tipo: 'image/png', base64: png } });
  assert.equal(ok.nome, 'Empresa X');
  assert.equal(ok.ativo, true);
  assert.equal(ok.logo.tipo, 'image/png');
  assert.throws(() => validar({ nome: 'E', logo: { tipo: 'image/png', base64: png } }), /nome/);
  assert.throws(() => validar({ nome: 'Empresa' }), /logo/);
  assert.throws(() => validar({ nome: 'Empresa', logo: { tipo: 'text/html', base64: png } }), /PNG, JPG/);
  assert.throws(() => validar({ nome: 'Empresa', logo: { tipo: 'image/jpeg', base64: png } }), /não parece/);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64');
  assert.equal(validar({ nome: 'Empresa', logo: { tipo: 'image/svg+xml', base64: svg } }).logo.tipo, 'image/svg+xml');
  assert.throws(() => validar({ nome: 'Empresa', logo: { tipo: 'image/png', base64: Buffer.alloc(1024 * 1024 + 1, 1).toString('base64') } }), /1 MB/);
  // Edição: só o que veio muda (ex.: só ativar/inativar).
  assert.deepEqual(validar({ ativo: false }, true), { ativo: false });
});

test('termo de uso: cada versão tem o seu, com versão própria registrada no aceite', () => {
  const { TERMO_VERSOES, termoDaVersao } = require('../src/auth');
  const blend = pagina('termo-de-uso.html', 'blend');
  const taxbra = pagina('termo-de-uso.html', 'taxbraerp');
  assert.match(blend, /BLEND IT CONSULTORIA/);
  assert.match(taxbra, /<strong>taxbraERP<\/strong>/);
  assert.match(taxbra, /Parceiros/);
  const v = TERMO_VERSOES.taxbraerp;
  assert.ok(taxbra.includes(`<meta name="termo-versao" content="${v}">`));
  assert.ok(taxbra.includes(`Versão ${v} `));
  assert.notEqual(v, TERMO_VERSOES.blend);
  assert.equal(termoDaVersao(TERMO_VERSOES.blend), 'blendit');
  assert.equal(termoDaVersao(v), 'taxbraerp');
  assert.equal(termoDaVersao('1.0'), 'blendit'); // aceites antigos
});

test('marca pelo endereço acessado: um deploy, dois domínios', () => {
  const { marcaDoHost } = require('../src/marca');
  const antes = { ...process.env };
  try {
    delete process.env.URL_OWNER; delete process.env.DOMINIOS_TAXBRAERP; delete process.env.DOMINIOS_BLEND;
    assert.equal(marcaDoHost('taxbraerp.com.br'), 'taxbraerp');
    assert.equal(marcaDoHost('www.taxbraerp.com.br:443'), 'taxbraerp');
    assert.equal(marcaDoHost('https://taxbraerp.com.br'), 'taxbraerp');
    assert.equal(marcaDoHost('calculadorartc.blendit.com'), 'blend');
    assert.equal(marcaDoHost('meu-app.replit.app'), 'blend');
    // Endereço sem marca no nome: vale o Secret URL_OWNER como padrão, ou a lista de domínios.
    process.env.URL_OWNER = 'taxbraERP';
    assert.equal(marcaDoHost('meu-app.replit.app'), 'taxbraerp');
    assert.equal(marcaDoHost('calculadorartc.blendit.com'), 'blend');
    process.env.DOMINIOS_BLEND = 'meu-app.replit.app';
    process.env.DOMINIOS_TAXBRAERP = 'simulador.parceiro.com.br';
    assert.equal(marcaDoHost('meu-app.replit.app'), 'blend');
    assert.equal(marcaDoHost('simulador.parceiro.com.br'), 'taxbraerp');
  } finally {
    for (const k of ['URL_OWNER', 'DOMINIOS_TAXBRAERP', 'DOMINIOS_BLEND']) {
      if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k];
    }
  }
});

test('cada requisição usa a marca, o termo e os links do domínio acessado', async () => {
  const express = require('express');
  const m = require('../src/marca');
  const { termoVersao, TERMO_VERSOES } = require('../src/auth');
  const app = express();
  app.use(m.porEndereco);
  app.use(m.paginas);
  app.use(require('../src/logo-marca').rotasPublicas);
  app.get('/eu', async (req, res) => {
    await new Promise((ok) => setTimeout(ok, 5)); // a marca segue depois de await
    res.json({ marca: m.idMarca(), nome: m.marca().nome, termo: termoVersao(), link: m.enderecoPublico(req) });
  });
  const srv = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  // fetch não deixa trocar o Host: usa http.get, como faria o navegador em cada domínio.
  const pedir = (host, caminho = '/eu') => new Promise((ok, falha) => {
    require('node:http').get(`${base}${caminho}`, { headers: { host } }, (r) => {
      let corpo = '';
      r.on('data', (d) => { corpo += d; });
      r.on('end', () => ok({ status: r.statusCode, tipo: r.headers['content-type'], text: async () => corpo, json: async () => JSON.parse(corpo) }));
    }).on('error', falha);
  });
  try {
    const [t, b] = await Promise.all([pedir('taxbraerp.com.br'), pedir('calculadorartc.blendit.com')]);
    assert.deepEqual(await t.json(), { marca: 'taxbraerp', nome: 'taxbraERP', termo: TERMO_VERSOES.taxbraerp, link: 'http://taxbraerp.com.br' });
    assert.deepEqual(await b.json(), { marca: 'blend', nome: 'Blend IT', termo: TERMO_VERSOES.blend, link: 'http://calculadorartc.blendit.com' });
    assert.match(await (await pedir('taxbraerp.com.br', '/termo-de-uso.html')).text(), /taxbraERP 1\.0/);
    assert.match(await (await pedir('calculadorartc.blendit.com', '/termo-de-uso.html')).text(), /BLEND IT CONSULTORIA/);
    assert.equal((await pedir('calculadorartc.blendit.com', '/termo-de-uso-taxbraerp.html')).status, 404);
    assert.match(await (await pedir('taxbraerp.com.br', '/inicio.html')).text(), /<img src="\/marca\/logo"/);
    // Sem logo cadastrado pelo administrador (ou sem banco), cada endereço recebe o logo padrão da sua marca.
    const [lt, lb] = await Promise.all([pedir('taxbraerp.com.br', '/marca/logo'), pedir('calculadorartc.blendit.com', '/marca/logo')]);
    assert.equal(lt.status, 200);
    assert.match(lt.tipo, /png/);
    assert.match(lb.tipo, /png/);
    // Sem logo escuro cadastrado, a versão escura recebe o mesmo logo.
    assert.match((await pedir('taxbraerp.com.br', '/marca/logo/escuro')).tipo, /png/);
    assert.equal((await pedir('taxbraerp.com.br', '/marca/logo/blend/escuro')).status, 200);
    // Aba Configuração: o admin abre o termo de cada versão sem trocar a versão do navegador.
    assert.match(await (await pedir('calculadorartc.blendit.com', '/marca/termo/taxbraerp')).text(), /taxbraERP 1\.0/);
    assert.match(await (await pedir('taxbraerp.com.br', '/marca/termo/blend')).text(), /BLEND IT CONSULTORIA/);
  } finally { srv.close(); }
});

test('email: remetente da marca do endereço acessado, os dois pelo mesmo Resend', () => {
  const { comMarca } = require('../src/marca');
  const email = require('../src/email');
  const antes = { ...process.env };
  try {
    for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'EMAIL_REMETENTE', 'EMAIL_REMETENTE_TAXBRAERP']) delete process.env[k];
    process.env.RESEND_API_KEY = 're_teste';
    assert.equal(email.provedor(), 'resend');
    assert.equal(comMarca('blend', email.remetente), 'Blend IT <nao-responda@blendit-usa.com>');
    assert.equal(comMarca('taxbraerp', email.remetente), 'taxbraERP <nao-responda@taxbraerp.com.br>');
    process.env.EMAIL_REMETENTE = 'Blend IT <calculadora@blendit.com>';
    process.env.EMAIL_REMETENTE_TAXBRAERP = 'taxbraERP <contato@taxbraerp.com.br>';
    assert.equal(comMarca('blend', email.remetente), 'Blend IT <calculadora@blendit.com>');
    assert.equal(comMarca('taxbraerp', email.remetente), 'taxbraERP <contato@taxbraerp.com.br>');
  } finally {
    for (const k of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'EMAIL_REMETENTE', 'EMAIL_REMETENTE_TAXBRAERP', 'RESEND_API_KEY']) {
      if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k];
    }
  }
});

test('atalho /blendit no domínio taxbraERP: versão Blend fixada por cookie, links passam pelo atalho', async () => {
  const express = require('express');
  const m = require('../src/marca');
  const app = express();
  app.use(m.porEndereco);
  app.use(m.paginas);
  app.use(require('../src/logo-marca').rotasPublicas);
  app.get('/eu', (req, res) => res.json({ marca: m.idMarca(), link: m.enderecoPublico(req) }));
  const srv = await new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const pedir = (host, caminho, cookie) => new Promise((ok, falha) => {
    require('node:http').get(`${base}${caminho}`, { headers: { host, ...(cookie ? { cookie } : {}) } }, (r) => {
      let corpo = '';
      r.on('data', (d) => { corpo += d; });
      r.on('end', () => ok({ status: r.statusCode, headers: r.headers, corpo }));
    }).on('error', falha);
  });
  try {
    const r = await pedir('taxbraerp.com.br', '/blendit');
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, '/');
    assert.match(r.headers['set-cookie'][0], /^marca=blend;/);
    const sub = await pedir('taxbraerp.com.br', '/blendit/nova-senha.html?t=1.abc');
    assert.equal(sub.headers.location, '/nova-senha.html?t=1.abc');
    assert.equal((await pedir('taxbraerp.com.br', '/blendit//outro-site.com')).headers.location, '/outro-site.com');
    // Com o cookie: tudo como na versão Blend, e o link do email volta pelo atalho.
    const eu = JSON.parse((await pedir('taxbraerp.com.br', '/eu', 'marca=blend')).corpo);
    assert.deepEqual(eu, { marca: 'blend', link: 'http://taxbraerp.com.br/blendit' });
    assert.match((await pedir('taxbraerp.com.br', '/termo-de-uso.html', 'marca=blend')).corpo, /BLEND IT CONSULTORIA/);
    // /taxbraerp volta para a taxbraERP; sem cookie, vale o domínio.
    assert.match((await pedir('taxbraerp.com.br', '/taxbraerp')).headers['set-cookie'][0], /^marca=taxbraerp;/);
    assert.deepEqual(JSON.parse((await pedir('taxbraerp.com.br', '/eu')).corpo), { marca: 'taxbraerp', link: 'http://taxbraerp.com.br' });
    assert.deepEqual(JSON.parse((await pedir('calculadorartc.blendit.com', '/eu', 'marca=taxbraerp')).corpo),
      { marca: 'taxbraerp', link: 'http://calculadorartc.blendit.com/taxbraerp' });
  } finally { srv.close(); }
});

test('parceiros: site opcional, sem protocolo vira https, vazio apaga, só http(s)', () => {
  const { lerUrl } = require('../src/parceiros');
  assert.equal(lerUrl('blendit.com'), 'https://blendit.com/');
  assert.equal(lerUrl(' https://www.taxbraerp.com.br/parceiros '), 'https://www.taxbraerp.com.br/parceiros');
  assert.equal(lerUrl(''), null);
  assert.equal(lerUrl(null), null);
  assert.throws(() => lerUrl('javascript:alert(1)'), /endereço/);
  assert.throws(() => lerUrl('sem ponto'), /endereço/);
  assert.equal(validar({ url: '' }, true).url, null);
});

test('tema por endereço: claro ou escuro vira data-theme na página; automático segue o aparelho', () => {
  const { definirTema, temaDe } = require('../src/marca');
  try {
    definirTema('taxbraerp', 'escuro');
    definirTema('blend', 'claro');
    assert.match(pagina('index.html', 'taxbraerp'), /<html lang="pt-BR" data-marca="taxbraerp" data-theme="dark">/);
    assert.match(pagina('inicio.html', 'blend'), /<html[^>]*data-theme="light"/);
    definirTema('taxbraerp', 'qualquer');
    assert.equal(temaDe('taxbraerp'), 'auto');
    assert.doesNotMatch(pagina('index.html', 'taxbraerp'), /data-theme/);
    const { definirTamanhoLogo, tamanhoLogoDe } = require('../src/marca');
    definirTamanhoLogo('taxbraerp', 130);
    assert.match(pagina('inicio.html', 'taxbraerp'), /<html[^>]*style="--logo-escala:1\.3"/);
    definirTamanhoLogo('taxbraerp', 900);
    assert.equal(tamanhoLogoDe('taxbraerp'), 100);
    assert.doesNotMatch(pagina('inicio.html', 'taxbraerp'), /--logo-escala/);
  } finally { definirTema('taxbraerp', null); definirTema('blend', null); require('../src/marca').definirTamanhoLogo('taxbraerp', null); }
  const css = fs.readFileSync(path.join(PUBLICO, 'estilo.css'), 'utf8');
  assert.match(css, /:root\[data-theme="dark"\] \{/);
});

test('sugerir logo: candidatos em ordem e nada de endereço interno', async () => {
  const { candidatos, ipInterno, sugerirLogos } = require('../src/sugerir-logo');
  const html = `<link rel="icon" href="/fav.png" sizes="32x32"><meta property="og:image" content="https://cdn.x.com/og.jpg">
    <link rel="apple-touch-icon" href="/apple.png"><header><img class="site-logo" src="img/logo.svg" alt="Empresa"></header>`;
  const urls = candidatos(html, 'https://empresa.com.br/sobre/').map((c) => c.url);
  assert.deepEqual(urls.slice(0, 4), ['https://empresa.com.br/sobre/img/logo.svg', 'https://empresa.com.br/apple.png',
    'https://empresa.com.br/fav.png', 'https://cdn.x.com/og.jpg']);
  assert.ok(urls.includes('https://empresa.com.br/favicon.ico'));
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '172.16.5.5', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1']) {
    assert.ok(ipInterno(ip), ip);
  }
  assert.ok(!ipInterno('8.8.8.8'));
  await assert.rejects(sugerirLogos('http://127.0.0.1:1/'), /Não foi possível abrir/);
  await assert.rejects(sugerirLogos(''), /Informe o site/);
});

test('sugerir logo: lê o site, segue redirecionamento e devolve só imagens válidas', async () => {
  const dns = require('node:dns').promises;
  const { sugerirLogos } = require('../src/sugerir-logo');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>');
  const site = {
    'https://empresa.com.br/': { status: 301, location: 'https://www.empresa.com.br/' },
    'https://www.empresa.com.br/': { tipo: 'text/html', corpo: '<img id="logo" src="/logo.svg"><link rel="icon" href="/i.png"><link rel="apple-touch-icon" href="/falso.png">' },
    'https://www.empresa.com.br/logo.svg': { tipo: 'image/svg+xml', corpo: svg },
    'https://www.empresa.com.br/i.png': { tipo: 'application/octet-stream', corpo: png },
    'https://www.empresa.com.br/falso.png': { tipo: 'image/png', corpo: Buffer.from('<html>não é imagem</html>') },
  };
  const antes = { fetch: globalThis.fetch, lookup: dns.lookup };
  dns.lookup = async (host) => [{ address: host === 'interno.empresa.com.br' ? '10.0.0.5' : '203.0.113.10', family: 4 }];
  globalThis.fetch = async (url) => {
    const r = site[url];
    if (!r) return new Response('', { status: 404 });
    if (r.location) return new Response('', { status: r.status, headers: { location: r.location } });
    return new Response(r.corpo, { status: 200, headers: { 'content-type': r.tipo } });
  };
  try {
    const r = await sugerirLogos('empresa.com.br');
    assert.deepEqual(r.sugestoes.map((s) => [s.tipo, s.origem]), [
      ['image/svg+xml', 'https://www.empresa.com.br/logo.svg'],
      ['image/png', 'https://www.empresa.com.br/i.png'],
    ]);
    await assert.rejects(sugerirLogos('interno.empresa.com.br'), /Não foi possível abrir/);
  } finally { globalThis.fetch = antes.fetch; dns.lookup = antes.lookup; }
});

test('logo da versão escura: fixo no tema escuro, por <picture> no automático, nada no claro', () => {
  const { definirTema, definirLogoEscuro } = require('../src/marca');
  try {
    const html = () => pagina('inicio.html', 'taxbraerp');
    assert.doesNotMatch(html(), /marca\/logo\/escuro|data-logo-escuro/); // sem logo escuro: um logo só
    definirLogoEscuro('taxbraerp', true);
    assert.match(html(), /<picture class="logo-tema"><source media="\(prefers-color-scheme: dark\)" srcset="\/marca\/logo\/escuro"><img src="\/marca\/logo"/);
    assert.match(html(), /<html[^>]*data-logo-escuro/);
    definirTema('taxbraerp', 'escuro');
    assert.match(html(), /<img src="\/marca\/logo\/escuro"/);
    assert.doesNotMatch(html(), /<img src="\/marca\/logo"/);
    definirTema('taxbraerp', 'claro');
    assert.doesNotMatch(html(), /marca\/logo\/escuro|data-logo-escuro/);
    assert.doesNotMatch(pagina('inicio.html', 'blend'), /marca\/logo\/escuro/);
  } finally { definirLogoEscuro('taxbraerp', false); definirTema('taxbraerp', null); }
});
