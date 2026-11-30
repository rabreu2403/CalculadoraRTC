'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { emailsAdmin, ehAdmin } = require('../src/auth');

test('ADMIN_EMAIL: padrão quando não definido ou vazio', () => {
  assert.deepStrictEqual(emailsAdmin(undefined), ['roberto.abreu@blendit.com']);
  assert.deepStrictEqual(emailsAdmin('  '), ['roberto.abreu@blendit.com']);
  assert.deepStrictEqual(emailsAdmin('não-é-email'), ['roberto.abreu@blendit.com']);
});

test('ADMIN_EMAIL: um ou vários emails, sem diferenciar maiúsculas', () => {
  assert.deepStrictEqual(emailsAdmin('Fulano@Empresa.com'), ['fulano@empresa.com']);
  assert.deepStrictEqual(emailsAdmin('a@x.com, b@y.com.br;c@z.com  d@w.com'), ['a@x.com', 'b@y.com.br', 'c@z.com', 'd@w.com']);
});

test('ehAdmin usa o Secret e exige email confirmado', () => {
  const antes = process.env.ADMIN_EMAIL;
  process.env.ADMIN_EMAIL = 'chefe@blendit.com, outro@blendit.com';
  try {
    assert.strictEqual(ehAdmin({ email: 'Outro@blendit.com', verificado_em: new Date() }), true);
    assert.strictEqual(ehAdmin({ email: 'roberto.abreu@blendit.com', verificado_em: new Date() }), false);
    assert.strictEqual(ehAdmin({ email: 'chefe@blendit.com', verificado_em: null }), false);
  } finally {
    if (antes === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = antes;
  }
});

test('versão do termo na página é a mesma exigida no cadastro', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { TERMO_VERSAO } = require('../src/auth');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'termo-de-uso.html'), 'utf8');
  assert.match(html, new RegExp(`<meta name="termo-versao" content="${TERMO_VERSAO.replace('.', '\\.')}">`));
  assert.match(html, new RegExp(`Versão ${TERMO_VERSAO.replace('.', '\\.')} `));
});
