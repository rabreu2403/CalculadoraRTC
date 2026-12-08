'use strict';

// Aba Configuração (administrador): padrões da base do IBS/CBS, ISS dos serviços, ICMS de cada UF e
// alíquotas de referência de CBS/IBS por decisão (ex.: TCU).
// Usa /api/config/tributos (leitura) e /api/admin/tributos (gravação). As notas novas começam com esses padrões.

(function tributosAdmin() {
  const $t = (s) => document.querySelector(s);
  const formT = $t('#form-tributos');
  if (!formT) return;
  const escT = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const msg = (texto, tipoMsg) => { const m = $t('#tributos-msg'); m.textContent = texto || ''; m.className = `mensagem ${tipoMsg || ''}`; };

  async function chamar(caminho, opcoes = {}) {
    const r = await fetch(caminho, { ...opcoes, headers: opcoes.body ? { 'Content-Type': 'application/json' } : {} });
    const corpo = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(corpo.erro || `Erro ${r.status}`);
    return corpo;
  }

  function mostrar(p) {
    formT.excluirIcms.checked = !!p.baseIbsCbs.excluirIcms;
    formT.excluirIss.checked = !!p.baseIbsCbs.excluirIss;
    formT.outrasExclusoes.value = p.baseIbsCbs.outrasExclusoes ?? 0;
    formT.issPadrao.value = p.issPadrao ?? '';
    $t('#tributos-ufs').innerHTML = Object.keys(p.icmsPorUf).sort().map((uf) => `<label>${escT(uf)}
      <input type="number" step="0.0001" min="0" max="100" data-uf="${escT(uf)}" value="${escT(p.icmsPorUf[uf])}"></label>`).join('');
    msg(p.atualizadoEm ? `Salvos em ${new Date(p.atualizadoEm).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`
      : 'Valores de fábrica (ainda não alterados).');
  }

  async function carregar() {
    try { mostrar(await chamar('/api/config/tributos')); } catch (e) { msg(e.message, 'erro'); }
  }

  async function salvar(corpo) {
    const botoes = [...formT.querySelectorAll('button')];
    botoes.forEach((b) => { b.disabled = true; });
    try {
      const p = await chamar('/api/admin/tributos', { method: 'PUT', body: JSON.stringify(corpo) });
      mostrar(p);
      msg('Padrões salvos. As notas novas já começam com eles.', 'ok');
      if (typeof carregarPadroesTributos === 'function') carregarPadroesTributos(); // tela da nota aberta
    } catch (e) {
      msg(e.message, 'erro');
    } finally {
      botoes.forEach((b) => { b.disabled = false; });
    }
  }

  formT.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const icmsPorUf = {};
    formT.querySelectorAll('[data-uf]').forEach((i) => { icmsPorUf[i.dataset.uf] = i.value; });
    salvar({
      baseIbsCbs: { excluirIcms: formT.excluirIcms.checked, excluirIss: formT.excluirIss.checked, outrasExclusoes: formT.outrasExclusoes.value },
      issPadrao: formT.issPadrao.value,
      icmsPorUf,
    });
  });
  $t('#tributos-fabrica').addEventListener('click', () => salvar({ fabrica: true }));

  // ---------------------------------------------------------------- Alíquotas de referência por decisão
  const formR = $t('#referencia-form');
  const msgR = (texto, tipoMsg) => { const m = $t('#referencia-msg'); m.textContent = texto || ''; m.className = `mensagem ${tipoMsg || ''}`; };
  const dataBr = (d) => (d ? d.split('-').reverse().join('/') : '—');
  const pctR = (v) => (v === null || v === undefined ? '—' : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`);
  let referencias = [];

  function limparR() {
    formR.reset();
    formR.id.value = '';
    formR.ativo.checked = true;
    $t('#referencia-salvar').textContent = 'Cadastrar decisão';
    $t('#referencia-titulo').textContent = 'Cadastrar decisão';
    $t('#referencia-cancelar').hidden = true;
  }

  function mostrarReferencias(lista) {
    referencias = lista;
    $t('#lista-referencias').innerHTML = lista.map((r) => `<tr>
      <td>${escT(r.decisao)}${r.observacao ? `<div class="memoria">${escT(r.observacao)}</div>` : ''}</td>
      <td>${dataBr(r.dataDecisao)}</td>
      <td>${dataBr(r.vigenciaInicio)}${r.vigenciaFim ? ` a ${dataBr(r.vigenciaFim)}` : ' em diante'}</td>
      <td>${r.testeInicio ? `${dataBr(r.testeInicio)}${r.testeFim ? ` a ${dataBr(r.testeFim)}` : ' em diante'}` : '—'}</td>
      <td class="v">${pctR(r.cbsReferencia)}</td><td class="v">${pctR(r.cbs)}</td>
      <td class="v">${pctR(r.ibsUf)}</td><td class="v">${pctR(r.ibsMun)}</td>
      <td>${r.ativo ? '<span class="selo ok">ativa</span>' : '<span class="selo">inativa</span>'}</td>
      <td class="links"><a href="#" data-editar="${escT(r.id)}">editar</a>
        <a href="#" data-alternar="${escT(r.id)}">${r.ativo ? 'inativar' : 'ativar'}</a></td>
    </tr>`).join('') || '<tr><td colspan="10" class="ajuda">Nenhuma decisão cadastrada.</td></tr>';
  }

  async function carregarReferencias() {
    try { mostrarReferencias(await chamar('/api/admin/tributos/referencias')); } catch (e) { msgR(e.message, 'erro'); }
  }

  async function gravarR(id, corpo) {
    const lista = await chamar(id ? `/api/admin/tributos/referencias/${id}` : '/api/admin/tributos/referencias',
      { method: id ? 'PUT' : 'POST', body: JSON.stringify(corpo) });
    mostrarReferencias(lista);
    if (typeof atualizarAliquotas === 'function') atualizarAliquotas(); // tela da nota aberta
  }

  formR.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = formR;
    const corpo = {
      decisao: f.decisao.value, dataDecisao: f.dataDecisao.value || null, vigenciaInicio: f.vigenciaInicio.value,
      vigenciaFim: f.vigenciaFim.value || null, testeInicio: f.testeInicio.value || null, testeFim: f.testeFim.value || null,
      cbsReferencia: f.cbsReferencia.value, cbs: f.cbs.value, ibsUf: f.ibsUf.value,
      ibsMun: f.ibsMun.value, observacao: f.observacao.value, ativo: f.ativo.checked,
    };
    try {
      await gravarR(f.id.value, corpo);
      msgR(f.id.value ? 'Decisão atualizada.' : 'Decisão cadastrada.', 'ok');
      limparR();
    } catch (e) { msgR(e.message, 'erro'); }
  });
  $t('#referencia-cancelar').addEventListener('click', () => { limparR(); msgR(''); });

  $t('#lista-referencias').addEventListener('click', async (ev) => {
    const a = ev.target;
    const r = referencias.find((x) => x.id === (a.dataset.editar || a.dataset.alternar));
    if (!r) return;
    ev.preventDefault();
    if (a.dataset.editar) {
      for (const k of ['id', 'decisao', 'dataDecisao', 'vigenciaInicio', 'vigenciaFim', 'testeInicio', 'testeFim', 'cbsReferencia', 'cbs', 'ibsUf', 'ibsMun', 'observacao']) {
        formR[k].value = r[k] ?? '';
      }
      formR.ativo.checked = r.ativo;
      $t('#referencia-salvar').textContent = 'Salvar alterações';
      $t('#referencia-titulo').textContent = `Editar decisão: ${r.decisao}`;
      $t('#referencia-cancelar').hidden = false;
      formR.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      try {
        await gravarR(r.id, { ...r, ativo: !r.ativo });
        msgR(r.ativo ? 'Decisão inativada: não entra mais no cálculo.' : 'Decisão ativada.', 'ok');
      } catch (e) { msgR(e.message, 'erro'); }
    }
  });

  // Carrega ao abrir a aba Configuração.
  document.querySelectorAll('.aba[data-aba="configuracao"]').forEach((b) => b.addEventListener('click', () => {
    carregar();
    carregarReferencias();
  }));
}());
