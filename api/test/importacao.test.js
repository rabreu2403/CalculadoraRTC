'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { lerXml, lerDanfe, aplicarCorrecoes, limparDanfe, numeroBr, ErroImportacao } = require('../src/importacao');
const { comparar } = require('../src/comparacao');
const { normalizarNota } = require('../src/simulacao');

const amostra = (n) => fs.readFileSync(path.join(__dirname, 'amostras', n));

test('lê NF-e com grupos IBSCBS e monta a entrada da tela', () => {
  const { documento: d, nota } = lerXml(amostra('nfe.xml'));
  assert.strictEqual(d.modelo, 'NF-e');
  assert.strictEqual(d.chave, '35261112345678000195550010000004211000004218');
  assert.strictEqual(d.emitente.nome, 'Empresa Exemplo & Filhos Ltda');
  assert.strictEqual(d.itens.length, 2);
  assert.strictEqual(d.itens[0].cClassTrib, '200003'); // zeros à esquerda preservados
  assert.strictEqual(d.itens[1].outros, 50);
  assert.deepStrictEqual(d.itens[1].tributos.cbs, 61.7);
  assert.strictEqual(d.totais.baseCalculo, 6950);
  assert.strictEqual(d.totais.ibsUf, 6.85);
  // a entrada passa na validação do simulador
  const n = normalizarNota(nota);
  assert.strictEqual(n.itens[1].baseCalculo, 6850);
  assert.strictEqual(n.uf, 'SP');
  assert.strictEqual(n.tipo, 'material');
});

test('lê NFS-e nacional (e os itens descritos pelo simulador em gItemPed)', () => {
  const xml = fs.readFileSync(path.join(__dirname, '..', '..', 'atualizador', 'amostras', 'nfse.xml'));
  const { documento: d, nota } = lerXml(xml);
  assert.strictEqual(d.modelo, 'NFS-e');
  assert.strictEqual(d.totais.cbs, 173.54);
  assert.strictEqual(d.aliquotas.cbs, 8.8);
  assert.strictEqual(d.itens.length, 3);
  assert.strictEqual(d.itens[1].desconto, 100);
  assert.strictEqual(nota.dataFatoGerador, '2027-03-10');
  assert.strictEqual(normalizarNota(nota).itens.length, 3);
});

test('recusa XML desconhecido, inválido ou com entidades', () => {
  assert.throws(() => lerXml('<foo/>'), ErroImportacao);
  assert.throws(() => lerXml('não é xml'), ErroImportacao);
  assert.throws(() => lerXml('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>'), ErroImportacao);
});

test('lê os campos do DANFSe oficial em PDF', async () => {
  const d = await lerDanfe(amostra('danfse.pdf'));
  assert.strictEqual(d.modelo, 'DANFSe');
  assert.strictEqual(d.emitente.doc, '12345678000195');
  assert.strictEqual(d.destinatario.doc, '98765432000198');
  assert.strictEqual(d.totais.cbs, 173.54);
  assert.strictEqual(d.totais.ibs, 1.98);
  assert.strictEqual(d.totais.baseCalculo, 2680);
  assert.strictEqual(d.aliquotas.cbs, 8.8);
  assert.strictEqual(d.aliquotas.ibsMun, 0.05);
  assert.strictEqual(d.cClassTrib, '000001');
  assert.ok(d.camposEncontrados >= 15);
});

test('recusa arquivo que não é PDF', async () => {
  await assert.rejects(() => lerDanfe(Buffer.from('oi')), ErroImportacao);
});

test('números no formato brasileiro', () => {
  assert.strictEqual(numeroBr('R$ 1.234,56'), 1234.56);
  assert.strictEqual(numeroBr('8,80%'), 8.8);
  assert.strictEqual(numeroBr('-'), null);
});

test('correções manuais do DANFE só aceitam campos conhecidos', () => {
  const d = aplicarCorrecoes({ totais: { cbs: 1 } }, { 'totais.cbs': '2,50', 'totais.hack': 9, 'emitente.doc': '12.345.678/0001-95', 'totais.ibs': null });
  assert.strictEqual(d.totais.cbs, 2.5);
  assert.strictEqual(d.totais.hack, undefined);
  assert.strictEqual(d.emitente.doc, '12345678000195');
  assert.deepStrictEqual(d.corrigidos.sort(), ['emitente.doc', 'totais.cbs', 'totais.ibs']);
  const limpo = limparDanfe({ modelo: '<script>', totais: { cbs: '3', x: 1 }, corrigidos: ['totais.cbs', 'y'] });
  assert.strictEqual(limpo.modelo, 'manual');
  assert.deepStrictEqual(limpo.totais, { cbs: 3 });
  assert.deepStrictEqual(limpo.corrigidos, ['totais.cbs']);
});

test('compara nota (XML), espelho e DANFE e aponta quem diverge', () => {
  const { documento } = lerXml(amostra('nfe.xml'));
  const espelho = {
    emitente: { cnpj: '12345678000195' }, destinatario: { cpfCnpj: '98765432000198' },
    totais: { valorBruto: 7100, desconto: 200, baseCalculo: 6950, cbs: 61.65, ibsUf: 6.85, ibsMun: 0, ibs: 6.85, impostoSeletivo: 0 },
    itens: [
      { numero: 1, cst: '200', cClassTrib: '200003', baseCalculo: 100, estado: 'CALCULADO', tributos: { cbs: 0, ibsUf: 0, ibsMun: 0, ibs: 0 },
        grupoOficial: { IBSCBS: { gIBSCBS: { gCBS: { pCBS: '0.9000' }, gIBSUF: { pIBSUF: '0.1000' }, gIBSMun: { pIBSMun: '0.0000' } } } } },
      { numero: 2, cst: '000', cClassTrib: '000001', baseCalculo: 6850, estado: 'CALCULADO', tributos: { cbs: 61.65, ibsUf: 6.85, ibsMun: 0, ibs: 6.85 } },
    ],
  };
  const danfe = { modelo: 'DANFE', totais: { cbs: 61.7, baseCalculo: 6950, valorNota: 6950 }, aliquotas: {}, emitente: {}, destinatario: {} };
  const c = comparar({ documento, espelho, danfe });
  const cbs = c.totais.find((l) => l.tag === 'vCBS');
  assert.strictEqual(cbs.situacao, 'divergente');
  assert.deepStrictEqual(cbs.diferentes, ['espelho']); // XML e DANFE dizem 61,70; o cálculo, 61,65
  assert.strictEqual(c.totais.find((l) => l.tag === 'vBCIBSCBS').situacao, 'igual');
  assert.strictEqual(c.totais.find((l) => l.tag === 'pCBS').situacao, 'igual'); // 0.9 = "0.9000"
  const item2 = c.itens.filter((l) => l.grupo.startsWith('Item 2'));
  assert.strictEqual(item2.find((l) => l.tag === 'vCBS').situacao, 'divergente');
  assert.strictEqual(item2.find((l) => l.tag === 'vBC').situacao, 'igual');
  assert.ok(c.resumo.divergencias >= 2);
});

test('compara só espelho e DANFE quando não há XML', () => {
  const c = comparar({ espelho: { totais: { cbs: 10, ibs: 1 }, itens: [] }, danfe: { totais: { cbs: 10, ibs: 2 } } });
  assert.strictEqual(c.fontes.nota, false);
  assert.strictEqual(c.totais.find((l) => l.tag === 'vIBS').situacao, 'divergente');
  assert.strictEqual(c.itens.length, 0);
});
