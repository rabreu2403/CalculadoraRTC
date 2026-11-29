'use strict';

// Desenho compartilhado (tela Nova nota e página /notas/:id/comparar):
//   * quadro de divergências entre nota (XML importado), espelho (cálculo) e DANFE importado
//   * as três versões lado a lado, com as células divergentes destacadas

(function iniciarComparacaoUI(global) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const vazio = (v) => v === undefined || v === null || v === '';
  const moeda = (v) => (vazio(v) ? '—' : brl.format(Number(v)));
  const pct = (v) => (vazio(v) ? '—' : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`);
  const docFmt = (d) => {
    const s = String(d || '').replace(/\D/g, '');
    if (s.length === 14) return s.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
    if (s.length === 11) return s.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
    return s || '—';
  };
  const formatar = (tipo, v) => {
    if (vazio(v)) return '—';
    if (tipo === 'dinheiro') return moeda(v);
    if (tipo === 'aliquota') return pct(v);
    if (tipo === 'doc') return docFmt(v);
    return esc(v);
  };
  const NOMES = { nota: 'Nota (XML)', espelho: 'Espelho (calculado)', danfe: 'DANFE importado' };
  const SITUACAO = { igual: ['ok', 'igual'], divergente: ['erro', 'divergente'], incompleto: ['', 'só uma fonte'] };

  /** Resumo de uma linha: "3 divergências em 25 campos comparados". */
  function resumo(c) {
    const r = c.resumo || {};
    if (!r.comparados) return '<span class="selo">nada para comparar</span>';
    return r.divergencias
      ? `<span class="selo erro">${r.divergencias} ${r.divergencias === 1 ? 'divergência' : 'divergências'}</span> em ${r.comparados} campos comparados`
      : `<span class="selo ok">sem divergências</span> nos ${r.comparados} campos comparados`;
  }

  /** Tabela de divergências. `soDivergentes` esconde as linhas iguais. */
  function tabela(c, { soDivergentes = false } = {}) {
    const fontes = Object.keys(NOMES).filter((f) => c.fontes?.[f]);
    const linhas = [...(c.totais || []), ...(c.itens || [])]
      .filter((l) => !soDivergentes || l.situacao === 'divergente');
    if (!linhas.length) return `<p class="ajuda">${soDivergentes ? 'Nenhuma divergência.' : 'Nada para comparar.'}</p>`;
    let grupo = null;
    const corpo = linhas.map((l) => {
      const cab = l.grupo !== grupo ? `<tr class="grupo"><td colspan="${3 + fontes.length}">${esc(l.grupo)}</td></tr>` : '';
      grupo = l.grupo;
      const [classe, rot] = SITUACAO[l.situacao] || ['', l.situacao];
      return `${cab}<tr class="sit-${l.situacao}">
        <td>${esc(l.rotulo)}</td><td><code>${esc(l.tag)}</code></td>
        ${fontes.map((f) => `<td class="v ${(l.diferentes || []).includes(f) ? 'diverge' : ''}">${l[f] === undefined ? '' : formatar(l.tipo, l[f])}</td>`).join('')}
        <td><span class="selo ${classe}">${rot}</span></td></tr>`;
    }).join('');
    return `<div class="tabela-rolagem"><table class="divergencias">
      <thead><tr><th>Campo</th><th>Tag</th>${fontes.map((f) => `<th class="direita">${NOMES[f]}</th>`).join('')}<th>Situação</th></tr></thead>
      <tbody>${corpo}</tbody></table></div>`;
  }

  /** Bloco completo: resumo + avisos + tabela (aberta quando há divergência). */
  function quadro(c, { titulo = 'Divergências', aberto } = {}) {
    if (!c) return '';
    const avisos = (c.avisos || []).filter((a) => !/^Sem /.test(a)).map((a) => `<div class="memoria">${esc(a)}</div>`).join('');
    const quais = Object.keys(NOMES).filter((f) => c.fontes?.[f]).map((f) => NOMES[f]).join(' × ');
    return `<div class="quadro-divergencias">
      <div class="titulo-linha"><h3>${esc(titulo)} <small>${esc(quais)}</small></h3><div>${resumo(c)}</div></div>
      ${avisos}
      ${c.resumo?.divergencias ? tabela(c, { soDivergentes: true }) : ''}
      <details ${aberto && !c.resumo?.divergencias ? 'open' : ''}><summary>mostrar todos os campos comparados</summary>${tabela(c)}</details>
    </div>`;
  }

  // ---------------------------------------------------------------- Lado a lado

  /** Normaliza as três fontes para o mesmo desenho. */
  function deDocumento(d) {
    return {
      titulo: `${d.modelo} nº ${d.numero || '—'}${d.serie ? ` série ${d.serie}` : ''}`,
      campos: [
        ['Chave de acesso', esc(d.chave || '—'), 'chNFe / Id'],
        ['Emissão', esc(d.dataEmissao || '—')],
        ['Emitente', `${esc(d.emitente?.nome || '—')}<br>${docFmt(d.emitente?.doc)}`, 'emit/CNPJ'],
        ['Destinatário / tomador', `${esc(d.destinatario?.nome || '—')}<br>${docFmt(d.destinatario?.doc)}`, 'dest/CNPJ'],
      ],
      totais: d.totais || {},
      aliquotas: d.aliquotas || {},
      itens: (d.itens || []).map((i) => ({
        numero: i.numero, descricao: i.descricao, codigo: i.ncm || i.nbs, cst: i.cst, cClassTrib: i.cClassTrib,
        base: i.tributos?.baseCalculo, cbs: i.tributos?.cbs, ibsUf: i.tributos?.ibsUf, ibsMun: i.tributos?.ibsMun, ibs: i.tributos?.ibs,
      })),
    };
  }
  function deEspelho(n) {
    const g = (n.itens || []).map((i) => i.grupoOficial?.IBSCBS?.gIBSCBS).find(Boolean);
    return {
      titulo: n.numero ? `Espelho nº ${n.numero}` : 'Espelho (simulação não salva)',
      campos: [
        ['Situação do cálculo', esc(n.situacao || '—')],
        ['Data do fato gerador', esc(n.dataFatoGerador ? new Date(n.dataFatoGerador).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—')],
        ['Emitente', `${esc(n.emitente?.nome || '—')}<br>${docFmt(n.emitente?.cnpj || n.emitente?.cpf)}`, 'emit/CNPJ'],
        ['Destinatário / tomador', `${esc(n.destinatario?.nome || '—')}<br>${docFmt(n.destinatario?.cpfCnpj)}`, 'dest/CNPJ'],
      ],
      totais: n.totais || {},
      aliquotas: g ? { cbs: g.gCBS?.pCBS, ibsUf: g.gIBSUF?.pIBSUF, ibsMun: g.gIBSMun?.pIBSMun } : (n.aliquotas || {}),
      itens: (n.itens || []).map((i) => ({
        numero: i.numero, descricao: i.descricao, codigo: i.ncm || i.nbs, cst: i.cst, cClassTrib: i.cClassTrib,
        base: i.baseCalculo, cbs: i.tributos?.cbs, ibsUf: i.tributos?.ibsUf, ibsMun: i.tributos?.ibsMun, ibs: i.tributos?.ibs,
        erro: !['CALCULADO', 'CALCULO_SIMULADO'].includes(i.estado) ? i.estado : null,
      })),
    };
  }
  function deDanfe(d) {
    return {
      titulo: `${d.modelo === 'manual' || d.modelo === 'desconhecido' ? 'DANFE' : d.modelo} nº ${d.numero || '—'}`,
      campos: [
        ['Chave de acesso', esc(d.chave || '—'), 'chNFe / Id'],
        ['Emissão', esc(d.dataEmissao || '—')],
        ['Emitente', `${esc(d.emitente?.nome || '—')}<br>${docFmt(d.emitente?.doc)}`, 'emit/CNPJ'],
        ['Destinatário / tomador', `${esc(d.destinatario?.nome || '—')}<br>${docFmt(d.destinatario?.doc)}`, 'dest/CNPJ'],
      ],
      totais: d.totais || {},
      aliquotas: d.aliquotas || {},
      itens: null,
    };
  }

  const TOTAIS = [
    ['Valor dos produtos/serviços', 'valorBruto', 'vProd / vServ'],
    ['Desconto', 'desconto', 'vDesc / vDescIncond'],
    ['Base de cálculo IBS/CBS', 'baseCalculo', 'vBCIBSCBS'],
    ['CBS', 'cbs', 'vCBS'],
    ['IBS estadual', 'ibsUf', 'vIBSUF'],
    ['IBS municipal', 'ibsMun', 'vIBSMun'],
    ['IBS total', 'ibs', 'vIBS'],
    ['Imposto Seletivo', 'impostoSeletivo', 'vIS'],
    ['Valor total da nota', 'valorNota', 'vNF / vTotNF'],
  ];

  function coluna(fonte, v, extra = '') {
    const marcar = (tag) => (tag ? ` data-tag="${esc(tag)}" data-fonte="${fonte}"` : '');
    const itens = v.itens ? `<div class="tabela-rolagem"><table class="itens-lado">
        <thead><tr><th>#</th><th>Item</th><th>CST / cClassTrib</th><th class="direita">vBC</th><th class="direita">vCBS</th><th class="direita">vIBS</th></tr></thead>
        <tbody>${v.itens.map((i) => `<tr>
          <td>${i.numero}</td><td>${esc(i.descricao || '')}<div class="memoria">${esc(i.codigo || '')}${i.erro ? ` · <span class="erro-txt">${esc(i.erro)}</span>` : ''}</div></td>
          <td${marcar(`item${i.numero}:CST`)}>${esc(i.cst || '—')} / <span${marcar(`item${i.numero}:cClassTrib`)}>${esc(i.cClassTrib || '—')}</span></td>
          <td class="v"${marcar(`item${i.numero}:vBC`)}>${moeda(i.base)}</td>
          <td class="v"${marcar(`item${i.numero}:vCBS`)}>${moeda(i.cbs)}</td>
          <td class="v"${marcar(`item${i.numero}:vIBS`)}>${moeda(i.ibs)}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="memoria">O DANFE é lido só nos totais e no cabeçalho (os itens não são extraídos do PDF).</p>';
    return `<div class="lado lado-${fonte}">
      <h3>${NOMES[fonte]}</h3><div class="lado-titulo">${esc(v.titulo)}</div>
      <dl>${v.campos.map(([r, val, tag]) => `<dt>${r}</dt><dd${marcar(tag)}>${val}</dd>`).join('')}</dl>
      <dl class="lado-totais">${TOTAIS.map(([r, k, tag]) => `<dt>${r}</dt><dd class="v"${marcar(tag)}>${moeda(v.totais[k])}</dd>`).join('')}
        <dt>Alíquotas CBS / IBS UF / IBS Mun</dt><dd class="v"><span${marcar('pCBS')}>${pct(v.aliquotas.cbs)}</span> / <span${marcar('pIBSUF')}>${pct(v.aliquotas.ibsUf)}</span> / <span${marcar('pIBSMun')}>${pct(v.aliquotas.ibsMun)}</span></dd>
      </dl>
      ${itens}${extra}
    </div>`;
  }

  /**
   * As versões disponíveis lado a lado.
   * @param {{documento?, espelho?, danfe?, extraDanfe?: string}} p
   */
  function ladoALado({ documento, espelho, danfe, extraDanfe = '' }) {
    const cols = [];
    if (documento) cols.push(coluna('nota', deDocumento(documento)));
    if (espelho) cols.push(coluna('espelho', deEspelho(espelho)));
    if (danfe) cols.push(coluna('danfe', deDanfe(danfe), extraDanfe));
    return `<div class="lado-a-lado colunas-${cols.length}">${cols.join('')}</div>`;
  }

  /** Destaca, nas colunas, as células das linhas divergentes. */
  function destacar(raiz, c) {
    raiz.querySelectorAll('.diverge').forEach((el) => el.classList.remove('diverge'));
    if (!c) return;
    const chave = (l) => {
      const m = /^Item (\d+)/.exec(l.grupo);
      return m ? `item${m[1]}:${l.tag}` : l.tag;
    };
    for (const l of [...(c.totais || []), ...(c.itens || [])]) {
      if (l.situacao !== 'divergente') continue;
      for (const f of l.diferentes || []) {
        raiz.querySelectorAll(`[data-tag="${CSS.escape(chave(l))}"][data-fonte="${f}"]`).forEach((el) => el.classList.add('diverge'));
      }
    }
  }

  // ---------------------------------------------------------------- Conferir / corrigir o DANFE

  const CAMPOS_DANFE = [
    ['Chave de acesso', 'chave'], ['Número', 'numero'], ['Emissão', 'dataEmissao'],
    ['CNPJ/CPF do emitente', 'emitente.doc'], ['Nome do emitente', 'emitente.nome'],
    ['CNPJ/CPF do destinatário', 'destinatario.doc'], ['Nome do destinatário', 'destinatario.nome'],
    ['CST', 'cst'], ['cClassTrib', 'cClassTrib'],
    ['Valor dos produtos/serviços', 'totais.valorBruto', 'n'], ['Desconto', 'totais.desconto', 'n'],
    ['Base de cálculo IBS/CBS', 'totais.baseCalculo', 'n'],
    ['Alíquota CBS (%)', 'aliquotas.cbs', 'n'], ['Alíquota IBS UF (%)', 'aliquotas.ibsUf', 'n'], ['Alíquota IBS Mun (%)', 'aliquotas.ibsMun', 'n'],
    ['CBS', 'totais.cbs', 'n'], ['IBS estadual', 'totais.ibsUf', 'n'], ['IBS municipal', 'totais.ibsMun', 'n'],
    ['IBS total', 'totais.ibs', 'n'], ['Imposto Seletivo', 'totais.impostoSeletivo', 'n'], ['Valor total da nota', 'totais.valorNota', 'n'],
  ];
  const pegar = (o, c) => c.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
  const numeroBr = (v) => {
    const s = String(v ?? '').trim().replace(/[R$%\s]/g, '');
    if (!s) return null;
    const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
    return Number.isFinite(n) ? n : null;
  };

  /** Formulário com os valores lidos do DANFE; campo vazio = não encontrado no PDF. */
  function formDanfe(d) {
    return `<div class="grade form-danfe">${CAMPOS_DANFE.map(([rot, campo, tipo]) => {
      const v = pegar(d, campo);
      const val = v === undefined || v === null ? '' : (tipo === 'n' ? String(v).replace('.', ',') : String(v));
      const achado = d?.origem?.[campo] ? `lido de "${d.origem[campo].rotulo}"` : (d?.corrigidos || []).includes(campo) ? 'corrigido à mão' : 'não encontrado no PDF';
      return `<label>${esc(rot)} <input name="${campo}" value="${esc(val)}" data-original="${esc(val)}" ${tipo === 'n' ? 'inputmode="decimal"' : ''} title="${esc(achado)}" placeholder="${v === undefined || v === null ? 'não encontrado' : ''}"></label>`;
    }).join('')}</div>`;
  }

  /** Só os campos que a pessoa mudou: { campo: valor | null }. */
  function lerCorrecoes(raiz) {
    const c = {};
    raiz.querySelectorAll('input[name]').forEach((i) => {
      if (i.value.trim() !== i.dataset.original) c[i.name] = i.value.trim() === '' ? null : i.value.trim();
    });
    return c;
  }

  /** Aplica as correções no objeto do DANFE (para a nota ainda não salva). */
  function aplicarCorrecoes(d, correcoes) {
    const novo = JSON.parse(JSON.stringify(d || { modelo: 'manual', emitente: {}, destinatario: {}, totais: {}, aliquotas: {}, origem: {}, avisos: [] }));
    const corrigidos = new Set(novo.corrigidos || []);
    for (const [campo, valor] of Object.entries(correcoes)) {
      const def = CAMPOS_DANFE.find((x) => x[1] === campo);
      if (!def) continue;
      const ks = campo.split('.');
      let o = novo;
      for (const k of ks.slice(0, -1)) { o[k] = o[k] || {}; o = o[k]; }
      const v = valor === null ? null : def[2] === 'n' ? numeroBr(valor) : String(valor);
      if (v === null) delete o[ks[ks.length - 1]]; else o[ks[ks.length - 1]] = v;
      corrigidos.add(campo);
    }
    novo.corrigidos = [...corrigidos];
    return novo;
  }

  global.ComparacaoUI = {
    quadro, tabela, resumo, ladoALado, destacar, formDanfe, lerCorrecoes, aplicarCorrecoes, NOMES, moeda, pct, esc, docFmt,
  };
}(window));
