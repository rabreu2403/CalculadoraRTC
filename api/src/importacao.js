'use strict';

// Importação de documentos gerados fora do simulador:
//   * XML de NF-e (modelo 55, com os grupos IBSCBS da Reforma) ou de NFS-e nacional (NFSe/DPS):
//     vira (1) a entrada que preenche a tela "Nova nota" e (2) o "documento" com os valores
//     que o emissor informou em cada tag, para comparar com o que a calculadora oficial calcula.
//   * PDF de DANFE / DANFSe: o texto é lido (sem OCR) e os campos são localizados pelo rótulo
//     impresso logo acima de cada valor. É uma leitura de melhor esforço: o resultado diz
//     quais campos foram achados e pode ser corrigido à mão.

const { XMLParser } = require('fast-xml-parser');
const { fatorTransicao } = require('./tributos-transicao');

class ErroImportacao extends Error {
  constructor(mensagem, status = 422) {
    super(mensagem);
    this.status = status;
  }
}

const CODIGO_UF = {
  11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO', 21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN',
  25: 'PB', 26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA', 31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC',
  43: 'RS', 50: 'MS', 51: 'MT', 52: 'GO', 53: 'DF',
};

const soDigitos = (v) => (v === undefined || v === null ? '' : String(v).replace(/\D/g, ''));
const numero = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
};
const texto = (v) => {
  if (v === undefined || v === null) return null;
  if (typeof v === 'object') return v['#text'] !== undefined ? String(v['#text']).trim() : null;
  const s = String(v).trim();
  return s === '' ? null : s;
};
const lista = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const arred2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;

/** Procura, em profundidade, o primeiro valor da tag `nome` dentro de `obj`. */
function achar(obj, nome) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, nome)) return obj[nome];
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('@_')) continue;
    for (const filho of lista(v)) {
      const r = achar(filho, nome);
      if (r !== undefined) return r;
    }
  }
  return undefined;
}
const acharNum = (obj, nome) => numero(texto(achar(obj, nome)));
const acharTxt = (obj, nome) => texto(achar(obj, nome));

function documentoPessoa(o) {
  if (!o) return { doc: null, nome: null };
  const doc = soDigitos(texto(o.CNPJ) || texto(o.CPF) || texto(o.NIF) || '') || null;
  return { doc, nome: texto(o.xNome) };
}

// ------------------------------------------------------------------ XML

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false, // números ficam como texto: zeros à esquerda (NCM, CST, cClassTrib) se preservam
  trimValues: true,
  processEntities: true,
});

/**
 * Lê um XML de NF-e ou NFS-e. Devolve { documento, nota, avisos }.
 * `nota` está no formato de entrada da API (/api/simular), pronta para a tela.
 */
function lerXml(conteudo) {
  const xml = Buffer.isBuffer(conteudo) ? conteudo.toString('utf8') : String(conteudo || '');
  if (!xml.trim().startsWith('<')) throw new ErroImportacao('O arquivo não parece ser um XML.', 400);
  if (/<!ENTITY/i.test(xml)) throw new ErroImportacao('XML com declarações de entidade não é aceito.', 400);
  let arvore;
  try {
    arvore = parser.parse(xml);
  } catch (e) {
    throw new ErroImportacao(`XML inválido: ${e.message}`, 400);
  }
  const infNFe = achar(arvore, 'infNFe');
  if (infNFe) return lerNfe(lista(infNFe)[0]);
  const infNFSe = achar(arvore, 'infNFSe');
  if (infNFSe) return lerNfse(lista(infNFSe)[0]);
  const infDPS = achar(arvore, 'infDPS');
  if (infDPS) return lerNfse(null, lista(infDPS)[0]);
  throw new ErroImportacao('XML não reconhecido: esperado NF-e (infNFe) ou NFS-e nacional (infNFSe / infDPS).');
}

