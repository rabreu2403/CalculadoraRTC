'use strict';

// Monta um XML completo de NF-e (modelo 55, leiaute 4.00) a partir de uma nota
// simulada de material, para gerar o DANFE com a biblioteca NFePHP sped-da.
//
// Os grupos de CBS/IBS/IS de cada item (<imposto>) e do total (<total>) vêm do
// gerador oficial da calculadora (POST /calculadora/xml/generate?tipo=nfe). Se ele
// não estiver disponível, os grupos são montados a partir do resultado do cálculo.
// O ICMS simulado (alíquota da UF, reduzida na transição 2029–2032) sai no grupo ICMS00 (ICMSSN900 no Simples);
// sem ICMS, CST 90. IPI, PIS e COFINS não são simulados: saem zerados (CST 99).
// O documento sai como ambiente de homologação (tpAmb=2): não tem validade fiscal.

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const tag = (nome, valor) => (valor === undefined || valor === null || valor === '' ? '' : `<${nome}>${esc(valor)}</${nome}>`);
const d2 = (v) => Number(v || 0).toFixed(2);
const d4 = (v) => Number(v || 0).toFixed(4);
const d10 = (v) => Number(v || 0).toFixed(10);
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const pctTexto = (v) => `${Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`;
const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const CODIGO_UF = {
  RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27,
  SE: 28, BA: 29, MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53,
};

const AVISO_DANFE = 'DANFE gerado pela biblioteca NFePHP sped-da (padrão da comunidade; não há gerador oficial da Receita Federal para o DANFE de NF-e). '
  + 'Documento de simulação, sem validade fiscal.';

function dataHoraBrasilia(valor) {
  const d = valor ? new Date(valor) : new Date();
  const local = new Date(d.getTime() - 3 * 3600 * 1000);
  return `${local.toISOString().slice(0, 19)}-03:00`;
}

