'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { empresaDoEmail, compararUsuarios } = require('../src/empresa');

test('empresa vem do domínio do email', () => {
  assert.deepStrictEqual(empresaDoEmail('roberto.abreu@blendit.com'), { nome: 'Blendit', corporativo: true, dominio: 'blendit.com' });
  assert.strictEqual(empresaDoEmail('ana@petrobras.com.br').nome, 'Petrobras');
  assert.strictEqual(empresaDoEmail('x@mail.vale.com').nome, 'Vale');
  assert.strictEqual(empresaDoEmail('x@grupo-abc.com.br').nome, 'Grupo Abc');
  assert.strictEqual(empresaDoEmail('x@empresa.co.uk').nome, 'Empresa');
});

test('provedores pessoais viram Pessoa Física', () => {
  for (const e of ['a@gmail.com', 'a@hotmail.com', 'a@outlook.com.br', 'a@yahoo.com.br', 'a@icloud.com', 'a@uol.com.br',
    'a@bol.com.br', 'a@terra.com.br', 'a@live.com', 'a@protonmail.com']) {
    assert.deepStrictEqual([e, empresaDoEmail(e).nome, empresaDoEmail(e).corporativo], [e, 'Pessoa Física', false]);
  }
});

test('corporativos primeiro, depois Pessoa Física', () => {
  const u = (email, criadoEm) => ({ email, criadoEm, empresa: empresaDoEmail(email) });
  const lista = [u('a@gmail.com', '2026-11-30'), u('b@zeta.com', '2026-11-01'), u('c@blendit.com', '2026-11-02'),
    u('d@blendit.com', '2026-11-20'), u('e@hotmail.com', '2026-11-29')].sort(compararUsuarios);
  assert.deepStrictEqual(lista.map((x) => x.email), ['d@blendit.com', 'c@blendit.com', 'b@zeta.com', 'a@gmail.com', 'e@hotmail.com']);
});
