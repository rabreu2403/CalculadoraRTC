'use strict';

// Compara até três versões da mesma nota:
//   nota    = o documento importado do XML (o que o emissor informou em cada tag)
//   espelho = o que a calculadora oficial calculou no simulador
//   danfe   = os valores lidos do PDF do DANFE/DANFSe importado
// Cada linha diz o valor em cada fonte e se elas batem. Valores em dinheiro aceitam
// diferença de até R$ 0,01 (arredondamento); alíquotas, até 0,0001 ponto percentual.

const TOL_DINHEIRO = 0.011;
const TOL_ALIQUOTA = 0.00011;

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const vazio = (v) => v === undefined || v === null || v === '' || (typeof v === 'number' && Number.isNaN(v));

function iguais(tipo, a, b) {
  if (tipo === 'dinheiro') return Math.abs(Number(a) - Number(b)) <= TOL_DINHEIRO;
  if (tipo === 'aliquota') return Math.abs(Number(a) - Number(b)) <= TOL_ALIQUOTA;
  if (tipo === 'doc' || tipo === 'codigo') return soDigitos(a) === soDigitos(b);
  return String(a).trim().toUpperCase() === String(b).trim().toUpperCase();
}

/** Monta uma linha; situação: igual | divergente | incompleto (menos de duas fontes com valor). */
function linha(grupo, rotulo, tag, tipo, valores) {
  const presentes = Object.entries(valores).filter(([, v]) => !vazio(v));
  let situacao = 'incompleto';
  const diferentes = [];
  if (presentes.length >= 2) {
    const [, ref] = presentes[0];
    situacao = presentes.every(([, v]) => iguais(tipo, ref, v)) ? 'igual' : 'divergente';
    if (situacao === 'divergente') {
      // Aponta a(s) fonte(s) que destoam da maioria (ou todas, se não houver maioria).
      for (const [fonte, v] of presentes) {
        const concordam = presentes.filter(([, w]) => iguais(tipo, v, w)).length;
        if (concordam * 2 <= presentes.length) diferentes.push(fonte);
      }
    }
  }
  const out = { grupo, rotulo, tag, tipo, situacao, diferentes };
  for (const [k, v] of Object.entries(valores)) out[k] = vazio(v) ? null : v;
  return out;
}

const docEmitente = (e) => (e ? e.doc || e.cnpj || e.cpf || null : null);
const docDestinatario = (d) => (d ? d.doc || d.cpfCnpj || null : null);

