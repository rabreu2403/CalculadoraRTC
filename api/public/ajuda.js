'use strict';

// Central de ajuda: botão flutuante em todas as telas logadas, janela para abrir chamado
// (dúvida com especialista SAP, sugestão ou erro) com texto e imagens coladas (Ctrl+V) ou anexadas,
// e, na tela principal, a aba Ajuda com as conversas. A equipe de suporte vê todos os chamados.
// Mensagem nova aparece como um número vermelho no botão flutuante e na aba.

(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dataHora = (d) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '');
  const MAX_IMAGENS = 3;
  const MAX_BYTES = 2 * 1024 * 1024;
  const LADO_MAX = 1920; // imagens maiores são reduzidas antes de enviar

  // Versão taxbraERP (Secret URL_OWNER): especialistas em SAP e Oracle, sem citar a Blend IT.
  const TAXBRA = document.documentElement.dataset.marca === 'taxbraerp';
  const ESPECIALISTAS = TAXBRA ? 'especialistas em SAP e Oracle' : 'especialistas SAP';
  const TIPOS = {
    duvida: { nome: 'Dúvida', titulo: 'Tirar dúvida', desc: `com os ${ESPECIALISTAS}`, placeholder: `Qual é a sua dúvida? Conte o cenário (operação, NCM/NBS, cClassTrib, regime) para os ${ESPECIALISTAS} responderem.` },
    sugestao: { nome: 'Sugestão', titulo: 'Sugerir melhoria', desc: 'ou nova funcionalidade', placeholder: 'O que você gostaria que a ferramenta fizesse? Como isso ajudaria no seu dia a dia?' },
    erro: { nome: 'Erro', titulo: 'Reportar erro', desc: 'algo não funcionou', placeholder: 'O que você fez, o que esperava e o que aconteceu? Se puder, cole um print da tela (Ctrl+V).' },
    // Chega só pelo formulário "Falar com um especialista" da página /inicio (não aparece na janela de novo chamado).
    especialista: { nome: 'Contato de especialista', titulo: 'Solicitação de Contato de Especialista', so_suporte: true },
  };
  const STATUS = { aberto: 'Aberto', em_andamento: 'Em andamento', resolvido: 'Resolvido' };

  async function api(caminho, opcoes = {}) {
    const r = await fetch(caminho, {
      ...opcoes,
      headers: opcoes.body ? { 'Content-Type': 'application/json' } : {},
      body: opcoes.body ? JSON.stringify(opcoes.body) : undefined,
    });
    let corpo = null;
    try { corpo = await r.json(); } catch { /* sem corpo */ }
    if (!r.ok) {
      let texto = corpo?.erro || (r.status === 413 ? 'Mensagem grande demais.' : `Erro ${r.status}`);
      if (r.status === 404 && corpo?.erro === 'Recurso não encontrado') {
        texto = 'A central de ajuda ainda não está ativa no servidor. Atualize e reinicie o app (npm run atualizar, Stop/Run e Redeploy).';
      }
      const e = new Error(texto);
      e.status = r.status;
      throw e;
    }
    return corpo;
  }

  /** Texto com quebras de linha e links clicáveis. */
  function textoHtml(t) {
    return esc(t).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  }

  // ------------------------------------------------------------------ Imagens

  function lerArquivo(arquivo) {
    return new Promise((ok, falha) => {
      const fr = new FileReader();
      fr.onload = () => ok(fr.result);
      fr.onerror = () => falha(new Error('Não foi possível ler a imagem.'));
      fr.readAsDataURL(arquivo);
    });
  }

  function carregarImagem(url) {
    return new Promise((ok, falha) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = () => falha(new Error('Arquivo de imagem inválido.'));
      img.src = url;
    });
  }

  const bytesDe = (dataUrl) => Math.floor((dataUrl.length - dataUrl.indexOf(',') - 1) * 3 / 4);

  /** Prepara a imagem: reduz as grandes (prints de tela em 4K, fotos) para caber no limite. */
  async function prepararImagem(arquivo) {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(arquivo.type)) throw new Error(`"${arquivo.name || 'arquivo'}" não é imagem PNG, JPEG, GIF ou WebP.`);
    const original = await lerArquivo(arquivo);
    const img = await carregarImagem(original);
    const grande = Math.max(img.naturalWidth, img.naturalHeight) > LADO_MAX;
    if (arquivo.type === 'image/gif' || (!grande && arquivo.size <= MAX_BYTES)) {
      if (arquivo.size > MAX_BYTES) throw new Error(`"${arquivo.name}" tem mais de 2 MB.`);
      return { nome: arquivo.name || 'print.png', dados: original, previa: original };
    }
    const escala = Math.min(1, LADO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * escala);
    c.height = Math.round(img.naturalHeight * escala);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    // Print de tela costuma ficar menor e mais nítido em PNG; se não couber, vai em JPEG.
    let dados = arquivo.type === 'image/png' ? c.toDataURL('image/png') : '';
    let nome = arquivo.name || 'print.png';
    if (!dados || bytesDe(dados) > MAX_BYTES) {
      for (const q of [0.88, 0.75, 0.6]) {
        dados = c.toDataURL('image/jpeg', q);
        if (bytesDe(dados) <= MAX_BYTES) break;
      }
      nome = nome.replace(/\.\w+$/, '') + '.jpg';
    }
    if (bytesDe(dados) > MAX_BYTES) throw new Error(`"${arquivo.name}" continua acima de 2 MB mesmo reduzida.`);
    return { nome, dados, previa: dados };
  }

  /**
   * Liga a uma área: colar (Ctrl+V), arrastar e o botão "Anexar imagem". As imagens ficam em lista[].
   * aoMudar() redesenha as miniaturas; aoErro(msg) mostra o problema.
   */
  function ligarImagens({ area, alvoColar, botao, entrada, miniaturas, lista, aoErro }) {
    const desenhar = () => {
      miniaturas.innerHTML = lista.map((im, i) => `<div class="ajd-mini"><img src="${im.previa}" alt="">
        <button type="button" data-remover="${i}" title="Remover imagem" aria-label="Remover imagem">✕</button><small>${esc(im.nome)}</small></div>`).join('');
    };
    async function adicionar(arquivos) {
      aoErro('');
      for (const a of arquivos) {
        if (lista.length >= MAX_IMAGENS) { aoErro(`Envie no máximo ${MAX_IMAGENS} imagens por mensagem.`); break; }
        try { lista.push(await prepararImagem(a)); } catch (e) { aoErro(e.message); }
        desenhar();
      }
    }
    alvoColar.addEventListener('paste', (ev) => {
      const arquivos = [...(ev.clipboardData?.items || [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile()).filter(Boolean);
      if (!arquivos.length) return;
      ev.preventDefault();
      adicionar(arquivos);
    });
    botao.addEventListener('click', () => entrada.click());
    entrada.addEventListener('change', () => { adicionar([...entrada.files]); entrada.value = ''; });
    area.addEventListener('dragover', (ev) => { ev.preventDefault(); area.classList.add('arrastando'); });
    area.addEventListener('dragleave', () => area.classList.remove('arrastando'));
    area.addEventListener('drop', (ev) => {
      ev.preventDefault();
      area.classList.remove('arrastando');
      adicionar([...(ev.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/')));
    });
    miniaturas.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-remover]');
      if (!b) return;
      lista.splice(Number(b.dataset.remover), 1);
      desenhar();
    });
    return { limpar() { lista.length = 0; desenhar(); }, desenhar };
  }

  const blocoImagens = (prefixo) => `
    <div class="ajd-imagens" id="${prefixo}-area">
      <div class="ajd-imagens-linha">
        <button type="button" class="ajd-sec" id="${prefixo}-anexar">Anexar imagem</button>
        <p class="ajd-ajuda">Ou cole um print com <strong>Ctrl+V</strong> (no Mac, ⌘+V) ou arraste aqui. Até ${MAX_IMAGENS} imagens de até 2 MB.</p>
      </div>
      <div class="ajd-miniaturas" id="${prefixo}-mini"></div>
      <input type="file" id="${prefixo}-arquivo" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden>
    </div>`;

  // ------------------------------------------------------------------ Aviso de mensagem nova

  let resumo = { naoLidas: 0, suporte: false };
  const tituloOriginal = document.title;
  const temAba = () => Boolean(document.getElementById('aba-ajuda'));

  function mostrarAviso() {
    const n = resumo.naoLidas || 0;
    const texto = n > 99 ? '99+' : String(n);
    document.querySelectorAll('[data-ajd-badge]').forEach((b) => { b.textContent = texto; b.hidden = n === 0; });
    const flutuante = $('#ajd-flutuante');
    if (flutuante) {
      flutuante.classList.toggle('tem-novas', n > 0);
      $('button', flutuante).title = n ? `Ajuda: ${n} conversa(s) com mensagem nova` : 'Ajuda: dúvidas, sugestões e erros';
    }
    const link = $('#ajd-ver-chamados');
    if (link) link.textContent = resumo.suporte ? (n ? `Central de suporte (${n} com mensagem nova)` : 'Central de suporte') : (n ? `Meus chamados (${n} com resposta nova)` : 'Meus chamados');
    document.title = n ? `(${n}) ${tituloOriginal}` : tituloOriginal;
  }

  async function atualizarResumo() {
    try {
      const anterior = resumo.naoLidas;
      resumo = await api('/api/ajuda/resumo');
      montarFlutuante();
      mostrarAviso();
      if (resumo.naoLidas !== anterior && abaVisivel()) carregarLista();
    } catch (e) {
      if (e.status === 401) { pararAvisos(); return; }
      // Sem o aviso (servidor ainda na versão antiga, banco fora do ar), o botão aparece mesmo assim.
      montarFlutuante();
    }
  }

  let relogio = null;
  function iniciarAvisos() {
    atualizarResumo();
    relogio = setInterval(() => { if (!document.hidden) atualizarResumo(); }, 45000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) atualizarResumo(); });
  }
  function pararAvisos() { clearInterval(relogio); relogio = null; }

  // ------------------------------------------------------------------ Botão flutuante e novo chamado

  function montarFlutuante() {
    if ($('#ajd-flutuante')) return;
    const caixa = document.createElement('div');
    caixa.className = 'ajd ajd-flutuante';
    caixa.id = 'ajd-flutuante';
    caixa.innerHTML = `<button type="button" aria-haspopup="dialog">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>
      <span class="ajd-rotulo">Ajuda</span></button>
      <span class="ajd-badge" data-ajd-badge hidden>0</span>`;
    document.body.appendChild(caixa);
    $('button', caixa).addEventListener('click', abrirNovo);
  }

  let dialogo = null;
  const novasImagens = [];
  let imagensNovo = null;

  function montarDialogo() {
    if (dialogo) return;
    dialogo = document.createElement('dialog');
    dialogo.className = 'ajd ajd-dialogo';
    dialogo.setAttribute('aria-labelledby', 'ajd-titulo');
    dialogo.innerHTML = `
      <div class="ajd-topo"><strong id="ajd-titulo">Como podemos ajudar?</strong>
        <button type="button" class="ajd-sec ajd-fechar" aria-label="Fechar">✕</button></div>
      <form class="ajd-corpo" id="ajd-form" novalidate>
        <fieldset class="ajd-tipos">
          <legend>O que você precisa?</legend>
          ${Object.entries(TIPOS).filter(([, t]) => !t.so_suporte).map(([k, t], i) => `<label class="ajd-tipo"><input type="radio" name="tipo" value="${k}"${i === 0 ? ' checked' : ''}>
            <strong>${t.titulo}</strong><span>${t.desc}</span></label>`).join('')}
        </fieldset>
        <label>Assunto <input name="assunto" maxlength="120" placeholder="Resumo em poucas palavras"></label>
        <label>Mensagem <textarea name="texto" rows="6" maxlength="8000"></textarea></label>
        ${blocoImagens('ajd-novo')}
        <p class="ajd-msg" id="ajd-msg" role="status"></p>
      </form>
      <div class="ajd-rodape">
        <a href="/#ajuda" id="ajd-ver-chamados">Meus chamados</a>
        <button type="submit" form="ajd-form" id="ajd-enviar">Enviar</button>
      </div>`;
    document.body.appendChild(dialogo);
    const form = $('#ajd-form', dialogo);
    const msg = (t, tipo) => { const m = $('#ajd-msg', dialogo); m.textContent = t || ''; m.className = `ajd-msg ${tipo || ''}`; };
    const trocarTipo = () => { form.texto.placeholder = TIPOS[form.tipo.value].placeholder; };
    form.addEventListener('change', (ev) => { if (ev.target.name === 'tipo') trocarTipo(); });
    trocarTipo();
    imagensNovo = ligarImagens({
      area: $('#ajd-novo-area', dialogo), alvoColar: dialogo, botao: $('#ajd-novo-anexar', dialogo), entrada: $('#ajd-novo-arquivo', dialogo),
      miniaturas: $('#ajd-novo-mini', dialogo), lista: novasImagens, aoErro: (t) => msg(t, 'erro'),
    });
    $('.ajd-fechar', dialogo).addEventListener('click', () => dialogo.close());
    $('#ajd-ver-chamados', dialogo).addEventListener('click', (ev) => {
      if (!temAba()) return; // em outra tela, o link leva à tela principal
      ev.preventDefault();
      dialogo.close();
      abrirAbaAjuda();
    });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!form.texto.value.trim() && !novasImagens.length) { msg('Escreva a mensagem ou cole uma imagem.', 'erro'); form.texto.focus(); return; }
      const botao = $('#ajd-enviar', dialogo);
      botao.disabled = true;
      msg('Enviando...');
      try {
        const c = await api('/api/ajuda/chamados', {
          method: 'POST',
          body: {
            tipo: form.tipo.value, assunto: form.assunto.value, texto: form.texto.value,
            imagens: novasImagens.map((i) => ({ nome: i.nome, dados: i.dados })), pagina: location.pathname + location.hash,
          },
        });
        form.reset();
        trocarTipo();
        imagensNovo.limpar();
        msg('');
        mostrarSucesso(c);
        if (abaVisivel()) carregarLista();
      } catch (e) {
        msg(e.message, 'erro');
      } finally {
        botao.disabled = false;
      }
    });
    dialogo.addEventListener('close', () => {
      const s = $('.ajd-sucesso', dialogo);
      if (s) { s.remove(); form.hidden = false; $('#ajd-enviar', dialogo).hidden = false; }
    });
  }

  function mostrarSucesso(c) {
    const form = $('#ajd-form', dialogo);
    form.hidden = true;
    $('#ajd-enviar', dialogo).hidden = true;
    const s = document.createElement('div');
    s.className = 'ajd-corpo';
    s.innerHTML = `<div class="ajd-sucesso"><p><strong>Chamado #${c.numero} registrado.</strong></p>
      <p>A equipe de suporte vai responder por aqui, na aba <strong>Ajuda</strong>. Quando chegar resposta, o botão de ajuda mostra um aviso vermelho.</p>
      <button type="button" id="ajd-abrir-conversa">Abrir a conversa</button> <button type="button" class="ajd-sec" id="ajd-outro">Abrir outro chamado</button></div>`;
    s.classList.add('ajd-sucesso-caixa');
    form.after(s);
    $('#ajd-abrir-conversa', s).addEventListener('click', () => {
      dialogo.close();
      if (temAba()) abrirAbaAjuda(c.id);
      else location.href = `/#ajuda/${c.id}`;
    });
    $('#ajd-outro', s).addEventListener('click', () => { s.remove(); form.hidden = false; $('#ajd-enviar', dialogo).hidden = false; });
  }

  function abrirNovo() {
    montarDialogo();
    mostrarAviso();
    dialogo.showModal();
    setTimeout(() => $('#ajd-form', dialogo).assunto.focus(), 30);
  }

  // ------------------------------------------------------------------ Aba Ajuda (tela principal)

  let chamados = [];
  let aberto = null; // chamado aberto na conversa
  let suporte = false;
  const respostaImagens = [];
  let imagensResposta = null;

  const abaVisivel = () => temAba() && !document.getElementById('aba-ajuda').classList.contains('oculto');

  function abrirAbaAjuda(id) {
    if (id) history.replaceState(null, '', `#ajuda/${id}`);
    const botao = document.querySelector('.aba[data-aba="ajuda"]');
    if (botao && !abaVisivel()) botao.click(); // app.js troca o painel e chama aoAbrirAba(), que abre o chamado do endereço
    else if (id) abrirChamado(id);
  }

  function montarAba() {
    const raiz = document.getElementById('ajd-aba');
    if (!raiz || raiz.dataset.pronto) return;
    raiz.dataset.pronto = '1';
    raiz.innerHTML = `
      <div class="ajd-coluna-lista">
        <div class="ajd-lista-topo">
          <div class="ajd-linha"><h2 id="ajd-lista-titulo">Meus chamados</h2><button type="button" id="ajd-novo">Novo chamado</button></div>
          <div class="ajd-modo" id="ajd-modo" hidden></div>
          <div class="ajd-filtros">
            <select id="ajd-filtro-dono" aria-label="De quem" hidden>
              <option value="outros">Chamados dos usuários</option><option value="">Todos (inclui os meus)</option><option value="meus">Só os que eu abri</option></select>
            <input type="search" id="ajd-busca" placeholder="Buscar" aria-label="Buscar chamado">
            <select id="ajd-filtro-status" aria-label="Status"><option value="">Todos os status</option>
              ${Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
            <select id="ajd-filtro-tipo" aria-label="Tipo"><option value="">Todos os tipos</option>
              ${Object.entries(TIPOS).map(([k, t]) => `<option value="${k}">${t.nome}</option>`).join('')}</select>
            <label class="ajd-marcar"><input type="checkbox" id="ajd-filtro-novas"> Só com mensagem nova</label>
          </div>
        </div>
        <ul class="ajd-lista" id="ajd-lista"><li class="ajd-vazio">Carregando...</li></ul>
      </div>
      <div class="ajd-conversa" id="ajd-conversa">
        <div class="ajd-conversa-vazia"><div><p><strong>Dúvidas, sugestões e erros</strong></p>
          <p>Escolha um chamado na lista ou abra um novo. ${TAXBRA ? 'Os especialistas em SAP e Oracle respondem por aqui.' : 'Os especialistas SAP da Blend IT respondem por aqui.'}</p></div></div>
      </div>`;
    $('#ajd-novo', raiz).addEventListener('click', abrirNovo);
    ['ajd-busca', 'ajd-filtro-dono', 'ajd-filtro-status', 'ajd-filtro-tipo', 'ajd-filtro-novas'].forEach((id) =>
      document.getElementById(id).addEventListener(id === 'ajd-busca' ? 'input' : 'change', desenharLista));
    $('#ajd-lista', raiz).addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-chamado]');
      if (b) abrirChamado(b.dataset.chamado);
    });
  }

  function filtrados() {
    const busca = ($('#ajd-busca')?.value || '').trim().toLowerCase();
    const st = $('#ajd-filtro-status')?.value;
    const tp = $('#ajd-filtro-tipo')?.value;
    const novas = $('#ajd-filtro-novas')?.checked;
    const dono = suporte ? $('#ajd-filtro-dono')?.value : '';
    return chamados.filter((c) => (!dono || (dono === 'meus' ? c.meu : !c.meu)) && (!st || c.status === st) && (!tp || c.tipo === tp) && (!novas || c.naoLida)
      && (!busca || [`#${c.numero}`, c.assunto, c.usuario?.nome, c.usuario?.email, c.ultimaMensagem?.texto]
        .some((v) => String(v || '').toLowerCase().includes(busca))));
  }

  function desenharLista() {
    const ul = $('#ajd-lista');
    if (!ul) return;
    const lista = filtrados();
    $('#ajd-lista-titulo').textContent = suporte ? 'Central de suporte' : 'Meus chamados';
    $('#ajd-filtro-dono').hidden = !suporte;
    const modo = $('#ajd-modo');
    modo.hidden = !suporte;
    if (suporte) {
      const dosUsuarios = chamados.filter((c) => !c.meu);
      const conta = (f) => dosUsuarios.filter(f).length;
      modo.innerHTML = `<strong>Modo suporte:</strong> você vê e responde os chamados de <strong>todos os usuários</strong>.
        <span>${conta((c) => c.status === 'aberto')} aberto(s) · ${conta((c) => c.status === 'em_andamento')} em andamento · ${conta((c) => c.naoLida)} com mensagem nova</span>`;
    }
    if (!chamados.length) {
      ul.innerHTML = `<li class="ajd-vazio">${suporte
        ? 'Nenhum chamado ainda. Quando um usuário abrir uma dúvida, sugestão ou erro, ele aparece aqui e o botão Ajuda mostra um aviso vermelho.'
        : 'Você ainda não abriu chamados. Use "Novo chamado" ou o botão Ajuda no canto da tela.'}</li>`;
      return;
    }
    const vazio = suporte && $('#ajd-filtro-dono').value === 'outros' && !lista.length && chamados.some((c) => c.meu)
      ? 'Nenhum chamado de outros usuários. Os que você mesmo abriu estão em "Todos (inclui os meus)".' : 'Nenhum chamado com esses filtros.';
    ul.innerHTML = lista.map((c) => `<li><button type="button" class="ajd-item${c.naoLida ? ' nova' : ''}${aberto?.id === c.id ? ' sel' : ''}" data-chamado="${c.id}">
      <div class="ajd-item-topo"><span>#${c.numero} · ${esc(TIPOS[c.tipo]?.nome || c.tipo)}${suporte && c.usuario ? ` · ${c.meu ? 'aberto por você' : esc(c.usuario.nome)}` : ''}</span>
        <span class="ajd-selo ${c.status}">${esc(STATUS[c.status])}</span></div>
      <div class="ajd-item-assunto">${esc(c.assunto)}</div>
      <div class="ajd-item-previa">${c.ultimaMensagem ? `${c.ultimaMensagem.deSuporte ? 'Suporte: ' : ''}${esc(c.ultimaMensagem.texto || '(imagem)')}` : ''}</div>
      <div class="ajd-item-topo"><span>${dataHora(c.atualizadoEm)}</span>${c.naoLida ? '<span class="ajd-selo erro">mensagem nova</span>' : ''}</div>
    </button></li>`).join('') || `<li class="ajd-vazio">${vazio}</li>`;
  }

  async function carregarLista() {
    if (!temAba()) return;
    montarAba();
    try {
      const r = await api('/api/ajuda/chamados');
      suporte = r.suporte;
      chamados = r.chamados;
      desenharLista();
      // Se a conversa aberta mudou (resposta nova), recarrega.
      if (aberto) {
        const atual = chamados.find((c) => c.id === aberto.id);
        if (atual && (atual.naoLida || atual.atualizadoEm !== aberto.atualizadoEm)) abrirChamado(aberto.id, true);
      }
    } catch (e) {
      $('#ajd-lista').innerHTML = `<li class="ajd-vazio">${esc(e.message)}</li>`;
    }
  }

  async function abrirChamado(id, silencioso) {
    montarAba();
    const caixa = $('#ajd-conversa');
    const rascunho = silencioso && aberto?.id === id ? $('#ajd-resp-texto')?.value : '';
    if (!silencioso) caixa.innerHTML = '<div class="ajd-conversa-vazia">Carregando...</div>';
    try {
      const c = await api(`/api/ajuda/chamados/${encodeURIComponent(id)}`);
      aberto = c;
      if (!silencioso) respostaImagens.length = 0;
      desenharConversa(c, rascunho);
      const item = chamados.find((x) => x.id === id);
      if (item) { item.naoLida = false; item.atualizadoEm = c.atualizadoEm; item.status = c.status; }
      desenharLista();
      document.getElementById('ajd-aba').classList.add('com-conversa');
      if (location.hash !== `#ajuda/${id}`) history.replaceState(null, '', `#ajuda/${id}`);
      atualizarResumo();
    } catch (e) {
      caixa.innerHTML = `<div class="ajd-conversa-vazia">${esc(e.message)}</div>`;
    }
  }

  function desenharConversa(c, rascunho = '') {
    const caixa = $('#ajd-conversa');
    const podeStatus = c.suporte && !c.meu;
    const mudaStatus = c.suporte; // o suporte muda o status de qualquer chamado, inclusive dos que ele abriu
    caixa.innerHTML = `
      <div class="ajd-conversa-topo">
        <button type="button" class="ajd-sec ajd-voltar" id="ajd-voltar">← Chamados</button>
        <div class="ajd-linha"><h2>#${c.numero} · ${esc(c.assunto)}</h2>
          ${mudaStatus
    ? `<label class="ajd-meta">Status <select id="ajd-status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === c.status ? ' selected' : ''}>${v}</option>`).join('')}</select></label>`
    : `<span class="ajd-selo ${c.status}">${esc(STATUS[c.status])}</span>`}
        </div>
        <div class="ajd-meta"><span class="ajd-selo">${esc(TIPOS[c.tipo]?.titulo || c.tipo)}</span>
          <span>aberto em ${dataHora(c.criadoEm)}</span>
          ${c.suporte && c.usuario ? `<span>· ${esc(c.usuario.nome)}${c.usuario.visitante ? ' (visitante, sem conta)' : ''} &lt;<a href="mailto:${esc(c.usuario.email)}">${esc(c.usuario.email)}</a>&gt;</span>` : ''}
        </div>
        ${c.suporte && c.contato ? `<div class="ajd-meta ajd-contato"><strong>Contato:</strong> <span>${esc(c.contato.nome)}</span>
          <span>· Tel. <a href="tel:${esc(String(c.contato.telefone || '').replace(/[^\d+]/g, ''))}">${esc(c.contato.telefone)}</a></span>
          <span>· <a href="mailto:${esc(c.contato.email)}">${esc(c.contato.email)}</a></span></div>` : ''}
        ${c.suporte && c.meu ? `<p class="ajd-aviso-proprio">Este chamado foi aberto por você, então aqui você escreve como usuário.
          Para responder como suporte, o chamado precisa ser de outra conta (para testar, abra um chamado com outro usuário).</p>` : ''}
        ${c.suporte && (c.pagina || c.navegador) ? `<details class="ajd-tecnico"><summary>Dados técnicos</summary>
          ${c.pagina ? `<div>Tela: <code>${esc(c.pagina)}</code></div>` : ''}${c.navegador ? `<div>Navegador: <code>${esc(c.navegador)}</code></div>` : ''}</details>` : ''}
      </div>
      <div class="ajd-mensagens" id="ajd-mensagens">
        ${c.mensagens.map((m) => `<div class="ajd-bolha${m.minha ? ' minha' : ''}${m.deSuporte ? ' suporte' : ''}">
          <div class="ajd-bolha-autor"><span>${esc(m.minha ? 'Você' : m.autor)}${m.deSuporte && c.suporte ? ' · suporte' : ''}</span><span>${dataHora(m.criadoEm)}</span></div>
          ${m.texto ? `<div class="ajd-bolha-texto">${textoHtml(m.texto)}</div>` : ''}
          ${m.anexos.length ? `<div class="ajd-bolha-anexos">${m.anexos.map((a) => `<a href="${a.url}" target="_blank" rel="noopener" title="${esc(a.nome)}">
            <img src="${a.url}" alt="${esc(a.nome)}" loading="lazy"></a>`).join('')}</div>` : ''}
        </div>`).join('')}
      </div>
      <form class="ajd-resposta" id="ajd-resposta" novalidate>
        <textarea id="ajd-resp-texto" rows="3" maxlength="8000" placeholder="${c.status === 'resolvido' && !podeStatus ? 'Escreva para reabrir o chamado' : 'Escreva a sua mensagem'}"
          aria-label="Mensagem"></textarea>
        ${blocoImagens('ajd-resp')}
        <div class="ajd-linha"><p class="ajd-msg" id="ajd-resp-msg" role="status"></p>
          <div class="ajd-acoes">
            ${!mudaStatus && c.meu ? (c.status === 'resolvido'
    ? '<button type="button" class="ajd-sec" data-status="aberto">Reabrir</button>'
    : '<button type="button" class="ajd-sec" data-status="resolvido">Marcar como resolvido</button>') : ''}
            <button type="submit" id="ajd-resp-enviar">${podeStatus ? 'Responder' : 'Enviar'}</button>
          </div></div>
      </form>`;
    const lista = $('#ajd-mensagens');
    lista.scrollTop = lista.scrollHeight;
    const form = $('#ajd-resposta');
    const texto = $('#ajd-resp-texto');
    texto.value = rascunho || '';
    const msg = (t, tipo) => { const m = $('#ajd-resp-msg'); m.textContent = t || ''; m.className = `ajd-msg ${tipo || ''}`; };
    imagensResposta = ligarImagens({
      area: $('#ajd-resp-area'), alvoColar: form, botao: $('#ajd-resp-anexar'), entrada: $('#ajd-resp-arquivo'),
      miniaturas: $('#ajd-resp-mini'), lista: respostaImagens, aoErro: (t) => msg(t, 'erro'),
    });
    imagensResposta.desenhar(); // ao redesenhar por causa de uma resposta nova, as imagens já coladas continuam
    $('#ajd-voltar').addEventListener('click', () => {
      document.getElementById('ajd-aba').classList.remove('com-conversa');
      aberto = null;
      history.replaceState(null, '', '#ajuda');
      desenharLista();
    });
    texto.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) form.requestSubmit(); });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!texto.value.trim() && !respostaImagens.length) { msg('Escreva a mensagem ou cole uma imagem.', 'erro'); return; }
      const botao = $('#ajd-resp-enviar');
      botao.disabled = true;
      msg('Enviando...');
      try {
        await api(`/api/ajuda/chamados/${c.id}/mensagens`, {
          method: 'POST', body: { texto: texto.value, imagens: respostaImagens.map((i) => ({ nome: i.nome, dados: i.dados })) },
        });
        respostaImagens.length = 0;
        texto.value = '';
        await abrirChamado(c.id, true);
        carregarLista();
      } catch (e) {
        msg(e.message, 'erro');
        botao.disabled = false;
      }
    });
    const mudarStatus = async (status) => {
      try {
        await api(`/api/ajuda/chamados/${c.id}`, { method: 'PATCH', body: { status } });
        await abrirChamado(c.id, true);
        carregarLista();
      } catch (e) { msg(e.message, 'erro'); }
    };
    $('#ajd-status')?.addEventListener('change', (ev) => mudarStatus(ev.target.value));
    form.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', () => mudarStatus(b.dataset.status)));
  }

  // Chamado por app.js quando a aba Ajuda é aberta.
  window.ajudaApp = {
    aoAbrirAba() {
      montarAba();
      carregarLista();
      const id = (location.hash.match(/^#ajuda\/([0-9a-f-]{36})$/i) || [])[1];
      if (id && aberto?.id !== id) abrirChamado(id);
      else if (!id && !aberto) history.replaceState(null, '', '#ajuda');
    },
    aoSairDaAba() {
      if (location.hash.startsWith('#ajuda')) history.replaceState(null, '', location.pathname + location.search);
    },
  };

  // ------------------------------------------------------------------ Início
  function iniciar() {
    iniciarAvisos();
    // Link vindo do email ou de outra tela: /#ajuda ou /#ajuda/<id>
    if (temAba() && location.hash.startsWith('#ajuda')) {
      const ir = () => abrirAbaAjuda();
      // app.js carrega a conta antes; espera o botão da aba existir
      if (document.readyState === 'complete') ir(); else window.addEventListener('load', ir);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
}());