/** Dígito verificador da chave de acesso (módulo 11, pesos 2 a 9). */
function digitoChave(chave43) {
  let soma = 0;
  let peso = 2;
  for (let i = chave43.length - 1; i >= 0; i -= 1) {
    soma += Number(chave43[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

/** Chave de acesso de 44 dígitos: cUF AAMM CNPJ mod série nNF tpEmis cNF cDV. */
function chaveAcesso({ cUF, dhEmi, doc, serie, numero, cNF }) {
  const aamm = `${dhEmi.slice(2, 4)}${dhEmi.slice(5, 7)}`;
  const base = `${String(cUF).padStart(2, '0')}${aamm}${doc.padStart(14, '0').slice(-14)}55`
    + `${String(serie).padStart(3, '0')}${String(numero).padStart(9, '0').slice(-9)}1${cNF}`;
  const dv = digitoChave(base);
  return { chave: `${base}${dv}`, cDV: dv };
}

function documentoXml(valor) {
  const dig = soDigitos(valor);
  if (dig.length === 14) return tag('CNPJ', dig);
  if (dig.length === 11) return tag('CPF', dig);
  return '';
}

/**
 * Separa o XML do gerador oficial (<infNFe><det nItem><imposto>…</imposto></det>…<total>…</total>)
 * em { impostos: Map(nItem → conteúdo de <imposto>), total: conteúdo de <total> }.
 */
function lerGruposOficiais(xml) {
  const impostos = new Map();
  if (typeof xml !== 'string') return { impostos, total: '' };
  const semDeclaracao = xml.replace(/<\?xml[^>]*\?>/, '');
  for (const m of semDeclaracao.matchAll(/<det\b[^>]*\bnItem="(\d+)"[^>]*>\s*<imposto>([\s\S]*?)<\/imposto>\s*<\/det>/g)) {
    impostos.set(Number(m[1]), m[2].trim());
  }
  const total = (semDeclaracao.match(/<total>([\s\S]*?)<\/total>/) || [])[1] || '';
  return { impostos, total: total.trim() };
}

/** Serializa um grupo JSON da calculadora em XML, na ordem das chaves (reserva quando o gerador oficial falha). */
function jsonParaXml(nome, valor) {
  if (valor === null || valor === undefined || valor === '') return '';
  if (Array.isArray(valor)) return valor.map((v) => jsonParaXml(nome, v)).join('');
  if (typeof valor === 'object') {
    const filhos = Object.entries(valor).map(([k, v]) => jsonParaXml(k, v)).join('');
    return filhos ? `<${nome}>${filhos}</${nome}>` : '';
  }
  return tag(nome, valor);
}

function grupoIbsCbsReserva(item) {
  const g = item.grupoOficial || {};
  return [g.IS ? jsonParaXml('IS', g.IS) : '', g.IBSCBS ? jsonParaXml('IBSCBS', g.IBSCBS) : ''].join('');
}

function totalIbsCbsReserva(t) {
  return `<IBSCBSTot>${tag('vBCIBSCBS', d2(t.baseCalculo))}`
    + `<gIBS><gIBSUF>${tag('vDif', '0.00')}${tag('vDevTrib', '0.00')}${tag('vIBSUF', d2(t.ibsUf))}</gIBSUF>`
    + `<gIBSMun>${tag('vDif', '0.00')}${tag('vDevTrib', '0.00')}${tag('vIBSMun', d2(t.ibsMun))}</gIBSMun>`
    + `${tag('vIBS', d2(t.ibs))}${tag('vCredPres', '0.00')}${tag('vCredPresCondSus', '0.00')}</gIBS>`
    + `<gCBS>${tag('vDif', '0.00')}${tag('vDevTrib', '0.00')}${tag('vCBS', d2(t.cbs))}${tag('vCredPres', '0.00')}${tag('vCredPresCondSus', '0.00')}</gCBS>`
    + '</IBSCBSTot>';
}

/**
 * @param nota nota salva (com itens e totais)
 * @param opcoes.nomeMunicipio nome do município do fato gerador
 * @param opcoes.xmlOficial XML devolvido pelo gerador oficial (regime regular), se houver
 * @returns {{ xml: string, chave: string, origemGrupos: 'oficial'|'calculo'|'nenhum' }}
 */
function gerarXmlNfe(nota, { nomeMunicipio = '', xmlOficial = null } = {}) {
  const t = nota.totais || {};
  const emit = nota.emitente || {};
  const dest = nota.destinatario || {};
  const simples = nota.regime === 'simples';
  const numero = Number(nota.numero || 1);
  const serie = 1;
  const cUF = CODIGO_UF[nota.uf] || 35;
  const cMun = String(nota.municipio);
  const dhEmi = dataHoraBrasilia(nota.dataFatoGerador);
  const docEmit = soDigitos(emit.cnpj || emit.cpf);
  const cNF = String((numero * 7919 + 12345678) % 100000000).padStart(8, '0');
  const { chave, cDV } = chaveAcesso({ cUF, dhEmi, doc: docEmit, serie, numero, cNF });
  const xMun = nomeMunicipio || 'Não informado';

  const oficiais = lerGruposOficiais(xmlOficial);
  let origemGrupos = 'nenhum';
  if (!simples) origemGrupos = oficiais.impostos.size ? 'oficial' : 'calculo';

  const itens = nota.itens || [];
  const dets = itens.map((it) => {
    const tr = it.tributos || {};
    const vIcms = Number(tr.icms || 0);
    const valoresIcms = vIcms > 0
      ? `${tag('modBC', '3')}${tag('vBC', d2(it.valorItem ?? it.baseCalculo))}${tag('pICMS', d4(it.aliquotaEfetiva ?? it.aliquotaIcms))}${tag('vICMS', d2(vIcms))}`
      : '';
    let icms;
    if (simples) icms = `<ICMS><ICMSSN900><orig>0</orig><CSOSN>900</CSOSN>${valoresIcms}</ICMSSN900></ICMS>`;
    else if (vIcms > 0) icms = `<ICMS><ICMS00><orig>0</orig><CST>00</CST>${valoresIcms}</ICMS00></ICMS>`;
    else icms = '<ICMS><ICMS90><orig>0</orig><CST>90</CST></ICMS90></ICMS>';
    const pisCofins = '<PIS><PISOutr><CST>99</CST><vBC>0.00</vBC><pPIS>0.0000</pPIS><vPIS>0.00</vPIS></PISOutr></PIS>'
      + '<COFINS><COFINSOutr><CST>99</CST><vBC>0.00</vBC><pCOFINS>0.0000</pCOFINS><vCOFINS>0.00</vCOFINS></COFINSOutr></COFINS>';
    let rtc = '';
    if (!simples) rtc = oficiais.impostos.get(it.numero) ?? grupoIbsCbsReserva(it);
    const vTotTrib = d2(Number(tr.total ?? (Number(tr.cbs || 0) + Number(tr.ibs || 0) + Number(tr.impostoSeletivo || 0))) + vIcms);
    const infAdProd = simples
      ? `cClassTrib ${it.cClassTrib} | CBS R$ ${moeda(tr.cbs)} | IBS R$ ${moeda(tr.ibs)} (Simples Nacional)`
      : `CST ${it.cst || ''} cClassTrib ${it.cClassTrib} | CBS R$ ${moeda(tr.cbs)} | IBS UF R$ ${moeda(tr.ibsUf)} | IBS Mun R$ ${moeda(tr.ibsMun)}`
        + `${Number(tr.impostoSeletivo) > 0 ? ` | IS R$ ${moeda(tr.impostoSeletivo)}` : ''}`
      + `${vIcms > 0 ? ` | ICMS ${pctTexto(it.aliquotaEfetiva ?? it.aliquotaIcms)} R$ ${moeda(vIcms)}` : ''}`;
    const quantidade = Number(it.quantidade || 0);
    return `<det nItem="${it.numero}"><prod>`
      + `${tag('cProd', String(it.numero).padStart(3, '0'))}${tag('cEAN', 'SEM GTIN')}${tag('xProd', it.descricao)}`
      + `${tag('NCM', it.ncm || '00000000')}${tag('CFOP', '5102')}${tag('uCom', it.unidade || 'UN')}`
      + `${tag('qCom', d4(quantidade))}${tag('vUnCom', d10(it.valorUnitario))}`
      + `${tag('vProd', d2(quantidade * Number(it.valorUnitario || 0)))}${tag('cEANTrib', 'SEM GTIN')}`
      + `${tag('uTrib', it.unidade || 'UN')}${tag('qTrib', d4(quantidade))}${tag('vUnTrib', d10(it.valorUnitario))}`
      + `${Number(it.desconto) > 0 ? tag('vDesc', d2(it.desconto)) : ''}`
      + `${Number(it.outros) > 0 ? tag('vOutro', d2(it.outros)) : ''}${tag('indTot', '1')}</prod>`
      + `<imposto>${tag('vTotTrib', vTotTrib)}${icms}${pisCofins}${rtc}</imposto>`
      + `${tag('infAdProd', infAdProd)}</det>`;
  }).join('\n');

  const vProd = itens.reduce((s, it) => s + Number(it.quantidade || 0) * Number(it.valorUnitario || 0), 0);
  const vDesc = Number(t.desconto || 0);
  const vOutro = Number(t.outros || 0);
  const vNF = Number(t.valorNota ?? (Number(t.valorItens ?? t.baseCalculo ?? 0) + Number(t.impostoSeletivo || 0)));
  const vIcmsTot = Number(t.icms || 0);
  const vBcIcms = itens.filter((it) => Number(it.tributos?.icms || 0) > 0)
    .reduce((s, it) => s + Number(it.valorItem ?? it.baseCalculo ?? 0), 0);
  const vTotTrib = Number(t.tributos || 0) + vIcmsTot;
  let totalRtc = '';
  if (!simples) totalRtc = oficiais.total || totalIbsCbsReserva(t);

  const resumo = simples
    ? `Simples Nacional: CBS R$ ${moeda(t.cbs)} | IBS R$ ${moeda(t.ibs)} | Total CBS/IBS R$ ${moeda(t.tributos)}.`
    : `CBS R$ ${moeda(t.cbs)} | IBS UF R$ ${moeda(t.ibsUf)} | IBS Mun R$ ${moeda(t.ibsMun)} | IBS R$ ${moeda(t.ibs)}`
      + `${Number(t.impostoSeletivo) > 0 ? ` | IS R$ ${moeda(t.impostoSeletivo)}` : ''} | Total R$ ${moeda(t.tributos)}.`;
  const infCpl = [
    `Valores de CBS/IBS calculados pela calculadora oficial da Reforma Tributária (${simples ? 'Simples Nacional' : 'regime regular'}): ${resumo}`,
    vIcmsTot > 0 ? `ICMS simulado: R$ ${moeda(vIcmsTot)} (fora da base do IBS/CBS conforme a nota).` : 'ICMS não simulado.',
    'IPI, PIS e COFINS não foram simulados.',
    nota.observacoes,
    AVISO_DANFE,
  ].filter(Boolean).join(' ');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<NFe xmlns="http://www.portalfiscal.inf.br/nfe">
<infNFe Id="NFe${chave}" versao="4.00">
<ide>${tag('cUF', cUF)}${tag('cNF', cNF)}${tag('natOp', 'VENDA DE MERCADORIA (SIMULAÇÃO)')}${tag('mod', '55')}${tag('serie', serie)}${tag('nNF', numero)}`
    + `${tag('dhEmi', dhEmi)}${tag('dhSaiEnt', dhEmi)}${tag('tpNF', '1')}${tag('idDest', '1')}${tag('cMunFG', cMun)}${tag('tpImp', '1')}${tag('tpEmis', '1')}`
    + `${tag('cDV', cDV)}${tag('tpAmb', '2')}${tag('finNFe', '1')}${tag('indFinal', '0')}${tag('indPres', '9')}${tag('procEmi', '0')}${tag('verProc', 'calculadora-rtc 1.0')}</ide>
<emit>${documentoXml(docEmit)}${tag('xNome', emit.nome || 'EMITENTE NÃO INFORMADO (SIMULAÇÃO)')}${tag('xFant', emit.fantasia)}`
    + `<enderEmit>${tag('xLgr', emit.logradouro || 'Não informado')}${tag('nro', emit.numero || 'S/N')}${tag('xBairro', emit.bairro || 'Não informado')}`
    + `${tag('cMun', cMun)}${tag('xMun', xMun)}${tag('UF', nota.uf)}${tag('CEP', soDigitos(emit.cep) || '00000000')}${tag('cPais', '1058')}${tag('xPais', 'BRASIL')}`
    + `${tag('fone', soDigitos(emit.fone))}</enderEmit>${tag('IE', soDigitos(emit.ie) || 'ISENTO')}${tag('CRT', simples ? '1' : '3')}</emit>
<dest>${documentoXml(dest.cpfCnpj)}${tag('xNome', dest.nome || 'DESTINATARIO NÃO INFORMADO')}`
    + `<enderDest>${tag('xLgr', dest.logradouro || 'Não informado')}${tag('nro', dest.numero || 'S/N')}${tag('xBairro', dest.bairro || 'Não informado')}`
    + `${tag('cMun', cMun)}${tag('xMun', xMun)}${tag('UF', nota.uf)}${tag('cPais', '1058')}${tag('xPais', 'BRASIL')}</enderDest>`
    + `${tag('indIEDest', '9')}${tag('email', dest.email)}</dest>
${dets}
<total><ICMSTot>${tag('vBC', d2(vBcIcms))}${tag('vICMS', d2(vIcmsTot))}${tag('vICMSDeson', '0.00')}${tag('vFCP', '0.00')}${tag('vBCST', '0.00')}${tag('vST', '0.00')}`
    + `${tag('vFCPST', '0.00')}${tag('vFCPSTRet', '0.00')}${tag('vProd', d2(vProd))}${tag('vFrete', '0.00')}${tag('vSeg', '0.00')}${tag('vDesc', d2(vDesc))}`
    + `${tag('vII', '0.00')}${tag('vIPI', '0.00')}${tag('vIPIDevol', '0.00')}${tag('vPIS', '0.00')}${tag('vCOFINS', '0.00')}${tag('vOutro', d2(vOutro))}`
    + `${tag('vNF', d2(vNF))}${tag('vTotTrib', d2(vTotTrib))}</ICMSTot>${totalRtc}</total>
<transp>${tag('modFrete', '9')}</transp>
<pag><detPag>${tag('tPag', '90')}${tag('vPag', '0.00')}</detPag></pag>
<infAdic>${tag('infCpl', infCpl.slice(0, 5000))}</infAdic>
</infNFe>
</NFe>
`;
  return { xml, chave, origemGrupos };
}

module.exports = { gerarXmlNfe, lerGruposOficiais, chaveAcesso, digitoChave, AVISO_DANFE };