function lerNfe(inf) {
  const avisos = [];
  const ide = inf.ide || {};
  const emit = inf.emit || {};
  const dest = inf.dest || {};
  const chave = soDigitos(inf['@_Id']) || null;
  const crt = texto(emit.CRT);
  const simples = ['1', '2', '4'].includes(crt);
  const uf = texto(emit.enderEmit?.UF) || CODIGO_UF[Number(texto(ide.cUF))] || null;
  const municipio = texto(ide.cMunFG) || texto(emit.enderEmit?.cMun);
  const dhEmi = texto(ide.dhEmi) || texto(ide.dEmi);
  const modelo = texto(ide.mod);
  if (modelo && modelo !== '55') avisos.push(`Documento modelo ${modelo}: o simulador trata como NF-e de material (modelo 55).`);

  const itens = lista(inf.det).map((det, i) => {
    const prod = det.prod || {};
    const imp = det.imposto || {};
    const ibscbs = imp.IBSCBS;
    const g = ibscbs ? (achar(ibscbs, 'gIBSCBS') || ibscbs) : null;
    const outros = (numero(texto(prod.vFrete)) || 0) + (numero(texto(prod.vSeg)) || 0) + (numero(texto(prod.vOutro)) || 0);
    return {
      numero: Number(det['@_nItem']) || i + 1,
      descricao: texto(prod.xProd),
      ncm: soDigitos(texto(prod.NCM)) || null,
      cst: ibscbs ? texto(ibscbs.CST) : null,
      cClassTrib: ibscbs ? texto(ibscbs.cClassTrib) : null,
      quantidade: numero(texto(prod.qCom)) ?? numero(texto(prod.qTrib)),
      unidade: texto(prod.uCom) || texto(prod.uTrib),
      valorUnitario: numero(texto(prod.vUnCom)) ?? numero(texto(prod.vUnTrib)),
      valorBruto: numero(texto(prod.vProd)),
      desconto: numero(texto(prod.vDesc)) || 0,
      outros: arred2(outros),
      // ICMS do XML (já reduzido na transição); XML sem pICMS = sem ICMS destacado.
      aliquotaAplicada: imp.ICMS ? (acharNum(imp.ICMS, 'pICMS') ?? 0) : 0,
      tributos: {
        baseCalculo: g ? acharNum(g, 'vBC') : null,
        pCBS: g ? acharNum(g, 'pCBS') : null,
        pIBSUF: g ? acharNum(g, 'pIBSUF') : null,
        pIBSMun: g ? acharNum(g, 'pIBSMun') : null,
        cbs: g ? acharNum(g, 'vCBS') : null,
        ibsUf: g ? acharNum(g, 'vIBSUF') : null,
        ibsMun: g ? acharNum(g, 'vIBSMun') : null,
        ibs: g ? acharNum(g, 'vIBS') : null,
        impostoSeletivo: imp.IS ? acharNum(imp.IS, 'vIS') : null,
      },
    };
  });
  if (!itens.length) throw new ErroImportacao('A NF-e não tem itens (det).');
  const semIbscbs = itens.filter((it) => it.cClassTrib === null).length;
  if (semIbscbs) {
    avisos.push(`${semIbscbs} item(ns) sem o grupo IBSCBS no XML: preencha o cClassTrib na tela; não há valores do XML para comparar nesses itens.`);
  }

  const tot = inf.total || {};
  const icms = tot.ICMSTot || {};
  const ibsTot = tot.IBSCBSTot;
  const totais = {
    valorBruto: numero(texto(icms.vProd)),
    desconto: numero(texto(icms.vDesc)),
    baseCalculo: ibsTot ? acharNum(ibsTot, 'vBCIBSCBS') : null,
    cbs: ibsTot ? acharNum(ibsTot.gCBS || ibsTot, 'vCBS') : null,
    ibsUf: ibsTot ? acharNum(ibsTot.gIBS || ibsTot, 'vIBSUF') : null,
    ibsMun: ibsTot ? acharNum(ibsTot.gIBS || ibsTot, 'vIBSMun') : null,
    ibs: ibsTot ? acharNum(ibsTot.gIBS || ibsTot, 'vIBS') : null,
    impostoSeletivo: tot.ISTot ? acharNum(tot.ISTot, 'vIS') : null,
    valorNota: numero(texto(tot.vNFTot)) ?? numero(texto(icms.vNF)),
  };
  if (!ibsTot) avisos.push('O XML não tem o grupo de totais IBSCBSTot: só os valores por item serão comparados.');

  const documento = {
    modelo: 'NF-e',
    tipo: 'material',
    regime: simples ? 'simples' : 'regular',
    chave,
    numero: texto(ide.nNF),
    serie: texto(ide.serie),
    dataEmissao: dhEmi,
    uf,
    municipio: municipio ? Number(municipio) : null,
    emitente: documentoPessoa(emit),
    destinatario: documentoPessoa(dest),
    crt,
    totais,
    aliquotas: aliquotasDoPrimeiro(itens),
    itens,
  };
  return { documento, nota: entradaDaNota(documento), avisos };
}

