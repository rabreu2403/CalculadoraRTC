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
  assert.match(inicio, /src="\/marcas\/taxbraerp\.png"/);
  assert.match(inicio, /Especialistas em SAP e Oracle/);
  assert.match(inicio, /src="\/marcas\/oracle\.svg"/);
  assert.doesNotMatch(inicio, /Desenvolvido por/);
  assert.match(inicio, /Tire dúvidas com especialistas no motor de cálculo do SAP e Oracle/);
  assert.match(inicio, /Nossos parceiros trabalham com a tributação no ERP SAP e Oracle no dia a dia/);
  assert.match(inicio, /id="parceiros-faixa"/);
  assert.match(pagina('entrar.html', 'taxbraerp'), /src="\/marcas\/taxbraerp-completo\.png"/);
  for (const f of ['marcas/taxbraerp.png', 'marcas/taxbraerp-completo.png', 'marcas/taxbraerp-icone.png', 'marcas/oracle.svg', 'og-imagem-taxbraerp.jpg']) {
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
