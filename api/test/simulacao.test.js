'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { normalizarNota, montarRequisicaoRegular, montarRequisicaoSimples, ErroValidacao } = require('../src/simulacao');
const { gerarXmlNfse } = require('../src/nfse-xml');

const base = {
  tipo: 'material', regime: 'regular', dataFatoGerador: '2027-03-10', uf: 'SP', municipio: 3550308,
  aliquotas: { cbs: 8.8, ibsUf: 0.05, ibsMun: 0.05 },
  itens: [
    { descricao: 'A', ncm: '8471.30.12', cClassTrib: '000001', quantidade: 2, valorUnitario: 100, desconto: 10, outros: 5 },
    { descricao: 'B', ncm: '10063021', cst: '200', cClassTrib: '200003', valorUnitario: 50 },
  ],
};

test('calcula o valor de cada item e deduz o CST do cClassTrib', () => {
  const n = normalizarNota(base);
  assert.strictEqual(n.itens[0].valorItem, 195);
  assert.strictEqual(n.itens[0].v_icms, 35.1); // 18% (padrão de SP)
  assert.strictEqual(n.itens[0].baseCalculo, 159.9); // base do IBS/CBS sem o ICMS
  assert.strictEqual(n.itens[0].ncm, '84713012');
  assert.strictEqual(n.itens[0].cst, '000');
  assert.strictEqual(n.itens[1].valorItem, 50);
  assert.strictEqual(n.dataFatoGerador, '2027-03-10T12:00:00-03:00');
});

test('envia alíquotas nominais a partir de 2027 e não em 2026', () => {
  const r27 = montarRequisicaoRegular(normalizarNota(base), 'x');
  assert.deepStrictEqual(r27.itens[0].aliquotasNominais, { cbs: 8.8, ibsEstadual: 0.05, ibsMunicipal: 0.05 });
  const r26 = montarRequisicaoRegular(normalizarNota({ ...base, dataFatoGerador: '2026-12-01', aliquotas: {} }), 'x');
  assert.strictEqual(r26.itens[0].aliquotasNominais, undefined);
});

test('exige alíquotas em 2027 e aponta cada campo inválido', () => {
  assert.throws(() => normalizarNota({ ...base, aliquotas: {} }), (e) => e instanceof ErroValidacao
    && e.erros.some((x) => x.campo === 'aliquotas.cbs'));
  assert.throws(() => normalizarNota({ ...base, tipo: 'servico' }), (e) => e.erros.some((x) => x.campo === 'itens[0].nbs'));
});

test('monta a requisição do Simples Nacional com tpDoc e valores em texto', () => {
  const n = normalizarNota({ ...base, tipo: 'servico', regime: 'simples', simples: { cAtivSN: '14', pCBSSN: 2.75, pIBSSN: 1.25 },
    itens: [{ descricao: 'S', nbs: '115013000', cClassTrib: '000001', valorUnitario: 1000 }] });
  const r = montarRequisicaoSimples(n, 'x');
  assert.strictEqual(r.tpDoc, '91');
  assert.strictEqual(r.data, '2027-03-10');
  assert.deepStrictEqual(r.itens[0], { numero: 1, cAtivSN: '14', cClassTrib: '000001', baseCalculo: '1000.00',
    valorImpostoSeletivo: '0.00', nbs: '115013000', pCBSSN: '2.75', pIBSSN: '1.25' });
});

test('XML da NFS-e escapa texto e lista todos os itens', () => {
  const xml = gerarXmlNfse({
    numero: 7, tipo: 'servico', regime: 'regular', uf: 'SP', municipio: 3550308, dataFatoGerador: '2027-03-10T12:00:00-03:00',
    emitente: { cnpj: '12345678000195', nome: 'A & B <Ltda>' }, destinatario: {}, aliquotas: { cbs: 8.8, ibsUf: 0.05, ibsMun: 0.05 },
    totais: { baseCalculo: 100, cbs: 8.8, ibs: 0.1, ibsUf: 0.05, ibsMun: 0.05 },
    itens: [{ numero: 1, descricao: 'X', nbs: '115013000', cClassTrib: '000001', quantidade: 1, valorUnitario: 60, baseCalculo: 60, tributos: {} },
      { numero: 2, descricao: 'Y', nbs: '115013000', cClassTrib: '000001', quantidade: 1, valorUnitario: 40, baseCalculo: 40, tributos: {} }],
  }, 'São Paulo');
  assert.match(xml, /A &amp; B &lt;Ltda&gt;/);
  assert.strictEqual((xml.match(/<gItemPed>/g) || []).length, 2);
  assert.match(xml, /<vCBS>8.80<\/vCBS>/);
});