function lerNfse(infNFSe, infDPSDireto) {
  const avisos = [];
  const infDPS = infDPSDireto || lista(achar(infNFSe, 'infDPS'))[0] || {};
  const prest = infDPS.prest || {};
  const toma = infDPS.toma || {};
  const emit = infNFSe?.emit || {};
  const serv = infDPS.serv || {};
  const valoresDps = infDPS.valores || {};
  const ibscbsDps = infDPS.IBSCBS || {};
  const ibscbsNota = infNFSe?.IBSCBS || null;
  const opSimpNac = texto(prest.regTrib?.opSimpNac);
  const simples = ['2', '3'].includes(opSimpNac);
  const municipio = texto(ibscbsNota?.cLocalidadeIncid) || texto(infNFSe?.cLocIncid)
    || texto(serv.locPrest?.cLocPrestacao) || texto(infDPS.cLocEmi) || texto(emit.enderNac?.cMun);
  const uf = texto(ibscbsNota?.uf) || texto(emit.enderNac?.UF) || CODIGO_UF[Number(String(municipio || '').slice(0, 2))] || null;

  const vServ = acharNum(valoresDps.vServPrest, 'vServ') ?? acharNum(valoresDps, 'vServ');
  const vDesc = acharNum(valoresDps.vDescCondIncond, 'vDescIncond') || 0;
  const valoresNota = ibscbsNota?.valores || {};
  const totCIBS = ibscbsNota?.totCIBS || {};
  const tribDps = achar(ibscbsDps, 'gIBSCBS') || {};
  // Alíquota do ISS aplicada (já reduzida na transição): na DPS (tribMun/pAliq) ou na NFS-e (valores/pAliqAplic).
  // Sem alíquota no XML = sem ISS destacado.
  const pIss = acharNum(valoresDps.trib?.tribMun, 'pAliq') ?? acharNum(infNFSe?.valores, 'pAliqAplic') ?? 0;

  const tributos = {
    baseCalculo: ibscbsNota ? acharNum(valoresNota, 'vBC') : null,
    pCBS: ibscbsNota ? acharNum(valoresNota, 'pCBS') : null,
    pIBSUF: ibscbsNota ? acharNum(valoresNota, 'pIBSUF') : null,
    pIBSMun: ibscbsNota ? acharNum(valoresNota, 'pIBSMun') : null,
    cbs: ibscbsNota ? acharNum(totCIBS.gCBS || totCIBS, 'vCBS') : null,
    ibsUf: ibscbsNota ? acharNum(totCIBS.gIBS || totCIBS, 'vIBSUF') : null,
    ibsMun: ibscbsNota ? acharNum(totCIBS.gIBS || totCIBS, 'vIBSMun') : null,
    ibs: ibscbsNota ? (acharNum(totCIBS.gIBS || totCIBS, 'vIBSTot') ?? acharNum(totCIBS, 'vIBS')) : null,
    impostoSeletivo: null,
  };
  if (!ibscbsNota) avisos.push('O XML é só a DPS (sem o grupo IBSCBS calculado da NFS-e): não há valores de CBS/IBS para comparar.');

  // A NFS-e nacional descreve um serviço por documento.
  const item = {
    numero: 1,
    descricao: texto(serv.cServ?.xDescServ) || 'Serviço',
    nbs: soDigitos(texto(serv.cServ?.cNBS)) || null,
    cst: texto(tribDps.CST),
    cClassTrib: texto(tribDps.cClassTrib),
    quantidade: 1,
    unidade: 'UN',
    valorUnitario: vServ,
    valorBruto: vServ,
    desconto: vDesc,
    outros: 0,
    aliquotaAplicada: pIss,
    tributos,
  };
  const pedidos = lista(achar(serv.infoCompl, 'gItemPed')).map((g) => texto(g.xItemPed) || '');
  // NFS-e gerada por este simulador: cada item vem descrito em <gItemPed> num formato conhecido.
  const doSimulador = pedidos.length > 1 ? pedidos.map(itemDoSimulador) : [];
  let itens = [item];
  if (doSimulador.length && doSimulador.every(Boolean)) {
    itens = doSimulador.map((it) => ({ ...it, cst: it.cClassTrib.slice(0, 3), aliquotaAplicada: it.tributos.iss ? pIss : 0 }));
    if (item.cst) itens.forEach((it) => { if (it.cClassTrib === item.cClassTrib) it.cst = item.cst; });
    avisos.push(`NFS-e com ${itens.length} itens descritos em infoCompl (gItemPed): os itens foram importados um a um.`);
  } else if (pedidos.length > 1) {
    avisos.push(`A NFS-e lista ${pedidos.length} itens em infoCompl; o valor do serviço foi importado como um único item, como no XML.`);
  }

  const documento = {
    modelo: 'NFS-e',
    tipo: 'servico',
    regime: simples ? 'simples' : 'regular',
    chave: soDigitos(infNFSe?.['@_Id']) || null,
    numero: texto(infNFSe?.nNFSe) || texto(infDPS.nDPS),
    serie: texto(infDPS.serie),
    dataEmissao: texto(infDPS.dhEmi) || texto(infDPS.dCompet),
    competencia: texto(infDPS.dCompet),
    uf,
    municipio: municipio ? Number(municipio) : null,
    emitente: { doc: documentoPessoa(prest).doc || documentoPessoa(emit).doc, nome: texto(emit.xNome) || texto(prest.xNome) },
    destinatario: documentoPessoa(toma),
    totais: {
      valorBruto: vServ,
      desconto: vDesc,
      baseCalculo: tributos.baseCalculo,
      cbs: tributos.cbs,
      ibsUf: tributos.ibsUf,
      ibsMun: tributos.ibsMun,
      ibs: tributos.ibs,
      impostoSeletivo: null,
      valorNota: acharNum(totCIBS, 'vTotNF') ?? (vServ !== null ? arred2(vServ - vDesc) : null),
    },
    aliquotas: { cbs: tributos.pCBS, ibsUf: tributos.pIBSUF, ibsMun: tributos.pIBSMun },
    itens,
  };
  return { documento, nota: entradaDaNota(documento), avisos };
}

