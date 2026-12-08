'use strict';
// Aba "Parceiros" (só o administrador): cadastro das empresas parceiras com nome, logo e ativo/inativo.
// As ativas aparecem no carrossel da página inicial da versão taxbraERP. Não há exclusão, só inativar.
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dataHora = (d) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—');
  const MAX_LOGO = 1024 * 1024;
  const form = $('#parceiro-form');
  if (!form) return;
  const msg = (t, tipo) => { const m = $('#parceiro-msg'); m.textContent = t || ''; m.className = `mensagem ${tipo || ''}`; };
  let lista = [];
  let sugerido = null; // logo escolhido entre as sugestões do site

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
      <td>${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>` : '—'}</td>
      <td><span class="selo ${p.ativo ? 'ok' : ''}">${p.ativo ? 'Ativo' : 'Inativo'}</span></td>
      <td class="sem-quebra">${dataHora(p.atualizadoEm)}</td>
      <td class="sem-quebra"><button type="button" class="sec" data-editar="${p.id}">Editar</button>
        <button type="button" class="sec" data-alternar="${p.id}">${p.ativo ? 'Inativar' : 'Ativar'}</button></td>
    </tr>`).join('') : '<tr><td colspan="6" class="ajuda">Nenhuma empresa parceira cadastrada.</td></tr>';
  }

  async function carregar() {
    try { lista = await chamar('/api/admin/parceiros'); mostrar(); } catch (e) {
      $('#lista-parceiros').innerHTML = `<tr><td colspan="6" class="erro-txt">${esc(e.message)}</td></tr>`;
    }
  }

  function limpar() {
    form.reset();
    form.id.value = '';
    form.ativo.checked = true;
    $('#parceiro-previa').hidden = true;
    limparSugestoes();
    $('#parceiro-salvar').textContent = 'Cadastrar parceiro';
    $('#parceiro-cancelar').hidden = true;
  }

  const lerArquivo = (arquivo) => new Promise((ok, falha) => {
    const leitor = new FileReader();
    leitor.onload = () => ok(String(leitor.result).replace(/^data:[^,]*,/, ''));
    leitor.onerror = () => falha(new Error('Não foi possível ler o arquivo.'));
    leitor.readAsDataURL(arquivo);
  });

  function limparSugestoes() {
    sugerido = null;
    const caixa = $('#parceiro-sugestoes');
    caixa.hidden = true;
    caixa.innerHTML = '';
  }

  const dataUrl = (s) => `data:${s.tipo};base64,${s.base64}`;
  let sugestoes = [];

  $('#parceiro-sugerir').addEventListener('click', async () => {
    const site = form.url.value.trim();
    if (!site) { msg('Informe o site da empresa e clique de novo em "Sugerir logo pelo site".', 'erro'); form.url.focus(); return; }
    const botao = $('#parceiro-sugerir');
    botao.disabled = true;
    botao.textContent = 'Procurando no site...';
    msg('');
    limparSugestoes();
    try {
      const r = await chamar('/api/admin/parceiros/sugerir-logo', { method: 'POST', body: JSON.stringify({ url: site }) });
      sugestoes = r.sugestoes;
      const caixa = $('#parceiro-sugestoes');
      caixa.innerHTML = `<p class="ajuda">Clique no logo que quer usar (ou envie o arquivo acima):</p>${sugestoes.map((s, i) => `
        <button type="button" class="parceiro-sugestao" data-sugestao="${i}" title="${esc(s.origem)}"><img src="${dataUrl(s)}" alt="Sugestão ${i + 1}"></button>`).join('')}`;
      caixa.hidden = false;
    } catch (e) { msg(e.message, 'erro'); } finally {
      botao.disabled = false;
      botao.textContent = 'Sugerir logo pelo site';
    }
  });

  $('#parceiro-sugestoes').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-sugestao]');
    if (!b) return;
    sugerido = sugestoes[Number(b.dataset.sugestao)];
    $$('#parceiro-sugestoes [data-sugestao]').forEach((x) => x.classList.toggle('sel', x === b));
    form.logo.value = '';
    const previa = $('#parceiro-previa');
    previa.querySelector('img').src = dataUrl(sugerido);
    previa.hidden = false;
    msg('Logo sugerido escolhido. Clique em salvar para gravar.');
  });

  form.logo.addEventListener('change', () => {
    if (form.logo.files[0]) { sugerido = null; $$('#parceiro-sugestoes [data-sugestao]').forEach((x) => x.classList.remove('sel')); }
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
    const corpo = { nome: form.nome.value.trim(), url: form.url.value.trim(), ativo: form.ativo.checked };
    const arq = form.logo.files[0];
    if (corpo.nome.length < 2) return msg('Informe o nome da empresa parceira.', 'erro');
    if (!id && !arq && !sugerido) return msg('Escolha o arquivo do logo ou use "Sugerir logo pelo site".', 'erro');
    if (arq && arq.size > MAX_LOGO) return msg('O logo pode ter até 1 MB.', 'erro');
    const botao = $('#parceiro-salvar');
    botao.disabled = true;
    try {
      if (arq) corpo.logo = { tipo: arq.type, base64: await lerArquivo(arq) };
      else if (sugerido) corpo.logo = { tipo: sugerido.tipo, base64: sugerido.base64 };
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
      form.url.value = p.url || '';
      form.ativo.checked = p.ativo;
      form.logo.value = '';
      limparSugestoes();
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

  // ------------------------------------------------ Aba Configuração: logo do site de cada endereço (Blend IT e taxbraERP)
  let marcas = [];

  function mostrarMarcas() {
    $('#logos-site').innerHTML = marcas.map((m) => `<form class="logo-site" data-marca="${esc(m.id)}" autocomplete="off">
      <div class="logo-site-cab"><strong>${esc(m.nome)}</strong> <small>chamado por ${esc(m.endereco)}</small>
        <span class="selo ${m.personalizado ? 'ok' : ''}">${m.personalizado ? 'Logo enviado por você' : 'Logo da marca'}</span></div>
      <div class="logo-site-versoes">
        <div><small>Versão clara (light)</small>
          <div class="parceiro-previa logo-site-previa" data-previa="logo"><img src="${esc(m.logoUrl)}" alt="Logo da versão clara de ${esc(m.nome)}"></div></div>
        <div><small>Versão escura (dark) ${m.logoEscuro ? '' : '· usa o mesmo logo'}</small>
          <div class="parceiro-previa logo-site-previa logo-previa-escura" data-previa="logoEscuro"><img src="${esc(m.logoEscuro ? m.logoEscuroUrl : m.logoUrl)}" alt="Logo da versão escura de ${esc(m.nome)}"></div></div>
      </div>
      <label>Novo logo da versão clara <small>(PNG, JPG, WEBP, GIF ou SVG, até 1 MB)</small> <input name="logo" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"></label>
      <label>Logo da versão escura <small>(opcional; sem ele, o logo acima vale para as duas)</small> <input name="logoEscuro" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"></label>
      <label>URL principal <small>(aberta ao clicar no logo)</small> <input name="url" type="text" inputmode="url" maxlength="300" value="${esc(m.url || m.urlPadrao)}" placeholder="${esc(m.urlPadrao)}"></label>
      <label>Tamanho do logo na página inicial <small>(%; 100 = tamanho atual, de 50 a 200)</small>
        <input name="tamanho" type="number" min="50" max="200" step="5" value="${Number(m.tamanhoLogo) || 100}"></label>
      <label>Tema <select name="tema">
        ${[['auto', 'Automático (segue o aparelho do usuário)'], ['claro', 'Claro (light)'], ['escuro', 'Escuro (dark)']]
          .map(([v, t]) => `<option value="${v}"${m.tema === v ? ' selected' : ''}>${t}</option>`).join('')}
      </select></label>
      <div class="logo-site-termo"><span>Termo de uso: <strong>${esc(m.termo.nome)}</strong> · versão ${esc(m.termo.versao)}
        · aceito por ${m.termo.aceites} ${m.termo.aceites === 1 ? 'usuário' : 'usuários'}</span>
        <a href="${esc(m.termo.url)}" target="_blank" rel="noopener">Ver o termo</a></div>
      <div class="acoes"><button type="submit">Salvar</button>
        ${m.personalizado ? '<button type="button" class="sec" data-padrao>Voltar ao logo padrão</button>' : ''}
        ${m.logoEscuro ? '<button type="button" class="sec" data-sem-escuro>Tirar o logo escuro</button>' : ''}</div>
      <p class="mensagem" role="status"></p>
    </form>`).join('');
  }

  async function carregarMarcas() {
    try { marcas = await chamar('/api/admin/marcas'); mostrarMarcas(); } catch (e) {
      $('#logos-site').innerHTML = `<p class="erro-txt">${esc(e.message)}</p>`;
    }
  }

  const avisoMarca = (f, t, tipo) => { const m = f.querySelector('.mensagem'); m.textContent = t || ''; m.className = `mensagem ${tipo || ''}`; };

  $('#logos-site').addEventListener('change', (ev) => {
    if (!['logo', 'logoEscuro'].includes(ev.target.name)) return;
    const arq = ev.target.files[0];
    if (arq) ev.target.form.querySelector(`[data-previa="${ev.target.name}"] img`).src = URL.createObjectURL(arq);
  });

  $('#logos-site').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const arq = f.logo.files[0];
    const arqEscuro = f.logoEscuro.files[0];
    if ((arq && arq.size > MAX_LOGO) || (arqEscuro && arqEscuro.size > MAX_LOGO)) return avisoMarca(f, 'O logo pode ter até 1 MB.', 'erro');
    const corpo = { url: f.url.value.trim(), tema: f.tema.value, tamanhoLogo: Number(f.tamanho.value) };
    const botao = f.querySelector('[type=submit]');
    botao.disabled = true;
    try {
      if (arq) corpo.logo = { tipo: arq.type, base64: await lerArquivo(arq) };
      if (arqEscuro) corpo.logoEscuro = { tipo: arqEscuro.type, base64: await lerArquivo(arqEscuro) };
      await chamar(`/api/admin/marcas/${f.dataset.marca}`, { method: 'PUT', body: JSON.stringify(corpo) });
      await carregarMarcas();
      avisoMarca($(`#logos-site [data-marca="${f.dataset.marca}"]`), 'Salvo. Já vale para quem abrir o site.', 'ok');
    } catch (e) { avisoMarca(f, e.message, 'erro'); botao.disabled = false; }
  });

  $('#logos-site').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-padrao], [data-sem-escuro]');
    if (!b) return;
    const f = b.form;
    const semEscuro = b.hasAttribute('data-sem-escuro');
    b.disabled = true;
    try {
      await chamar(`/api/admin/marcas/${f.dataset.marca}`, { method: 'PUT', body: JSON.stringify(semEscuro ? { logoEscuro: null } : { logo: null }) });
      await carregarMarcas();
      avisoMarca($(`#logos-site [data-marca="${f.dataset.marca}"]`),
        semEscuro ? 'Logo escuro retirado: o logo normal vale para as duas versões.' : 'Voltou ao logo padrão.', 'ok');
    } catch (e) { avisoMarca(f, e.message, 'erro'); b.disabled = false; }
  });

  window.parceirosAdmin = { carregar, carregarMarcas };
})();
