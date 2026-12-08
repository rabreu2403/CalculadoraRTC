'use strict';
const test = require('node:test');
const assert = require('node:assert');
const transicao = require('../src/tributos-transicao');
const { normalizarNota } = require('../src/simulacao');
const { gerarXmlNfe } = require('../src/nfe-xml');
const { gerarXmlNfse } = require('../src/nfse-xml');
const { lerXml } = require('../src/importacao');

const material = {
  tipo: 'material', regime: 'regular', dataFatoGerador: '2026-12-10', uf: 'SP', municipio: 3550308,
  itens: [{ descricao: 'Notebook', ncm: '84713012', cClassTrib: '000001', quantidade: 1, valorUnitario: 1000 }],
};
const servico = {
  tipo: 'servico', regime: 'regular', dataFatoGerador: '2026-12-10', uf: 'SP', municipio: 3550308,
  itens: [{ descricao: 'Suporte', nbs: '115013000', cClassTrib: '000001', quantidade: 10, valorUnitario: 100 }],
};

test.afterEach(() => transicao.definirPadroes(null));

test('ICMS/ISS valem integrais até 2028, caem 10% ao ano de 2029 a 2032 e acabam em 2033', () => {
  assert.deepStrictEqual([2026, 2028, 2029, 2030, 2031, 2032, 2033, 2040].map(transicao.fatorTransicao),
    [1, 1, 0.9, 0.8, 0.7, 0.6, 0, 0]);
});

test('padrão: ICMS da UF sai da base do IBS/CBS (LC 214, art. 12, § 2º, V)', () => {
  const it = normalizarNota(material).itens[0];
  assert.strictEqual(it.valorItem, 1000);
  assert.strictEqual(it.aliquotaIcms, 18);
  assert.strictEqual(it.v_icms, 180);
  assert.strictEqual(it.baseCalculo, 820);
});

test('serviço: ISS padrão de 5%, alíquota do item e redução da transição', () => {
  let it = normalizarNota(servico).itens[0];
  assert.strictEqual(it.aliquotaIss, 5);
  assert.strictEqual(it.v_iss, 50);
  assert.strictEqual(it.baseCalculo, 950);
  it = normalizarNota({ ...servico, dataFatoGerador: '2030-01-15', aliquotas: { cbs: 8.8, ibsUf: 5, ibsMun: 5 },
    itens: [{ ...servico.itens[0], aliquotaIss: '2,5' }] }).itens[0];
  assert.strictEqual(it.aliquotaIss, 2.5);
  assert.strictEqual(it.aliquotaEfetiva, 2); // 80% em 2030
  assert.strictEqual(it.v_iss, 20);
  assert.strictEqual(it.baseCalculo, 980);
  it = normalizarNota({ ...servico, dataFatoGerador: '2033-01-15', aliquotas: { cbs: 8.8, ibsUf: 5, ibsMun: 5 } }).itens[0];
  assert.strictEqual(it.v_iss, 0);
  assert.strictEqual(it.baseCalculo, 1000);
});

test('a nota muda a regra da base, e o item pode digitar a base', () => {
  let it = normalizarNota({ ...material, baseIbsCbs: { excluirIcms: false, outrasExclusoes: 9.25 } }).itens[0];
  assert.strictEqual(it.v_icms, 180); // ICMS continua calculado
  assert.strictEqual(it.baseCalculo, 907.5); // 1000 − 9,25%
  it = normalizarNota({ ...material, itens: [{ ...material.itens[0], baseIbsCbs: 700 }] }).itens[0];
  assert.strictEqual(it.baseCalculo, 700);
  assert.strictEqual(it.baseCalculada, 820);
  assert.strictEqual(it.baseIbsCbsInformada, 700);
});

test('valida os percentuais e a base digitada', () => {
  assert.throws(() => normalizarNota({ ...material, baseIbsCbs: { outrasExclusoes: 120 } }),
    (e) => e.erros.some((x) => x.campo === 'baseIbsCbs.outrasExclusoes'));
  assert.throws(() => normalizarNota({ ...material, itens: [{ ...material.itens[0], aliquotaIcms: -1, baseIbsCbs: 'x' }] }),
    (e) => e.erros.some((x) => x.campo === 'itens[0].aliquotaIcms') && e.erros.some((x) => x.campo === 'itens[0].baseIbsCbs'));
});

