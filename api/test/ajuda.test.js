'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { tipoImagem, lerImagens, emailsSuporte, ehSuporte, MAX_IMAGEM, MAX_IMAGENS } = require('../src/ajuda');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const comoDataUrl = (buf, tipo = 'image/png') => `data:${tipo};base64,${buf.toString('base64')}`;

test('reconhece a imagem pelo conteúdo, não pelo tipo informado', () => {
  assert.strictEqual(tipoImagem(PNG), 'image/png');
  assert.strictEqual(tipoImagem(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0])), 'image/jpeg');
  assert.strictEqual(tipoImagem(Buffer.from('GIF89a......')), 'image/gif');
  assert.strictEqual(tipoImagem(Buffer.from('RIFF0000WEBPVP8 ')), 'image/webp');
  assert.strictEqual(tipoImagem(Buffer.from('<svg onload="x()"></svg>')), null);
});

test('lerImagens: aceita PNG, recusa SVG, imagem grande e excesso de imagens', () => {
  const [img] = lerImagens([{ nome: '../print<1>.png', dados: comoDataUrl(PNG) }]);
  assert.strictEqual(img.tipo, 'image/png');
  assert.strictEqual(img.nome, '..print1.png');
  assert.deepStrictEqual(lerImagens(undefined), []);
  assert.throws(() => lerImagens([{ dados: comoDataUrl(Buffer.from('<svg></svg>'), 'image/png') }]), /não é PNG/);
  const grande = Buffer.concat([PNG, Buffer.alloc(MAX_IMAGEM)]);
  assert.throws(() => lerImagens([{ dados: comoDataUrl(grande) }]), (e) => e.status === 413);
  assert.throws(() => lerImagens(Array(MAX_IMAGENS + 1).fill({ dados: comoDataUrl(PNG) })), /no máximo/);
});

test('suporte: administradores e quem está em SUPORTE_EMAILS (com email confirmado)', () => {
  const antes = process.env.SUPORTE_EMAILS;
  process.env.SUPORTE_EMAILS = 'Especialista@Blendit.com; outro@blendit.com';
  try {
    assert.deepStrictEqual(emailsSuporte(), ['especialista@blendit.com', 'outro@blendit.com']);
    assert.strictEqual(ehSuporte({ email: 'especialista@blendit.com', verificado_em: new Date() }), true);
    assert.strictEqual(ehSuporte({ email: 'especialista@blendit.com', verificado_em: null }), false);
    assert.strictEqual(ehSuporte({ email: 'cliente@empresa.com', verificado_em: new Date() }), false);
    assert.strictEqual(ehSuporte({ email: 'qualquer@x.com', admin: true }), true);
  } finally {
    if (antes === undefined) delete process.env.SUPORTE_EMAILS; else process.env.SUPORTE_EMAILS = antes;
  }
});

test('admin conta como suporte; SUPORTE_EMAILS dá só o papel de suporte', () => {
  const antes = { a: process.env.ADMIN_EMAIL, s: process.env.SUPORTE_EMAILS };
  process.env.ADMIN_EMAIL = 'chefe@blendit.com';
  process.env.SUPORTE_EMAILS = 'especialista@blendit.com';
  try {
    const { ehAdmin } = require('../src/auth');
    const conta = (email) => ({ email, verificado_em: new Date() });
    const papel = (u) => ({ admin: ehAdmin(u), suporte: ehSuporte({ ...u, admin: ehAdmin(u) }) });
    assert.deepStrictEqual(papel(conta('chefe@blendit.com')), { admin: true, suporte: true });
    assert.deepStrictEqual(papel(conta('especialista@blendit.com')), { admin: false, suporte: true });
    assert.deepStrictEqual(papel(conta('cliente@empresa.com')), { admin: false, suporte: false });
  } finally {
    for (const [k, v] of [['ADMIN_EMAIL', antes.a], ['SUPORTE_EMAILS', antes.s]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('contato de especialista: só aceita email corporativo', () => {
  const { emailCorporativo } = require('../src/ajuda');
  for (const e of ['ana@gmail.com', 'ANA@Hotmail.com', 'b@hotmail.com.br', 'c@outlook.com', 'd@outlook.com.br', 'e@yahoo.com.br',
    'f@icloud.com', 'g@bol.com.br', 'h@uol.com.br', 'i@live.com', 'j@terra.com.br', 'k@proton.me', 'l@yahoo.co.uk', 'm@hotmail.fr',
    'n@mailinator.com', 'sem-arroba', '']) {
    assert.strictEqual(emailCorporativo(e), false, `deveria recusar: ${e}`);
  }
  for (const e of ['roberto.abreu@blendit.com', 'fiscal@empresa.com.br', 'ti@petrobras.com.br', 'x@livelo.com.br', 'y@outlookseguros.com']) {
    assert.strictEqual(emailCorporativo(e), true, `deveria aceitar: ${e}`);
  }
});

test('contato de especialista: valida nome, telefone e email juntos', () => {
  const { validarContato } = require('../src/ajuda');
  assert.deepStrictEqual(
    validarContato({ nome: '  Ana   Souza ', telefone: '(11) 98765-4321', email: ' Ana@Empresa.com.br ' }),
    { nome: 'Ana Souza', telefone: '(11) 98765-4321', email: 'ana@empresa.com.br', contexto: '' },
  );
  assert.throws(() => validarContato({ nome: 'Ana', telefone: '(11) 98765-4321', email: 'ana@gmail.com' }),
    (e) => e.status === 400 && /email corporativo/.test(e.message));
  assert.throws(() => validarContato({}), (e) => e.erros.length === 3);
  assert.throws(() => validarContato({ nome: 'Ana', telefone: '1234', email: 'ana@empresa.com' }), /DDD/);
});

test('contato de especialista: contexto da dúvida é opcional e entra no texto do chamado', () => {
  const { validarContato, textoContato } = require('../src/ajuda');
  const base = { nome: 'Ana', telefone: '(11) 98765-4321', email: 'ana@empresa.com.br' };
  const c = validarContato({ ...base, contexto: '  Usamos S/4HANA.\r\n\r\n\r\n\r\nDúvida   no MM.  ' });
  assert.strictEqual(c.contexto, 'Usamos S/4HANA.\n\nDúvida no MM.');
  assert.match(textoContato(c), /Contexto da dúvida:\nUsamos S\/4HANA\.\n\nDúvida no MM\.$/);
  assert.doesNotMatch(textoContato(validarContato(base)), /Contexto/);
  assert.throws(() => validarContato({ ...base, contexto: 'x'.repeat(2001) }), /até 2000 caracteres/);
});