// "1) Suporte em TI | NBS 115013000 | cClassTrib 000001 | 10 x 150.00 = 1500.00 | Base IBS/CBS 1425.00 | CBS 132.00 IBS 1.50 ISS 75.00"
// (notas antigas não têm "Base IBS/CBS" nem "ISS": lá a base era o próprio valor)
const ITEM_PED = /^(\d+)\) (.*) \| NBS (\d{9}|-) \| cClassTrib (\d{6}) \| ([\d.]+) x ([\d.]+) = (-?[\d.]+)(?: \| Base IBS\/CBS (-?[\d.]+))? \| CBS ([\d.]+) IBS ([\d.]+)(?: ISS ([\d.]+))?$/;
function itemDoSimulador(linha) {
  const m = String(linha).match(ITEM_PED);
  if (!m) return null;
  const quantidade = Number(m[5]);
  const valorUnitario = Number(m[6]);
  const base = Number(m[7]);
  const baseIbsCbs = m[8] === undefined ? base : Number(m[8]);
  const bruto = arred2(quantidade * valorUnitario);
  return {
    numero: Number(m[1]),
    descricao: m[2],
    nbs: m[3] === '-' ? null : m[3],
    cClassTrib: m[4],
    quantidade,
    unidade: 'UN',
    valorUnitario,
    valorBruto: bruto,
    desconto: bruto > base ? arred2(bruto - base) : 0,
    outros: base > bruto ? arred2(base - bruto) : 0,
    tributos: {
      baseCalculo: baseIbsCbs, pCBS: null, pIBSUF: null, pIBSMun: null,
      cbs: Number(m[9]), ibsUf: null, ibsMun: null, ibs: Number(m[10]), impostoSeletivo: null,
      iss: m[11] === undefined ? null : Number(m[11]),
    },
  };
}

