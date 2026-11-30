'use strict';

// Criação em Massa: um arquivo ZIP com vários XMLs (NF-e / NFS-e) e, opcionalmente, os PDFs
// dos DANFEs/DANFSes. Cada XML vira uma nota calculada e salva na conta de quem enviou, com o
// XML e o DANFE guardados junto, como na importação de um documento só (ver importacao.js).
//
// O DANFE é ligado ao XML pela chave de acesso lida no PDF; sem chave, pelo nome do arquivo
// (nota-123.xml + nota-123.pdf); se sobrar exatamente um XML e um PDF sem par, os dois se juntam.

const { unzipSync } = require('fflate');
const importacao = require('./importacao');

const { ErroImportacao } = importacao;

const MAX_ZIP = 50 * 1024 * 1024;
const MAX_ARQUIVOS = 300;
const MAX_POR_ARQUIVO = 10 * 1024 * 1024;
const MAX_DESCOMPACTADO = 200 * 1024 * 1024;

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const nomeBase = (n) => n.split('/').pop();
const raiz = (n) => nomeBase(n).replace(/\.[^.]+$/, '').toLowerCase();
/** "NFe-123_danfe" e "nfe_123" → "123": tira palavras de tipo de documento e separadores. */
const raizSemTipo = (n) => raiz(n).replace(/(danfse|danfe|nfse|nfe|nota|xml|pdf|procnfe|-nfe)/g, '').replace(/[^a-z0-9]/g, '');

/**
 * Abre o ZIP e separa XMLs e PDFs. Pastas dentro do ZIP são aceitas; o resto é ignorado.
 * @returns {{ xmls: {nome, conteudo}[], pdfs: {nome, conteudo}[], ignorados: {nome, motivo}[] }}
 */
function abrirZip(buffer) {
  if (!buffer || !buffer.length) throw new ErroImportacao('Envie o arquivo ZIP.', 400);
  if (buffer.length > MAX_ZIP) throw new ErroImportacao('O ZIP passa de 50 MB.', 413);
  if (buffer.subarray(0, 2).toString('latin1') !== 'PK') throw new ErroImportacao('O arquivo não é um ZIP.', 400);

  const ignorados = [];
  let quantidade = 0;
  let total = 0;
  let arquivos;
  try {
    arquivos = unzipSync(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.length), {
      filter: (f) => {
        const nome = f.name;
        if (nome.endsWith('/')) return false; // pasta
        if (/(^|\/)(__MACOSX|\.)/.test(nome)) return false; // lixo do macOS e arquivos ocultos
        if (!/\.(xml|pdf)$/i.test(nome)) { ignorados.push({ nome, motivo: 'não é XML nem PDF' }); return false; }
        if (f.originalSize > MAX_POR_ARQUIVO) { ignorados.push({ nome, motivo: 'passa de 10 MB' }); return false; }
        quantidade += 1;
        total += f.originalSize;
        if (quantidade > MAX_ARQUIVOS) throw new ErroImportacao(`O ZIP tem mais de ${MAX_ARQUIVOS} XMLs/PDFs. Divida em lotes menores.`, 413);
        if (total > MAX_DESCOMPACTADO) throw new ErroImportacao('O conteúdo do ZIP passa de 200 MB descompactado. Divida em lotes menores.', 413);
        return true;
      },
    });
  } catch (e) {
    if (e instanceof ErroImportacao) throw e;
    throw new ErroImportacao(`Não foi possível abrir o ZIP: ${e.message}`, 400);
  }

  const xmls = [];
  const pdfs = [];
  for (const [nome, dados] of Object.entries(arquivos)) {
    const conteudo = Buffer.from(dados.buffer, dados.byteOffset, dados.length);
    if (conteudo.length > MAX_POR_ARQUIVO) { ignorados.push({ nome, motivo: 'passa de 10 MB' }); continue; }
    (/\.xml$/i.test(nome) ? xmls : pdfs).push({ nome, conteudo });
  }
  const ordem = (a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true });
  xmls.sort(ordem);
  pdfs.sort(ordem);
  if (!xmls.length) throw new ErroImportacao('O ZIP não tem nenhum arquivo XML de nota.', 422);
  return { xmls, pdfs, ignorados };
}

/**
 * Lê os XMLs e os PDFs e forma os pares XML + DANFE.
 * @param {(fase: object) => void} [aoLer] chamado a cada arquivo lido (progresso)
 * @returns {Promise<{ grupos: object[], pdfsSoltos: object[] }>}
 */
