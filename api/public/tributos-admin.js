'use strict';

// Aba Configuração (administrador): padrões da base do IBS/CBS, ISS dos serviços e ICMS de cada UF.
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

  // Carrega ao abrir a aba Configuração.
  document.querySelectorAll('.aba[data-aba="configuracao"]').forEach((b) => b.addEventListener('click', carregar));
}());