function aliquotasDoPrimeiro(itens) {
  const t = itens.find((i) => i.tributos.pCBS !== null)?.tributos || {};
  return { cbs: t.pCBS ?? null, ibsUf: t.pIBSUF ?? null, ibsMun: t.pIBSMun ?? null };
}

/** Converte o documento importado na entrada da API (mesmo formato de /api/simular). */
function entradaDaNota(d) {
  const emitDoc = d.emitente.doc || '';
  const data = d.competencia || (d.dataEmissao ? d.dataEmissao.slice(0, 10) : null);
  // O XML traz a alíquota de ICMS/ISS já reduzida na transição; a nota guarda a fixada pela UF/município.
  const fator = fatorTransicao(data ? Number(String(data).slice(0, 4)) : null);
  const nominal = (p) => (p === null || p === undefined || !fator ? undefined : Math.round((p / fator) * 10000) / 10000);
  return {
    tipo: d.tipo,
    regime: d.regime,
    dataFatoGerador: data,
    uf: d.uf,
    municipio: d.municipio,
    emitente: { [emitDoc.length === 11 ? 'cpf' : 'cnpj']: emitDoc || undefined, nome: d.emitente.nome || undefined },
    destinatario: { cpfCnpj: d.destinatario.doc || undefined, nome: d.destinatario.nome || undefined },
    aliquotas: { cbs: d.aliquotas.cbs, ibsUf: d.aliquotas.ibsUf, ibsMun: d.aliquotas.ibsMun },
    simples: d.crt ? { crt: d.crt === '3' ? '1' : d.crt } : undefined,
    observacoes: `Importada do XML ${d.modelo}${d.numero ? ` nº ${d.numero}` : ''}${d.chave ? ` (chave ${d.chave})` : ''}`,
    itens: d.itens.map((it) => ({
      descricao: it.descricao,
      [d.tipo === 'servico' ? 'nbs' : 'ncm']: d.tipo === 'servico' ? it.nbs : it.ncm,
      cClassTrib: it.cClassTrib || '',
      cst: it.cst || undefined,
      quantidade: it.quantidade ?? 1,
      unidade: it.unidade || 'UN',
      valorUnitario: it.valorUnitario ?? it.valorBruto ?? 0,
      desconto: it.desconto || 0,
      outros: it.outros || 0,
      [d.tipo === 'servico' ? 'aliquotaIss' : 'aliquotaIcms']: nominal(it.aliquotaAplicada),
    })),
  };
}

// ------------------------------------------------------------------ DANFE / DANFSe (PDF)