async function parear({ xmls, pdfs }, aoLer = () => {}) {
  const grupos = xmls.map((x) => {
    try {
      const lido = importacao.lerXml(x.conteudo);
      return { xml: x, lido, chave: soDigitos(lido.documento.chave) || null, pdf: null };
    } catch (e) {
      return { xml: x, erro: e.message, chave: null, pdf: null };
    }
  });
  const lidos = [];
  for (const p of pdfs) {
    aoLer({ arquivo: p.nome });
    try {
      lidos.push({ ...p, danfe: await importacao.lerDanfe(p.conteudo) });
    } catch (e) {
      lidos.push({ ...p, erro: e.message });
    }
  }
  const livres = new Set(lidos);
  const ligar = (g, p, como) => { g.pdf = p; g.ligadoPor = como; livres.delete(p); };

  // 1) pela chave de acesso (a chave do DANFE contém a do XML ou vice-versa: NFS-e tem 50 dígitos)
  for (const g of grupos) {
    if (!g.chave) continue;
    const p = [...livres].find((x) => {
      const c = soDigitos(x.danfe?.chave);
      return c && (c === g.chave || c.includes(g.chave) || g.chave.includes(c));
    });
    if (p) ligar(g, p, 'chave');
  }
  // 2) pelo nome do arquivo (mesmo nome, mesmo nome sem "nfe"/"danfe", ou o nome do PDF contém a chave)
  for (const g of grupos.filter((x) => !x.pdf)) {
    const r = raiz(g.xml.nome);
    const rs = raizSemTipo(g.xml.nome);
    const p = [...livres].find((x) => raiz(x.nome) === r)
      || (rs && [...livres].find((x) => raizSemTipo(x.nome) === rs))
      || (g.chave && [...livres].find((x) => soDigitos(nomeBase(x.nome)).includes(g.chave)));
    if (p) ligar(g, p, 'nome');
  }
  // 3) sobrou um de cada (e as chaves, se lidas nos dois, não se contradizem)
  const semPar = grupos.filter((x) => !x.pdf && !x.erro);
  const unico = [...livres][0];
  if (semPar.length === 1 && livres.size === 1 && !unico.erro && !(semPar[0].chave && soDigitos(unico.danfe?.chave))) {
    ligar(semPar[0], unico, 'único');
  }

  return { grupos, pdfsSoltos: [...livres] };
}

/**
 * Cria e salva a nota de um grupo XML (+ DANFE). Nunca lança: devolve a linha do resumo.
 * `dep` traz as funções do servidor (para testar sem banco nem calculadora).
 */
async function importarGrupo(usuarioId, g, dep) {
  const linha = {
    xml: g.xml.nome,
    danfe: g.pdf?.nome || null,
    ligadoPor: g.ligadoPor || null,
    situacao: 'erro',
    avisos: [],
  };
  if (g.erro) return { ...linha, erro: `XML: ${g.erro}` };
  const { documento, nota: entrada, avisos } = g.lido;
  Object.assign(linha, { modelo: documento.modelo, numeroDocumento: documento.numero, chave: documento.chave, avisos: [...avisos] });
  if (g.pdf?.erro) linha.avisos.push(`O PDF ${nomeBase(g.pdf.nome)} não foi lido: ${g.pdf.erro}`);
  if (g.pdf?.danfe?.avisos?.length) linha.avisos.push(...g.pdf.danfe.avisos.map((a) => `DANFE: ${a}`));
  try {
    const nota = dep.normalizarNota(entrada);
    const id = dep.novoId();
    const calc = await dep.calcular(nota, id);
    await dep.repo.salvar(usuarioId, id, nota, calc);
    await dep.repo.salvarXmlOrigem(usuarioId, id, g.xml.conteudo.toString('utf8'), documento);
    if (g.pdf && !g.pdf.erro) {
      await dep.repo.salvarDanfe(usuarioId, id, { pdf: g.pdf.conteudo, nomeArquivo: limparNome(g.pdf.nome), dados: g.pdf.danfe });
    }
    const salva = await dep.repo.buscar(usuarioId, id);
    const comp = dep.comparar({ documento: salva.documentoOrigem, espelho: salva, danfe: salva.danfe });
    Object.assign(linha, {
      notaId: id,
      numero: salva.numero,
      situacaoCalculo: salva.situacao,
      totais: { baseCalculo: salva.totais?.baseCalculo ?? null, tributos: salva.totais?.tributos ?? null },
      divergencias: comp.resumo.divergencias,
      comparados: comp.resumo.comparados,
      situacao: comp.resumo.divergencias ? 'divergente' : 'ok',
    });
    if (calc.avisos?.length) linha.avisos.push(...calc.avisos.map((a) => (typeof a === 'string' ? a : a.mensagem || JSON.stringify(a))));
    return linha;
  } catch (e) {
    const detalhes = Array.isArray(e.erros) ? e.erros.map((x) => `${x.campo}: ${x.mensagem}`) : [];
    return { ...linha, erro: e.message, detalhes };
  }
}

function limparNome(nome) {
  return nomeBase(nome).replace(/[^\w.\- ]/g, '').slice(0, 120) || null;
}

function resumir(linhas) {
  return {
    arquivos: linhas.length,
    criadas: linhas.filter((l) => l.notaId).length,
    ok: linhas.filter((l) => l.situacao === 'ok').length,
    divergentes: linhas.filter((l) => l.situacao === 'divergente').length,
    erros: linhas.filter((l) => l.situacao === 'erro').length,
    comDanfe: linhas.filter((l) => l.notaId && l.danfe).length,
  };
}

module.exports = { abrirZip, parear, importarGrupo, resumir, MAX_ZIP, MAX_ARQUIVOS };
