'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { gerarXmlNfe, lerGruposOficiais, digitoChave } = require('../src/nfe-xml');
const danfe = require('../src/danfe');

const nota = {
  numero: 42, tipo: 'material', regime: 'regular', dataFatoGerador: '2026-11-20T12:00:00-03:00', uf: 'SP', municipio: 3550308,
  emitente: { cnpj: '12345678000195', nome: 'Empresa Exemplo & Filhos Ltda' },
  destinatario: { cpfCnpj: '98765432000198', nome: 'Cliente <Exemplo>' },
  observacoes: 'Pedido 123',
  totais: { valorBruto: 7100, desconto: 200, outros: 50, baseCalculo: 6950, cbs: 61.7, ibsUf: 6.85, ibsMun: 0, ibs: 6.85, impostoSeletivo: 0, tributos: 68.55, valorNota: 6950 },
  itens: [
    { numero: 1, descricao: 'Arroz', ncm: '10063021', cst: '200', cClassTrib: '200003', quantidade: 20, unidade: 'KG', valorUnitario: 5, desconto: 0, outros: 0, baseCalculo: 100,
      tributos: { cbs: 0, ibsUf: 0, ibsMun: 0, ibs: 0, impostoSeletivo: 0, total: 0 },
      grupoOficial: { IBSCBS: { CST: '200', cClassTrib: '200003', gIBSCBS: { vBC: '100.00', vIBS: '0.00' } } } },
    { numero: 2, descricao: 'Notebook 14"', ncm: '84713012', cst: '000', cClassTrib: '000001', quantidade: 2, unidade: 'UN', valorUnitario: 3500, desconto: 200, outros: 50, baseCalculo: 6850,
      tributos: { cbs: 61.7, ibsUf: 6.85, ibsMun: 0, ibs: 6.85, impostoSeletivo: 0, total: 68.55 },
      grupoOficial: { IBSCBS: { CST: '000', cClassTrib: '000001', gIBSCBS: { vBC: '6850.00', vIBS: '6.85' } } } },
  ],
};

const XML_OFICIAL = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<infNFe xmlns="http://www.portalfiscal.inf.br/nfe">
  <det nItem="1"><imposto><IBSCBS><CST>200</CST><cClassTrib>200003</cClassTrib></IBSCBS></imposto></det>
  <det nItem="2"><imposto><IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib></IBSCBS></imposto></det>
  <total><IBSCBSTot><vBCIBSCBS>6950.00</vBCIBSCBS></IBSCBSTot></total>
</infNFe>`;

test('dígito verificador da chave de acesso (módulo 11)', () => {
  // chave real publicada no Manual de Orientação do Contribuinte (exemplo do MOC)
  assert.strictEqual(digitoChave('5206043300991100250655012000000780026730161'), 5);
});

test('lê os grupos IBSCBS do gerador oficial por item e o total', () => {
  const g = lerGruposOficiais(XML_OFICIAL);
  assert.strictEqual(g.impostos.size, 2);
  assert.match(g.impostos.get(2), /<cClassTrib>000001<\/cClassTrib>/);
  assert.match(g.total, /^<IBSCBSTot>/);
});

test('monta NF-e modelo 55 completa com os grupos oficiais e escapa os textos', () => {
  const { xml, chave, origemGrupos } = gerarXmlNfe(nota, { nomeMunicipio: 'São Paulo', xmlOficial: XML_OFICIAL });
  assert.strictEqual(origemGrupos, 'oficial');
  assert.match(chave, /^35\d{42}$/);
  assert.strictEqual(Number(chave[43]), digitoChave(chave.slice(0, 43)));
  assert.match(xml, new RegExp(`<infNFe Id="NFe${chave}" versao="4.00">`));
  assert.match(xml, /<tpAmb>2<\/tpAmb>/);
  assert.match(xml, /Empresa Exemplo &amp; Filhos Ltda/);
  assert.match(xml, /Cliente &lt;Exemplo&gt;/);
  assert.match(xml, /<vProd>7100.00<\/vProd>.*<vDesc>200.00<\/vDesc>.*<vOutro>50.00<\/vOutro><vNF>6950.00<\/vNF>/s);
  assert.match(xml, /<\/ICMSTot><IBSCBSTot><vBCIBSCBS>6950.00/);
  assert.match(xml, /sped-da/);
});

test('sem o gerador oficial, os grupos IBSCBS saem do resultado do cálculo', () => {
  const { xml, origemGrupos } = gerarXmlNfe(nota, {});
  assert.strictEqual(origemGrupos, 'calculo');
  assert.match(xml, /<IBSCBS><CST>000<\/CST><cClassTrib>000001<\/cClassTrib><gIBSCBS><vBC>6850.00<\/vBC>/);
  assert.match(xml, /<IBSCBSTot><vBCIBSCBS>6950.00<\/vBCIBSCBS>/);
});

test('Simples Nacional: CRT 1, CSOSN 900 e sem grupo IBSCBS', () => {
  const { xml } = gerarXmlNfe({ ...nota, regime: 'simples' }, {});
  assert.match(xml, /<CRT>1<\/CRT>/);
  assert.match(xml, /<CSOSN>900<\/CSOSN>/);
  assert.doesNotMatch(xml, /<IBSCBS>/);
});

const temDanfe = fs.existsSync(path.join(__dirname, '..', 'danfe', 'vendor', 'autoload.php'));

test('gera o PDF do DANFE com a sped-da', { skip: !temDanfe && 'sped-da não instalada (composer install em api/danfe)' }, async () => {
  const { xml } = gerarXmlNfe(nota, { nomeMunicipio: 'São Paulo', xmlOficial: XML_OFICIAL });
  const pdf = await danfe.gerarDanfe(xml);
  assert.strictEqual(pdf.subarray(0, 4).toString(), '%PDF');
  assert.ok(pdf.length > 5000);
  assert.strictEqual(await danfe.disponivel(), true);
});

test('gera o DANFE de um XML de NF-e importado (sem destinatário completo e sem protocolo)', { skip: !temDanfe && 'sped-da não instalada' }, async () => {
  const pdf = await danfe.gerarDanfe(fs.readFileSync(path.join(__dirname, 'amostras', 'nfe.xml'), 'utf8'));
  assert.strictEqual(pdf.subarray(0, 4).toString(), '%PDF');
});

test('recusa XML que não é NF-e com erro 422', { skip: !temDanfe && 'sped-da não instalada' }, async () => {
  await assert.rejects(danfe.gerarDanfe('<NFSe><infNFSe/></NFSe>'), (e) => e.status === 422 && /NF-e/.test(e.message));
  await assert.rejects(danfe.gerarDanfe('não é xml'), (e) => e.status === 422);
});