const MAX_PDF = 10 * 1024 * 1024;

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** "R$ 1.234,56" → 1234.56 ; "8,80%" → 8.8 ; "-" → null */
function numeroBr(s) {
  const m = String(s || '').match(/-?\d{1,3}(?:\.\d{3})*(?:,\d+)|-?\d+(?:,\d+)?|-?\d+\.\d+/);
  if (!m) return null;
  let v = m[0];
  v = v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Rótulos procurados (sem acento, maiúsculos). O valor é o texto logo abaixo do rótulo, na mesma coluna.
// `parte` separa valores combinados ("0,05% / 0,05%" → [0] e [1]).
const CAMPOS_DANFE = [
  { campo: 'chave', rotulos: [/^CHAVE DE ACESSO( DA NFS-?E)?$/, /^CHAVE DE ACESSO/], tipo: 'chave' },
  { campo: 'numero', rotulos: [/^NUMERO DA NFS-?E$/, /^N[º°O.]? ?NF-?E$/, /^NUMERO$/] },
  { campo: 'dataEmissao', rotulos: [/^DATA E HORA DA EMISSAO DA NFS-?E$/, /^DATA (DA|DE) EMISSAO$/] },
  { campo: 'emitente.doc', rotulos: [/^CNPJ \/ CPF \/ NIF$/], ordem: 0, tipo: 'doc' },
  { campo: 'destinatario.doc', rotulos: [/^CNPJ \/ CPF \/ NIF$/], ordem: 1, tipo: 'doc' },
  { campo: 'emitente.nome', rotulos: [/^NOME \/ NOME EMPRESARIAL$/], ordem: 0, tipo: 'texto' },
  { campo: 'destinatario.nome', rotulos: [/^NOME \/ NOME EMPRESARIAL$/, /^NOME ?\/ ?RAZAO SOCIAL$/], ordem: 1, tipo: 'texto' },
  { campo: 'cstClass', rotulos: [/^CST \/ CCLASSTRIB$/], tipo: 'texto' },
  { campo: 'totais.valorBruto', rotulos: [/^VALOR DA OPERACAO \/ SERVICO$/, /^VALOR DO SERVICO$/, /^V(ALOR)?\.? TOTAL DOS PRODUTOS$/] },
  { campo: 'totais.desconto', rotulos: [/^DESCONTO INCONDICIONADO$/, /^(V\. |VALOR DO )?DESCONTO$/], ultimo: true },
  { campo: 'totais.baseCalculo', rotulos: [/^BASE DE CALCULO APOS EXCLUSOES E REDUCOES$/, /^(V\.? )?B(ASE DE )?C(ALC)?\.?( DO)? IBS ?\/ ?CBS$/, /^BASE DE CALCULO (DO )?IBS\/?CBS$/] },
  { campo: 'aliquotas.ibsUf', rotulos: [/^ALIQUOTA IBS UF \/ IBS MUN$/], parte: 0 },
  { campo: 'aliquotas.ibsMun', rotulos: [/^ALIQUOTA IBS UF \/ IBS MUN$/], parte: 1 },
  { campo: 'aliquotas.cbs', rotulos: [/^ALIQUOTA - CBS$/, /^ALIQ(UOTA|\.)? CBS$/] },
  { campo: 'totais.ibsMun', rotulos: [/^VALOR APURADO MUNICIPAL - IBS$/, /^(V(ALOR)?\.? )?(TOTAL )?IBS MUN(ICIPAL)?$/] },
  { campo: 'totais.ibsUf', rotulos: [/^VALOR APURADO ESTADUAL - IBS$/, /^(V(ALOR)?\.? )?(TOTAL )?IBS (UF|ESTADUAL)$/] },
  { campo: 'totais.ibs', rotulos: [/^VALOR TOTAL APURADO - IBS$/, /^(V(ALOR)?\.? )?TOT(AL|\.)? (DO )?IBS$/] },
  { campo: 'totais.cbs', rotulos: [/^VALOR TOTAL APURADO - CBS$/, /^(V(ALOR)?\.? )?TOT(AL|\.)? (DA |DO )?CBS$/] },
  { campo: 'totais.impostoSeletivo', rotulos: [/^(V(ALOR)?\.? )?(TOTAL )?(DO )?(IMPOSTO SELETIVO|IS)$/] },
  { campo: 'totais.valorLiquido', rotulos: [/^VALOR LIQUIDO DA NFS-?E$/] },
  { campo: 'totais.ibsCbs', rotulos: [/^TOTAL DO IBS\/CBS$/] },
  { campo: 'totais.valorNota', rotulos: [/^V(ALOR)?\.? TOTAL DA NOTA$/, /^VALOR TOTAL DA NFS-?E$/, /^VALOR LIQUIDO DA NFS-?E$/] },
];

/** Lê o texto (com posições) de cada página do PDF. */
async function textoDoPdf(buffer) {
  const { getDocumentProxy } = await import('unpdf');
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(buffer));
  } catch (e) {
    throw new ErroImportacao(`Não foi possível abrir o PDF: ${e.message}`, 400);
  }
  const paginas = [];
  for (let p = 1; p <= Math.min(pdf.numPages, 10); p += 1) {
    const pagina = await pdf.getPage(p);
    const conteudo = await pagina.getTextContent();
    paginas.push(conteudo.items
      .filter((i) => i.str && i.str.trim())
      .map((i) => ({ s: i.str.trim(), n: semAcento(i.str), x: i.transform[4], y: i.transform[5], w: i.width || 0, h: Math.abs(i.transform[3]) || 8 })));
  }
  return { paginas, totalPaginas: pdf.numPages };
}