test('Simples Nacional: sem alíquota no item, não calcula ICMS (vai no DAS)', () => {
  const it = normalizarNota({ ...material, regime: 'simples' }).itens[0];
  assert.strictEqual(it.v_icms, 0);
  assert.strictEqual(it.baseCalculo, 1000);
});

test('padrões do administrador valem para as notas sem valor informado', () => {
  transicao.definirPadroes({ baseIbsCbs: { excluirIcms: false }, issPadrao: 3, icmsPorUf: { SP: 12 } });
  const m = normalizarNota(material).itens[0];
  assert.strictEqual(m.v_icms, 120);
  assert.strictEqual(m.baseCalculo, 1000);
  assert.strictEqual(normalizarNota(servico).itens[0].v_iss, 30);
  assert.strictEqual(transicao.padroes().icmsPorUf.RJ, 20); // UF não enviada fica com o valor de fábrica
  assert.throws(() => transicao.normalizarPadroes({ issPadrao: 101 }), /ISS padrão/);
});

const notaSalva = (tipo) => ({
  numero: 3, tipo, regime: 'regular', uf: 'SP', municipio: 3550308, dataFatoGerador: '2026-12-10T12:00:00-03:00',
  emitente: { cnpj: '12345678000195', nome: 'Emitente' }, destinatario: {}, aliquotas: {},
  baseIbsCbs: { excluirIcms: true, excluirIss: true, outrasExclusoes: 0 },
  totais: { valorBruto: 1000, valorItens: 1000, baseCalculo: tipo === 'servico' ? 950 : 820, cbs: 7.38, ibs: 0.82, ibsUf: 0.82, ibsMun: 0,
    tributos: 8.2, icms: tipo === 'servico' ? 0 : 180, iss: tipo === 'servico' ? 50 : 0, valorNota: 1000 },
  itens: [{ numero: 1, descricao: 'X', ncm: '84713012', nbs: '115013000', cClassTrib: '000001', cst: '000', quantidade: 10, valorUnitario: 100,
    valorItem: 1000, baseCalculo: tipo === 'servico' ? 950 : 820, aliquotaIcms: 18, aliquotaIss: 5,
    aliquotaEfetiva: tipo === 'servico' ? 5 : 18,
    tributos: { cbs: 7.38, ibs: 0.82, total: 8.2, icms: tipo === 'servico' ? 0 : 180, iss: tipo === 'servico' ? 50 : 0 } }],
});

test('NF-e leva o ICMS no grupo ICMS00 e nos totais; valor da nota não perde o ICMS', () => {
  const { xml } = gerarXmlNfe(notaSalva('material'));
  assert.match(xml, /<ICMS00><orig>0<\/orig><CST>00<\/CST><modBC>3<\/modBC><vBC>1000.00<\/vBC><pICMS>18.0000<\/pICMS><vICMS>180.00<\/vICMS><\/ICMS00>/);
  assert.match(xml, /<ICMSTot><vBC>1000.00<\/vBC><vICMS>180.00<\/vICMS>/);
  assert.match(xml, /<vNF>1000.00<\/vNF>/);
  assert.match(xml, /<vBCIBSCBS>820.00<\/vBCIBSCBS>/);
});

test('NFS-e leva o ISS, a base do IBS/CBS e volta igual na importação', () => {
  const nota = notaSalva('servico');
  nota.itens.push({ ...nota.itens[0], numero: 2 });
  const xml = gerarXmlNfse(nota, 'São Paulo');
  assert.match(xml, /<vBC>1000.00<\/vBC>\n<pAliqAplic>5.00<\/pAliqAplic>\n<vISSQN>50.00<\/vISSQN>\n<vLiq>1000.00<\/vLiq>/);
  assert.match(xml, /<tribISSQN>1<\/tribISSQN><pAliq>5.00<\/pAliq><tpRetISSQN>1<\/tpRetISSQN>/);
  assert.match(xml, /= 1000.00 \| Base IBS\/CBS 950.00 \| CBS 7.38 IBS 0.82 ISS 50.00/);
  const { documento, nota: entrada } = lerXml(xml);
  assert.strictEqual(documento.itens.length, 2);
  assert.strictEqual(documento.itens[0].tributos.baseCalculo, 950);
  assert.strictEqual(entrada.itens[0].aliquotaIss, 5);
  assert.strictEqual(normalizarNota(entrada).itens[0].baseCalculo, 950);
});

// ---------------------------------------------------------------- Alíquotas de referência por decisão

const tcu = { decisao: 'TCU 2026', dataDecisao: '2026-10-28', vigenciaInicio: '2027-01-01', cbsReferencia: 11.3, cbs: 11.2, ibsUf: 0.05, ibsMun: 0.05, ativo: true };