/** Alíquotas que a calculadora aplicou (grupo oficial do primeiro item calculado), ou as informadas. */
function aliquotasEspelho(esp) {
  for (const it of esp.itens || []) {
    const g = it.grupoOficial?.IBSCBS?.gIBSCBS;
    if (g) {
      return {
        cbs: num(g.gCBS?.pCBS), ibsUf: num(g.gIBSUF?.pIBSUF), ibsMun: num(g.gIBSMun?.pIBSMun),
      };
    }
  }
  const a = esp.aliquotas || {};
  return { cbs: num(a.cbs), ibsUf: num(a.ibsUf), ibsMun: num(a.ibsMun) };
}
function num(v) {
  if (vazio(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function itemEspelho(it) {
  const g = it.grupoOficial?.IBSCBS?.gIBSCBS || {};
  const t = it.tributos || {};
  return {
    cst: it.cst, cClassTrib: it.cClassTrib, baseCalculo: it.baseCalculo,
    pCBS: num(g.gCBS?.pCBS), pIBSUF: num(g.gIBSUF?.pIBSUF), pIBSMun: num(g.gIBSMun?.pIBSMun),
    cbs: t.cbs, ibsUf: t.ibsUf, ibsMun: t.ibsMun, ibs: t.ibs, impostoSeletivo: t.impostoSeletivo,
    calculado: ['CALCULADO', 'CALCULO_SIMULADO'].includes(it.estado),
  };
}

/**
 * @param {object} p
 * @param {object} [p.documento] documento lido do XML (importacao.lerXml().documento)
 * @param {object} [p.espelho]   nota calculada (resposta de /api/simular ou /api/notas/:id)
 * @param {object} [p.danfe]     dados lidos do DANFE (importacao.lerDanfe())
 */
function comparar({ documento, espelho, danfe } = {}) {
  const x = documento || null;
  const e = espelho || null;
  const d = danfe || null;
  const te = e?.totais || {};
  const tx = x?.totais || {};
  const td = d?.totais || {};
  const ae = e ? aliquotasEspelho(e) : {};
  const ax = x?.aliquotas || {};
  const ad = d?.aliquotas || {};
  const v = (xv, ev, dv) => ({ nota: x ? xv : undefined, espelho: e ? ev : undefined, danfe: d ? dv : undefined });

  const linhas = [
    linha('Identificação', 'Chave de acesso', 'chNFe / Id', 'codigo', v(x?.chave, undefined, d?.chave)),
    linha('Identificação', 'Número', 'nNF / nNFSe', 'codigo', v(x?.numero, undefined, d?.numero)),
    linha('Identificação', 'CNPJ/CPF do emitente', 'emit/CNPJ', 'doc', v(x?.emitente?.doc, docEmitente(e?.emitente), d?.emitente?.doc)),
    linha('Identificação', 'CNPJ/CPF do destinatário/tomador', 'dest/CNPJ', 'doc', v(x?.destinatario?.doc, docDestinatario(e?.destinatario), d?.destinatario?.doc)),
    linha('Valores', 'Valor dos produtos/serviços', 'vProd / vServ', 'dinheiro', v(tx.valorBruto, te.valorBruto, td.valorBruto)),
    linha('Valores', 'Desconto', 'vDesc / vDescIncond', 'dinheiro', v(tx.desconto, te.desconto, td.desconto)),
    linha('Valores', 'Valor total da nota', 'vNF / vTotNF', 'dinheiro', v(tx.valorNota, undefined, td.valorNota)),
    linha('IBS/CBS', 'Base de cálculo IBS/CBS', 'vBCIBSCBS', 'dinheiro', v(tx.baseCalculo, te.baseCalculo, td.baseCalculo)),
    linha('IBS/CBS', 'Alíquota CBS (%)', 'pCBS', 'aliquota', v(ax.cbs, ae.cbs, ad.cbs)),
    linha('IBS/CBS', 'Alíquota IBS estadual (%)', 'pIBSUF', 'aliquota', v(ax.ibsUf, ae.ibsUf, ad.ibsUf)),
    linha('IBS/CBS', 'Alíquota IBS municipal (%)', 'pIBSMun', 'aliquota', v(ax.ibsMun, ae.ibsMun, ad.ibsMun)),
    linha('IBS/CBS', 'CBS', 'vCBS', 'dinheiro', v(tx.cbs, te.cbs, td.cbs)),
    linha('IBS/CBS', 'IBS estadual', 'vIBSUF', 'dinheiro', v(tx.ibsUf, te.ibsUf, td.ibsUf)),
    linha('IBS/CBS', 'IBS municipal', 'vIBSMun', 'dinheiro', v(tx.ibsMun, te.ibsMun, td.ibsMun)),
    linha('IBS/CBS', 'IBS total', 'vIBS', 'dinheiro', v(tx.ibs, te.ibs, td.ibs)),
    linha('IBS/CBS', 'Imposto Seletivo', 'vIS', 'dinheiro', v(tx.impostoSeletivo, te.impostoSeletivo || (tx.impostoSeletivo != null || td.impostoSeletivo != null ? 0 : null), td.impostoSeletivo)),
  ];
  // CST / cClassTrib do DANFSe (um serviço por documento) contra o primeiro item
  if (d && (d.cst || d.cClassTrib)) {
    const ix = x?.itens?.[0];
    const ie = e?.itens?.[0];
    linhas.push(linha('IBS/CBS', 'CST (1º item)', 'CST', 'codigo', v(ix?.cst, ie?.cst, d.cst)));
    linhas.push(linha('IBS/CBS', 'cClassTrib (1º item)', 'cClassTrib', 'codigo', v(ix?.cClassTrib, ie?.cClassTrib, d.cClassTrib)));
  }

  // Item a item: só existe no XML e no espelho (o DANFE não é lido por item).
  const itens = [];
  if (x && e) {
    const porNumero = new Map((e.itens || []).map((it, i) => [Number(it.numero) || i + 1, it]));
    x.itens.forEach((ix, i) => {
      const ie = porNumero.get(i + 1);
      const grupo = `Item ${i + 1}${ix.descricao ? ` — ${String(ix.descricao).slice(0, 60)}` : ''}`;
      if (!ie) {
        itens.push(linha(grupo, 'Item', 'det', 'texto', { nota: ix.descricao || `item ${i + 1}`, espelho: null }));
        return;
      }
      const ce = itemEspelho(ie);
      const t = ix.tributos || {};
      const par = (rot, tag, tipo, xv, ev) => {
        if (vazio(xv)) return; // só compara as tags que vieram no XML
        itens.push(linha(grupo, rot, tag, tipo, { nota: xv, espelho: ev }));
      };
      par('CST', 'CST', 'codigo', ix.cst, ce.cst);
      par('cClassTrib', 'cClassTrib', 'codigo', ix.cClassTrib, ce.cClassTrib);
      par('Base de cálculo', 'vBC', 'dinheiro', t.baseCalculo, ce.baseCalculo);
      par('Alíquota CBS (%)', 'pCBS', 'aliquota', t.pCBS, ce.pCBS);
      par('Alíquota IBS UF (%)', 'pIBSUF', 'aliquota', t.pIBSUF, ce.pIBSUF);
      par('Alíquota IBS Mun (%)', 'pIBSMun', 'aliquota', t.pIBSMun, ce.pIBSMun);
      par('CBS', 'vCBS', 'dinheiro', t.cbs, ce.cbs);
      par('IBS UF', 'vIBSUF', 'dinheiro', t.ibsUf, ce.ibsUf);
      par('IBS Mun', 'vIBSMun', 'dinheiro', t.ibsMun, ce.ibsMun);
      par('IBS', 'vIBS', 'dinheiro', t.ibs, ce.ibs);
      par('Imposto Seletivo', 'vIS', 'dinheiro', t.impostoSeletivo, ce.impostoSeletivo);
      if (!ce.calculado) {
        itens.push(linha(grupo, 'Estado do cálculo', '—', 'texto', { nota: 'informado no XML', espelho: `não calculado (${ie.estado || 'erro'})` }));
      }
    });
    if ((e.itens || []).length > x.itens.length) {
      itens.push(linha('Itens', 'Quantidade de itens', 'det', 'codigo', { nota: x.itens.length, espelho: e.itens.length }));
    }
  }

  const todas = [...linhas, ...itens];
  const fontes = { nota: !!x, espelho: !!e, danfe: !!d };
  return {
    fontes,
    resumo: {
      divergencias: todas.filter((l) => l.situacao === 'divergente').length,
      iguais: todas.filter((l) => l.situacao === 'igual').length,
      comparados: todas.filter((l) => l.situacao !== 'incompleto').length,
    },
    totais: linhas.filter((l) => Object.keys(fontes).filter((f) => fontes[f] && l[f] !== null).length > 0),
    itens,
    avisos: [
      ...(x ? [] : ['Sem XML importado: a comparação usa só o espelho e o DANFE.']),
      ...(d ? [] : ['Sem DANFE importado.']),
      ...(d && d.modelo !== 'manual' && !d.corrigidos?.length ? ['Os valores do DANFE foram lidos do PDF automaticamente (melhor esforço). Confira e corrija se algo não bater com o documento.'] : []),
    ],
  };
}

module.exports = { comparar };
