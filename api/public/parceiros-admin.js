'use strict';
// Aba "Parceiros" (só o administrador): cadastro das empresas parceiras com nome, logo e ativo/inativo.
// As ativas aparecem no carrossel da página inicial da versão taxbraERP. Não há exclusão, só inativar.
(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dataHora = (d) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—');
  const MAX_LOGO = 1024 * 1024;
  const form = $('#parceiro-form');
  if (!form) return;
  const msg = (t, tipo) => { const m = $('#parceiro-msg'); m.textContent = t || ''; m.className = `mensagem ${tipo || ''}`; };
  let lista = [];

  async function chamar(caminho, opcoes = {}) {
    const r = await fetch(caminho, { ...opcoes, headers: opcoes.body ? { 'Content-Type': 'application/json' } : {} });
    let corpo = null;
    try { corpo = await r.json(); } catch { /* sem corpo */ }
    if (!r.ok) throw new Error(corpo?.erro || `Erro ${r.status}`);
    return corpo;
  }

  function mostrar() {
    $('#lista-parceiros').innerHTML = lista.length ? lista.map((p) => `<tr>
      <td class="parceiro-logo">${p.logoUrl ? `<img src="${esc(p.logoUrl)}" alt="">` : '—'}</td>
      <td>${esc(p.nome)}</td>
      <td><span class="selo ${p.ativo ? 'ok' : ''}">${p.ativo ? 'Ativo' : 'Inativo'}</span></td>
      <td class="sem-quebra">${dataHora(p.atualizadoEm)}</td>
      <td class="sem-quebra"><button type="button" class="sec" data-editar="${p.id}">Editar</button>
        <button type="button" class="sec" data-alternar="${p.id}">${p.ativo ? 'Inativar' : 'Ativar'}</button></td>
    </tr>`).join('') : '<tr><td colspan="5" class="ajuda">Nenhuma empresa parceira cadastrada.</td></tr>';
  }

  async function carregar() {
    try { lista = await chamar('/api/admin/parceiros'); mostrar(); } catch (e) {
      $('#lista-parceiros').innerHTML = `<tr><td colspan="5" class="erro-txt">${esc(e.message)}</td></tr>`;
    }
  }

  function limpar() {
    form.reset();
    form.id.value = '';
    form.ativo.checked = true;
    $('#parceiro-previa').hidden = true;
    $('#parceiro-salvar').textContent = 'Cadastrar parceiro';
    $('#parceiro-cancelar').hidden = true;
  }

  const lerArquivo = (arquivo) => new Promise((ok, falha) => {
    const leitor = new FileReader();
    leitor.onload = () => ok(String(leitor.result).replace(/^data:[^,]*,/, ''));
    leitor.onerror = () => falha(new Error('Não foi possível ler o arquivo.'));
    leitor.readAsDataURL(arquivo);
  });

  form.logo.addEventListener('change', () => {
    const arq = form.logo.files[0];
    const previa = $('#parceiro-previa');
    if (!arq) { previa.hidden = true; return; }
    previa.querySelector('img').src = URL.createObjectURL(arq);
    previa.hidden = false;
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    msg('');
    const id = form.id.value;
    const corpo = { nome: form.nome.value.trim(), ativo: form.ativo.checked };
    const arq = form.logo.files[0];
    if (corpo.nome.length < 2) return msg('Informe o nome da empresa parceira.', 'erro');
    if (!id && !arq) return msg('Escolha o arquivo do logo.', 'erro');
    if (arq && arq.size > MAX_LOGO) return msg('O logo pode ter até 1 MB.', 'erro');
    const botao = $('#parceiro-salvar');
    botao.disabled = true;
    try {
      if (arq) corpo.logo = { tipo: arq.type, base64: await lerArquivo(arq) };
      await chamar(id ? `/api/admin/parceiros/${id}` : '/api/admin/parceiros', { method: id ? 'PUT' : 'POST', body: JSON.stringify(corpo) });
      msg(id ? 'Parceiro atualizado.' : 'Parceiro cadastrado.', 'ok');
      limpar();
      await carregar();
    } catch (e) { msg(e.message, 'erro'); } finally { botao.disabled = false; }
  });

  $('#parceiro-cancelar').addEventListener('click', () => { limpar(); msg(''); });
  $('#parceiros-atualizar').addEventListener('click', carregar);

  $('#lista-parceiros').addEventListener('click', async (ev) => {
    const editar = ev.target.closest('[data-editar]');
    const alternar = ev.target.closest('[data-alternar]');
    if (editar) {
      const p = lista.find((x) => String(x.id) === editar.dataset.editar);
      if (!p) return;
      form.id.value = p.id;
      form.nome.value = p.nome;
      form.ativo.checked = p.ativo;
      form.logo.value = '';
      const previa = $('#parceiro-previa');
      previa.hidden = !p.logoUrl;
      if (p.logoUrl) previa.querySelector('img').src = p.logoUrl;
      $('#parceiro-salvar').textContent = 'Salvar alterações';
      $('#parceiro-cancelar').hidden = false;
      msg('Editando. Escolha um arquivo só se quiser trocar o logo.');
      form.nome.focus();
    } else if (alternar) {
      const p = lista.find((x) => String(x.id) === alternar.dataset.alternar);
      if (!p) return;
      alternar.disabled = true;
      try {
        await chamar(`/api/admin/parceiros/${p.id}`, { method: 'PUT', body: JSON.stringify({ ativo: !p.ativo }) });
        await carregar();
      } catch (e) { msg(e.message, 'erro'); alternar.disabled = false; }
    }
  });

  window.parceirosAdmin = { carregar };
})();