/** O valor de um rótulo: o primeiro texto logo abaixo dele, começando na mesma coluna. */
function valorAbaixo(itens, rot) {
  const candidatos = itens.filter((i) => i !== rot && i.y < rot.y - 0.5 && i.y > rot.y - Math.max(22, rot.h * 3)
    && i.x >= rot.x - 12 && i.x <= rot.x + Math.max(rot.w, 40) + 8);
  candidatos.sort((a, b) => (b.y - a.y) || (Math.abs(a.x - rot.x) - Math.abs(b.x - rot.x)));
  return candidatos[0] || null;
}

/** Extrai os campos do DANFE/DANFSe a partir do PDF. */
async function lerDanfe(buffer) {
  if (!buffer || !buffer.length) throw new ErroImportacao('Envie o PDF do DANFE.', 400);
  if (buffer.length > MAX_PDF) throw new ErroImportacao('O PDF passa de 10 MB.', 413);
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ErroImportacao('O arquivo não é um PDF.', 400);
  const { paginas, totalPaginas } = await textoDoPdf(buffer);
  const itens = paginas[0] || [];
  const tudo = paginas.flat();
  const textoCorrido = tudo.map((i) => i.n).join(' ');
  const avisos = [];
  if (!tudo.length) {
    avisos.push('O PDF não tem texto (provavelmente é imagem escaneada). Digite os valores do DANFE à mão para comparar.');
  }
  const modelo = /DANFSE|DOCUMENTO AUXILIAR DA NFS-?E/.test(textoCorrido) ? 'DANFSe'
    : /DANFE|DOCUMENTO AUXILIAR DA NOTA FISCAL/.test(textoCorrido) ? 'DANFE' : 'desconhecido';
  if (modelo === 'desconhecido' && tudo.length) avisos.push('Não encontramos o título "DANFE" ou "DANFSe" no PDF; confira os valores lidos.');

  const dados = { modelo, emitente: {}, destinatario: {}, totais: {}, aliquotas: {} };
  const origem = {};
  for (const def of CAMPOS_DANFE) {
    if (pegar(dados, def.campo) !== undefined) continue;
    for (const re of def.rotulos) {
      const rotulos = itens.filter((i) => re.test(i.n)).sort((a, b) => (b.y - a.y) || (a.x - b.x));
      const ordem = def.ultimo ? rotulos.length - 1 : (def.ordem || 0);
      const rot = rotulos[ordem];
      if (!rot) continue;
      const alvo = valorAbaixo(itens, rot);
      if (!alvo || /^-$/.test(alvo.s)) continue;
      const v = converter(def, alvo.s);
      if (v === null || v === undefined) continue;
      definir(dados, def.campo, v);
      origem[def.campo] = { rotulo: rot.s, texto: alvo.s };
      break;
    }
  }
  // Campos com rótulo e valor juntos ou em outro ponto da página.
  if (!dados.chave) {
    const m = tudo.map((i) => i.s.replace(/\s/g, '')).join(' ').match(/\b(\d{44}|\d{50,56})\b/);
    if (m) { dados.chave = m[1]; origem.chave = { rotulo: '(sequência de 44+ dígitos)', texto: m[1] }; }
  }
  if (dados.cstClass) {
    const [cst, cClassTrib] = dados.cstClass.split('/').map((s) => soDigitos(s));
    if (cst) dados.cst = cst;
    if (cClassTrib) dados.cClassTrib = cClassTrib;
    delete dados.cstClass;
  }
  if (dados.totais.ibs === undefined && dados.totais.ibsUf !== undefined && dados.totais.ibsMun !== undefined) {
    dados.totais.ibs = arred2(dados.totais.ibsUf + dados.totais.ibsMun);
  }
  const encontrados = Object.keys(origem).length;
  if (tudo.length && !Object.keys(dados.totais).some((k) => ['cbs', 'ibs', 'ibsUf', 'ibsMun'].includes(k))) {
    avisos.push('Não achamos os valores de CBS/IBS no PDF. Se o DANFE traz esses valores com outros rótulos, digite-os à mão.');
  }
  return {
    ...dados,
    paginas: totalPaginas,
    camposEncontrados: encontrados,
    origem,
    avisos,
    lidoEm: new Date().toISOString(),
  };
}