test('a decisão vale a partir do início da vigência; a mais recente ganha; inativa não entra', () => {
  const nova = { ...tcu, decisao: 'TCU 2028', vigenciaInicio: '2028-01-01', cbs: 11.5 };
  assert.strictEqual(transicao.referenciaPara('2026-12-31', [tcu, nova]), null);
  assert.strictEqual(transicao.referenciaPara('2027-06-10T12:00:00-03:00', [tcu, nova]).decisao, 'TCU 2026');
  assert.strictEqual(transicao.referenciaPara('2028-02-01', [tcu, nova]).decisao, 'TCU 2028');
  assert.strictEqual(transicao.referenciaPara('2028-02-01', [tcu, { ...nova, ativo: false }]).decisao, 'TCU 2026');
  assert.strictEqual(transicao.referenciaPara('2028-02-01', [{ ...tcu, vigenciaFim: '2027-12-31' }]), null);
});

test('valida o cadastro da decisão', () => {
  const r = transicao.normalizarReferencia({ ...tcu, cbs: '11,2' });
  assert.strictEqual(r.cbs, 11.2);
  assert.strictEqual(r.cbsReferencia, 11.3);
  assert.throws(() => transicao.normalizarReferencia({ ...tcu, decisao: '' }), /decisão/);
  assert.throws(() => transicao.normalizarReferencia({ ...tcu, vigenciaFim: '2026-01-01' }), /antes do início/);
  assert.throws(() => transicao.normalizarReferencia({ ...tcu, ibsMun: '' }), /IBS municipal/);
});

test('nota de 2027 sem alíquotas usa a decisão cadastrada; a informada continua valendo', () => {
  transicao.definirReferencias([tcu]);
  try {
    const n = normalizarNota({ ...material, dataFatoGerador: '2027-03-10' });
    assert.deepStrictEqual([n.aliquotas.cbs, n.aliquotas.ibsUf, n.aliquotas.ibsMun], [11.2, 0.05, 0.05]);
    assert.strictEqual(n.aliquotas.decisao, 'TCU 2026');
    const m = normalizarNota({ ...material, dataFatoGerador: '2027-03-10', aliquotas: { cbs: 10, ibsUf: 1, ibsMun: 1 } });
    assert.deepStrictEqual([m.aliquotas.cbs, m.aliquotas.ibsUf, m.aliquotas.ibsMun], [10, 1, 1]);
  } finally {
    transicao.definirReferencias([]);
  }
  assert.throws(() => normalizarNota({ ...material, dataFatoGerador: '2027-03-10' }), (e) => e.erros.some((x) => x.campo === 'aliquotas.cbs'));
});

test('vigência de teste: nota de 2026 usa a decisão e a calculadora recebe a data de início da vigência', () => {
  const { montarRequisicaoRegular } = require('../src/simulacao');
  transicao.definirReferencias([{ ...tcu, testeInicio: '2026-12-01', testeFim: '2026-12-31' }]);
  try {
    const n = normalizarNota({ ...material, dataFatoGerador: '2026-12-10' });
    assert.deepStrictEqual([n.aliquotas.cbs, n.aliquotas.ibsUf, n.aliquotas.ibsMun, n.aliquotas.teste], [11.2, 0.05, 0.05, true]);
    assert.strictEqual(n.dataFatoGerador, '2026-12-10T12:00:00-03:00'); // a nota mantém a data
    const req = montarRequisicaoRegular(n, 'x');
    assert.strictEqual(req.dhFatoGerador, '2027-01-01T12:00:00-03:00');
    assert.deepStrictEqual(req.itens[0].aliquotasNominais, { cbs: 11.2, ibsEstadual: 0.05, ibsMunicipal: 0.05 });
    // fora do período de teste, 2026 segue com as oficiais (sem alíquotas nominais)
    const fora = normalizarNota({ ...material, dataFatoGerador: '2026-11-30' });
    assert.strictEqual(montarRequisicaoRegular(fora, 'x').itens[0].aliquotasNominais, undefined);
  } finally {
    transicao.definirReferencias([]);
  }
  assert.throws(() => transicao.normalizarReferencia({ ...tcu, testeInicio: '2027-02-01' }), /antes da vigência/);
  assert.throws(() => transicao.normalizarReferencia({ ...tcu, testeInicio: '2026-12-10', testeFim: '2026-12-01' }), /antes do início/);
});
