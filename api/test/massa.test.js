'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { zipSync, strToU8 } = require('fflate');
const massa = require('../src/massa');
const { comparar } = require('../src/comparacao');
const { normalizarNota } = require('../src/simulacao');
const { ErroImportacao } = require('../src/importacao');

const amostra = (...p) => new Uint8Array(fs.readFileSync(path.join(__dirname, ...p)));
const nfe = amostra('amostras', 'nfe.xml');
const nfse = amostra('..', '..', 'atualizador', 'amostras', 'nfse.xml');
const danfse = amostra('amostras', 'danfse.pdf');
const zip = (arquivos) => Buffer.from(zipSync(arquivos));

test('abre o ZIP, separa XML e PDF (com pastas) e ignora o resto', () => {
  const z = massa.abrirZip(zip({
    'lote/nfe-421.xml': nfe, 'lote/servico.xml': nfse, 'lote/danfse-qualquer.pdf': danfse,
    'leia-me.txt': strToU8('oi'), '__MACOSX/lote/._nfe-421.xml': strToU8('x'),
  }));
  assert.deepStrictEqual(z.xmls.map((x) => x.nome), ['lote/nfe-421.xml', 'lote/servico.xml']);
  assert.deepStrictEqual(z.pdfs.map((x) => x.nome), ['lote/danfse-qualquer.pdf']);
  assert.deepStrictEqual(z.ignorados, [{ nome: 'leia-me.txt', motivo: 'não é XML nem PDF' }]);
});

test('recusa arquivo que não é ZIP e ZIP sem XML', () => {
  assert.throws(() => massa.abrirZip(Buffer.from('%PDF-1.4')), ErroImportacao);
  assert.throws(() => massa.abrirZip(zip({ 'a.pdf': danfse })), /nenhum arquivo XML/);
});

test('liga o DANFSe ao XML pela chave, mesmo com nomes diferentes', async () => {
  const z = massa.abrirZip(zip({ 'a.xml': nfe, 'b.xml': nfse, 'qualquer.pdf': danfse }));
  const { grupos, pdfsSoltos } = await massa.parear(z);
  assert.strictEqual(grupos[0].pdf, null);
  assert.strictEqual(grupos[1].pdf.nome, 'qualquer.pdf');
  assert.strictEqual(grupos[1].ligadoPor, 'chave');
  assert.strictEqual(pdfsSoltos.length, 0);
});

test('liga pelo nome do arquivo quando o PDF não tem chave e aponta PDFs sem XML', async () => {
  const semTexto = new Uint8Array(Buffer.from('não é pdf'));
  const z = massa.abrirZip(zip({ 'NFe-421.xml': nfe, 'danfe_421.pdf': semTexto, 'outro.pdf': semTexto, 'x.xml': nfse }));
  const { grupos, pdfsSoltos } = await massa.parear(z);
  const g = grupos.find((x) => x.xml.nome === 'NFe-421.xml');
  assert.strictEqual(g.pdf.nome, 'danfe_421.pdf');
  assert.strictEqual(g.ligadoPor, 'nome');
  assert.deepStrictEqual(pdfsSoltos.map((p) => p.nome), ['outro.pdf']);
  assert.match(pdfsSoltos[0].erro, /não é um PDF/);
});

test('cria a nota de cada XML na conta de quem enviou e resume ok / divergências / erro', async () => {
  const salvas = new Map();
  let n = 0;
  const repo = {
    salvar: async (u, id, nota, calc) => salvas.set(id, { usuario: u, id, numero: salvas.size + 1, ...nota, situacao: calc.situacao, totais: calc.totais, itens: calc.itens }),
    salvarXmlOrigem: async (u, id, xml, documento) => { salvas.get(id).documentoOrigem = documento; },
    salvarDanfe: async (u, id, { dados }) => { salvas.get(id).danfe = dados; },
    buscar: async (u, id) => (salvas.get(id)?.usuario === u ? salvas.get(id) : null),
  };
  // Cálculo falso: devolve exatamente os valores do XML, menos a CBS do 2º item (divergência)
  const calcular = async (nota) => ({
    situacao: 'calculada', avisos: [],
    totais: { baseCalculo: 1, tributos: 2 },
    itens: nota.itens.map((it, i) => ({ ...it, estado: 'CALCULADO', tributos: { cbs: i === 1 ? 0 : null } })),
  });
  const dep = { normalizarNota, calcular, comparar, repo, novoId: () => `id-${(n += 1)}` };
  const z = massa.abrirZip(zip({ '1.xml': nfe, '2.xml': strToU8('<a/>'), '3.xml': nfse, '3.pdf': danfse }));
  const { grupos } = await massa.parear(z);
  const linhas = [];
  for (const g of grupos) linhas.push(await massa.importarGrupo('usuario-1', g, dep));

  assert.strictEqual(linhas[0].situacao, 'divergente');
  assert.strictEqual(linhas[0].notaId, 'id-1');
  assert.ok(linhas[0].divergencias > 0);
  assert.strictEqual(linhas[1].situacao, 'erro');
  assert.match(linhas[1].erro, /XML não reconhecido/);
  assert.strictEqual(linhas[2].danfe, '3.pdf');
  assert.strictEqual(salvas.get(linhas[2].notaId).danfe.modelo, 'DANFSe');
  assert.ok([...salvas.values()].every((s) => s.usuario === 'usuario-1'));
  const r = massa.resumir(linhas);
  assert.strictEqual(r.arquivos, 3);
  assert.strictEqual(r.criadas, 2);
  assert.strictEqual(r.erros, 1);
  assert.strictEqual(r.comDanfe, 1);
});