function converter(def, s) {
  if (def.tipo === 'chave') return soDigitos(s).length >= 44 ? soDigitos(s) : null;
  if (def.tipo === 'doc') { const d = soDigitos(s); return d.length === 11 || d.length === 14 ? d : null; }
  if (def.tipo === 'texto' || ['numero', 'dataEmissao'].includes(def.campo)) return s;
  const partes = def.parte !== undefined ? s.split('/') : [s];
  return numeroBr(partes[def.parte || 0]);
}

function pegar(obj, caminho) {
  return caminho.split('.').reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), obj);
}
function definir(obj, caminho, valor) {
  const ks = caminho.split('.');
  let o = obj;
  for (const k of ks.slice(0, -1)) { o[k] = o[k] || {}; o = o[k]; }
  o[ks[ks.length - 1]] = valor;
}

/** Correções digitadas pela pessoa: só os campos conhecidos, só números/textos simples. */
function aplicarCorrecoes(danfe, correcoes) {
  const novo = JSON.parse(JSON.stringify(danfe || { modelo: 'manual', emitente: {}, destinatario: {}, totais: {}, aliquotas: {}, origem: {}, avisos: [] }));
  const permitidos = new Set(CAMPOS_DANFE.map((c) => c.campo).filter((c) => c !== 'cstClass').concat(['cst', 'cClassTrib']));
  const corrigidos = new Set(novo.corrigidos || []);
  for (const [campo, valor] of Object.entries(correcoes || {})) {
    if (!permitidos.has(campo)) continue;
    let v = valor === '' || valor === null || valor === undefined ? null : valor;
    if (v !== null && /^(totais|aliquotas)\./.test(campo)) {
      v = typeof v === 'number' ? v : numeroBr(v);
      if (v === null) continue;
    } else if (v !== null) {
      v = String(v).slice(0, 200);
      if (/\.doc$|^chave$/.test(campo)) v = soDigitos(v);
    }
    if (v === null) {
      const ks = campo.split('.');
      const pai = ks.length > 1 ? (novo[ks[0]] || {}) : novo;
      delete pai[ks[ks.length - 1]];
    } else {
      definir(novo, campo, v);
    }
    corrigidos.add(campo);
  }
  novo.corrigidos = [...corrigidos];
  return novo;
}

/** Dados de DANFE vindos do navegador (ex.: antes de salvar a nota): só os campos conhecidos. */
function limparDanfe(d) {
  const campos = {};
  for (const c of CAMPOS_DANFE.map((x) => x.campo).filter((x) => x !== 'cstClass').concat(['cst', 'cClassTrib'])) {
    const v = pegar(d, c);
    if (v !== undefined && v !== null && v !== '') campos[c] = v;
  }
  const base = {
    modelo: ['DANFE', 'DANFSe', 'manual', 'desconhecido'].includes(d?.modelo) ? d.modelo : 'manual',
    emitente: {}, destinatario: {}, totais: {}, aliquotas: {}, origem: {}, avisos: [],
    camposEncontrados: Number(d?.camposEncontrados) || 0,
  };
  const limpo = aplicarCorrecoes(base, campos);
  limpo.corrigidos = (Array.isArray(d?.corrigidos) ? d.corrigidos : []).filter((c) => Object.prototype.hasOwnProperty.call(campos, c));
  return limpo;
}

module.exports = { lerXml, lerDanfe, aplicarCorrecoes, limparDanfe, numeroBr, ErroImportacao, CAMPOS_DANFE, MAX_PDF };
