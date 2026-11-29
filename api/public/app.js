'use strict';

// Interface web do simulador. Usa somente a API REST deste mesmo servidor.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const form = $('#form-nota');
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const moeda = (v) => brl.format(Number(v || 0));
const pct = (v) => `${Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hoje = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

let tipo = 'material';

async function api(caminho, opcoes = {}) {
  const r = await fetch(caminho, {
    ...opcoes,
    headers: opcoes.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const texto = await r.text();
  let corpo = texto;
  try { corpo = JSON.parse(texto); } catch { /* texto puro */ }
  if (r.status === 401) {
    location.href = `/entrar.html?volta=${encodeURIComponent(location.pathname + location.search)}`;
    throw new Error('Faça login para continuar.');
  }
  if (!r.ok) {
    const e = new Error(corpo?.erro || `Erro ${r.status}`);
    e.corpo = corpo;
    throw e;
  }
  return corpo;
}

// ------------------------------------------------------------------ Conta
let eu = {};
async function carregarConta() {
  eu = await api('/api/auth/eu');
  $('#conta-nome').textContent = eu.admin ? `${eu.nome} (admin)` : eu.nome;
  $('#conta-nome').title = eu.email;
  $$('.so-admin').forEach((el) => el.classList.toggle('oculto', !eu.admin));
}

// ------------------------------------------------------------------ Chaves de API
const dataHora = (d) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');
let usuarioFiltrado = null;
function alertaErro(e) { alert(e.message || String(e)); }
async function carregarChaves() {
  $('#exemplo-api').textContent = [
    `curl ${location.origin}/api/notas \\`,
    '  -H "Authorization: Bearer SUA_CHAVE"',
    '',
    `curl -X POST ${location.origin}/api/notas \\`,
    '  -H "Authorization: Bearer SUA_CHAVE" \\',
    '  -H "Content-Type: application/json" \\',
    '  -d @nota.json',
  ].join('\n');
  const lista = await api('/api/chaves').catch(() => []);
  $('#lista-chaves').innerHTML = lista.map((c) => `<tr>
      <td>${esc(c.nome)}</td><td><code>${esc(c.prefixo)}…</code></td><td>${dataHora(c.criadaEm)}</td><td>${dataHora(c.ultimoUso)}</td>
      <td>${c.revogadaEm ? '<span class="selo erro">revogada</span>' : '<span class="selo ok">ativa</span>'}</td>
      <td>${c.revogadaEm ? '' : `<a href="#" data-revogar="${c.id}">revogar</a>`}</td></tr>`).join('')
    || '<tr><td colspan="6" class="ajuda">Nenhuma chave criada ainda.</td></tr>';
  if (eu.admin) {
    const us = await api('/api/admin/usuarios').catch(() => []);
    $('#lista-usuarios').innerHTML = us.map((u) => `<tr>
      <td>${esc(u.nome)}</td><td>${esc(u.email)}</td><td>${esc(u.telefone)}</td><td>${dataHora(u.criadoEm)}</td>
      <td>${dataHora(u.ultimoAcesso)}</td><td>${u.notas}</td><td>${u.chavesAtivas}</td>
      <td>${u.notas ? `<a href="#" data-ver-usuario="${u.id}">ver notas</a>` : ''}</td></tr>`).join('');
  }
}
$('#form-chave').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const botao = ev.target.querySelector('button');
  botao.disabled = true;
  try {
    const c = await api('/api/chaves', { method: 'POST', body: JSON.stringify({ nome: ev.target.nome.value }) });
    $('#chave-texto').textContent = c.chave;
    $('#chave-nova').classList.remove('oculto');
    ev.target.nome.value = '';
    carregarChaves();
  } catch (e) { alertaErro(e); } finally { botao.disabled = false; }
});
$('#copiar-chave').addEventListener('click', () => navigator.clipboard?.writeText($('#chave-texto').textContent));
$('#lista-chaves').addEventListener('click', async (ev) => {
  const id = ev.target.dataset.revogar;
  if (!id) return;
  ev.preventDefault();
  if (!confirm('Revogar esta chave? Os sistemas que usam ela param de funcionar na hora.')) return;
  await api(`/api/chaves/${id}`, { method: 'DELETE' }).catch(alertaErro);
  carregarChaves();
});
$('#lista-usuarios').addEventListener('click', (ev) => {
  const id = ev.target.dataset.verUsuario;
  if (!id) return;
  ev.preventDefault();
  usuarioFiltrado = id;
  abrirAba('notas');
});
$('#sair').addEventListener('click', async () => {
  await fetch('/api/auth/sair', { method: 'POST' }).catch(() => {});
  location.href = '/entrar.html';
});

// ------------------------------------------------------------------ Abas
$$('.aba').forEach((b) => b.addEventListener('click', () => abrirAba(b.dataset.aba)));
function abrirAba(nome) {
  $$('.aba').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === nome));
  $$('.painel').forEach((p) => p.classList.toggle('oculto', p.id !== `aba-${nome}`));
  if (nome === 'notas') carregarNotas(1);
  if (nome === 'api') carregarChaves();
  if (nome === 'sistema') carregarSistema();
}

// ------------------------------------------------------------------ Saúde
async function verificarSaude() {
  let s = {};
  try { s = await api('/api/saude'); } catch (e) { s = e.corpo || {}; }
  const nomes = { banco: 'Banco', regimeRegular: 'Calc. regime regular', simplesNacional: 'Calc. Simples', danfse: 'DANFSe' };
  $('#saude').innerHTML = Object.entries(nomes).map(([k, n]) => `<span class="${s[k] ? 'ok' : ''}">${n}</span>`).join('');
}

// ------------------------------------------------------------------ Catálogos
async function carregarUfs() {
  const ufs = await api('/api/catalogos/ufs').catch(() => []);
  ufs.sort((a, b) => a.sigla.localeCompare(b.sigla));
  form.uf.innerHTML = ufs.map((u) => `<option value="${u.sigla}" data-codigo="${u.codigo}">${u.sigla} — ${esc(u.nome)}</option>`).join('');
  form.uf.value = 'SP';
  await carregarMunicipios('3550308');
}
async function carregarMunicipios(selecionar) {
  const lista = await api(`/api/catalogos/municipios?siglaUf=${form.uf.value}`).catch(() => []);
  form.municipio.innerHTML = lista.map((m) => `<option value="${m.codigo}">${esc(m.nome)} (${m.codigo})</option>`).join('');
  if (selecionar && lista.some((m) => String(m.codigo) === String(selecionar))) form.municipio.value = selecionar;
  atualizarAliquotas();
}
form.uf.addEventListener('change', () => carregarMunicipios());
form.municipio.addEventListener('change', atualizarAliquotas);

async function carregarClassificacoes() {
  const data = form.data.value || hoje();
  const dfe = tipo === 'servico' ? 'NFSe' : 'NFe';
  const csts = await api(`/api/catalogos/cst?siglaDfe=${dfe}&data=${data}`).catch(() => []);
  const opcoes = [];
  for (const c of csts) for (const cl of c.classificacoesTributarias || []) opcoes.push([cl.codigo, `${c.codigo} · ${cl.descricao}`]);
  $('#lista-cclasstrib').innerHTML = opcoes.map(([v, d]) => `<option value="${v}">${esc(d.slice(0, 110))}</option>`).join('');
}

async function carregarAtividades() {
  const lista = await api(`/api/catalogos/atividades-simples?data=${form.data.value || hoje()}`).catch(() => []);
  const doc = tipo === 'servico' ? '91' : '55';
  const filtradas = lista.filter((a) => (a.tpDocsAdmissiveis || []).includes(doc));
  form.cAtivSN.innerHTML = filtradas.map((a) => `<option value="${a.codigo}">${a.codigo} — ${esc(a.descricao.slice(0, 90))}</option>`).join('');
}

// Alíquotas: em 2026 valem as oficiais (a calculadora não aceita informar);
// a partir de 2027 são obrigatórias e, sem tabela oficial, usamos as de teste.
async function atualizarAliquotas() {
  const data = form.data.value || hoje();
  const ano = Number(data.slice(0, 4));
  const uf = form.uf.selectedOptions[0]?.dataset.codigo;
  const bloco = $('#bloco-aliquotas');
  const regular = form.regime.value === 'regular';
  bloco.classList.toggle('oculto', !regular);
  let ref = {};
  try { ref = await api(`/api/catalogos/aliquotas?data=${data}&codigoUf=${uf}&codigoMunicipio=${form.municipio.value}`); } catch { /* sem dados */ }
  const editavel = ano >= 2027;
  for (const n of ['cbs', 'ibsUf', 'ibsMun']) form[n].disabled = !editavel;
  if (!editavel) {
    form.cbs.value = ref.cbs ?? 0.9; form.ibsUf.value = ref.ibsUf ?? 0.1; form.ibsMun.value = ref.ibsMun ?? 0;
    $('#aliq-origem').textContent = 'oficiais de 2026 (aplicadas pela calculadora)';
  } else if (ref.oficiais) {
    form.cbs.value = ref.cbs; form.ibsUf.value = ref.ibsUf ?? ''; form.ibsMun.value = ref.ibsMun ?? '';
    $('#aliq-origem').textContent = 'de referência oficiais para a data (editáveis)';
  } else {
    if (form.cbs.dataset.auto !== 'nao') { // valores de teste, até a pessoa editar
      form.cbs.value = 8.8; form.ibsUf.value = 0.05; form.ibsMun.value = 0.05;
    }
    $('#aliq-origem').textContent = 'sem tabela oficial para a data: informe as nominais (o cálculo sai como simulado)';
  }
}
['cbs', 'ibsUf', 'ibsMun'].forEach((n) => form[n].addEventListener('input', () => { form.cbs.dataset.auto = 'nao'; }));

// ------------------------------------------------------------------ Tipo / regime
$$('#tipo button').forEach((b) => b.addEventListener('click', () => definirTipo(b.dataset.v)));
function definirTipo(t) {
  tipo = t;
  $$('#tipo button').forEach((b) => b.classList.toggle('sel', b.dataset.v === t));
  $('.col-cod').textContent = t === 'servico' ? 'NBS' : 'NCM';
  $$('#linhas input[name="codigo"]').forEach((i) => { i.placeholder = t === 'servico' ? '9 dígitos' : '8 dígitos'; i.maxLength = t === 'servico' ? 9 : 8; });
  carregarClassificacoes();
  carregarAtividades();
}
form.regime.addEventListener('change', definirRegime);
function definirRegime() {
  const simples = form.regime.value === 'simples';
  $('#bloco-simples').classList.toggle('oculto', !simples);
  $$('.so-regular').forEach((e) => e.classList.toggle('oculto', simples));
  atualizarAliquotas();
}
form.data.addEventListener('change', () => { atualizarAliquotas(); carregarClassificacoes(); carregarAtividades(); });

// ------------------------------------------------------------------ Itens
function adicionarItem(dados = {}) {
  const tr = $('#tpl-linha').content.firstElementChild.cloneNode(true);
  for (const [k, v] of Object.entries(dados)) if (tr.querySelector(`[name="${k}"]`)) tr.querySelector(`[name="${k}"]`).value = v;
  const cod = tr.querySelector('[name="codigo"]');
  cod.placeholder = tipo === 'servico' ? '9 dígitos' : '8 dígitos';
  cod.maxLength = tipo === 'servico' ? 9 : 8;
  tr.querySelector('.remover').addEventListener('click', () => { tr.remove(); renumerar(); });
  tr.querySelector('[name="cClassTrib"]').addEventListener('input', (ev) => {
    const cst = tr.querySelector('[name="cst"]');
    if (/^\d{6}$/.test(ev.target.value) && !cst.dataset.manual) cst.value = ev.target.value.slice(0, 3);
  });
  tr.querySelector('[name="cst"]').addEventListener('input', (ev) => { ev.target.dataset.manual = '1'; });
  tr.addEventListener('input', () => atualizarBase(tr));
  $$('.so-regular', tr).forEach((e) => e.classList.toggle('oculto', form.regime.value === 'simples'));
  $('#linhas').appendChild(tr);
  atualizarBase(tr);
  renumerar();
}
function atualizarBase(tr) {
  const v = (n) => Number(tr.querySelector(`[name="${n}"]`).value || 0);
  tr.querySelector('.base').textContent = moeda(v('quantidade') * v('valorUnitario') + v('outros') - v('desconto'));
}
function renumerar() {
  $$('#linhas tr').forEach((tr, i) => { tr.querySelector('.num').textContent = i + 1; });
  const n = $$('#linhas tr').length;
  $('#qtd-itens').textContent = `${n} ${n === 1 ? 'item' : 'itens'}`;
}
$('#add-item').addEventListener('click', () => adicionarItem());

const EXEMPLOS = {
  material: [
    { descricao: 'Arroz tipo 1 (cesta básica)', codigo: '10063021', cClassTrib: '200003', cst: '200', quantidade: 20, unidade: 'KG', valorUnitario: 5 },
    { descricao: 'Notebook 14"', codigo: '84713012', cClassTrib: '000001', cst: '000', quantidade: 2, unidade: 'UN', valorUnitario: 3500, outros: 50, desconto: 200 },
    { descricao: 'Carne bovina (NCM incompatível de propósito)', codigo: '02013000', cClassTrib: '200035', cst: '200', quantidade: 1, unidade: 'KG', valorUnitario: 80 },
  ],
  servico: [
    { descricao: 'Suporte técnico em TI', codigo: '115013000', cClassTrib: '000001', cst: '000', quantidade: 10, unidade: 'H', valorUnitario: 150 },
    { descricao: 'Curso de capacitação', codigo: '122011200', cClassTrib: '200028', cst: '200', quantidade: 1, unidade: 'UN', valorUnitario: 1200, desconto: 100 },
  ],
};
$('#exemplo').addEventListener('click', () => {
  $('#linhas').innerHTML = '';
  EXEMPLOS[tipo].forEach((e) => adicionarItem(e));
  if (!form.emitNome.value) { form.emitDoc.value = '12.345.678/0001-95'; form.emitNome.value = 'Empresa Exemplo Ltda'; }
  if (!form.destNome.value) { form.destDoc.value = '98.765.432/0001-98'; form.destNome.value = 'Cliente Exemplo S.A.'; }
});

// ------------------------------------------------------------------ Envio
function montarNota() {
  const doc = (v) => v.replace(/\D/g, '');
  const emitDoc = doc(form.emitDoc.value);
  return {
    tipo,
    regime: form.regime.value,
    dataFatoGerador: form.data.value,
    uf: form.uf.value,
    municipio: Number(form.municipio.value),
    emitente: { [emitDoc.length === 11 ? 'cpf' : 'cnpj']: emitDoc || undefined, nome: form.emitNome.value || undefined },
    destinatario: { cpfCnpj: doc(form.destDoc.value) || undefined, nome: form.destNome.value || undefined },
    aliquotas: { cbs: form.cbs.value, ibsUf: form.ibsUf.value, ibsMun: form.ibsMun.value },
    simples: { cAtivSN: form.cAtivSN.value, crt: form.crt.value, pCBSSN: form.pCBSSN.value, pIBSSN: form.pIBSSN.value },
    observacoes: form.observacoes.value || undefined,
    itens: $$('#linhas tr').map((tr) => {
      const v = (n) => tr.querySelector(`[name="${n}"]`).value;
      return {
        descricao: v('descricao'),
        [tipo === 'servico' ? 'nbs' : 'ncm']: v('codigo'),
        cClassTrib: v('cClassTrib'),
        cst: v('cst') || undefined,
        quantidade: v('quantidade'),
        unidade: v('unidade'),
        valorUnitario: v('valorUnitario'),
        desconto: v('desconto'),
        outros: v('outros'),
      };
    }),
  };
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const acao = ev.submitter?.dataset.acao || 'simular';
  if (!$$('#linhas tr').length) { mostrarErro({ erro: 'Adicione pelo menos um item.' }); return; }
  const botoes = $$('button[type="submit"]', form);
  botoes.forEach((b) => { b.disabled = true; });
  try {
    const nota = montarNota();
    const r = acao === 'salvar'
      ? await api('/api/notas', { method: 'POST', body: JSON.stringify(nota) })
      : await api('/api/simular', { method: 'POST', body: JSON.stringify(nota) });
    $('#resultado').innerHTML = renderResultado(r, acao === 'salvar');
    $('#resultado').scrollIntoView({ behavior: 'smooth' });
  } catch (e) {
    mostrarErro(e.corpo || { erro: e.message });
  } finally {
    botoes.forEach((b) => { b.disabled = false; });
  }
});

function mostrarErro(c) {
  const lista = (c.erros || []).map((e) => `<li><b>${esc(e.campo)}</b>: ${esc(e.mensagem)}</li>`).join('');
  $('#resultado').innerHTML = `<div class="cartao"><div class="falha"><b>${esc(c.erro || 'Erro')}</b>${lista ? `<ul>${lista}</ul>` : ''}
    ${c.detalhe ? `<pre>${esc(typeof c.detalhe === 'string' ? c.detalhe : JSON.stringify(c.detalhe, null, 2))}</pre>` : ''}</div></div>`;
  $('#resultado').scrollIntoView({ behavior: 'smooth' });
}

// ------------------------------------------------------------------ Resultado
const SELO = {
  CALCULADO: 'ok', CALCULO_SIMULADO: 'ok', CALCULADA: 'ok', CALCULADA_COM_ERROS: 'alerta',
  INCONSISTENCIA_ENTRADA: 'erro', NAO_IMPLEMENTADO: 'alerta', FALHA_TECNICA: 'erro', FALHA: 'erro', NAO_CALCULADO: 'erro',
};
const selo = (s) => `<span class="selo ${SELO[s] || ''}">${esc(String(s || '').replace(/_/g, ' ').toLowerCase())}</span>`;

function renderResultado(n, salva) {
  const t = n.totais || {};
  const simples = n.regime === 'simples';
  const avisos = (n.avisos || []).map((a) => `<div class="avisos">${esc(a)}</div>`).join('');
  const falhaOper = t.erros ? `<div class="falha"><b>A calculadora recusou a operação:</b><ul>${t.erros.map((e) => `<li>${esc(e.title || '')} ${esc(e.detail || '')}</li>`).join('')}</ul></div>` : '';
  const links = salva && n.id ? `<div class="links">
      <a href="/notas/${n.id}/espelho" target="_blank">Espelho da nota (imprimir/PDF)</a>
      ${n.tipo === 'servico' ? `<a href="/api/notas/${n.id}/danfse" target="_blank">DANFSe oficial (PDF)</a>` : ''}
      ${n.tipo === 'servico' || !simples ? `<a href="/api/notas/${n.id}/xml">XML</a>` : ''}
      <a href="/api/notas/${n.id}?detalhe=completo" target="_blank">JSON completo</a>
    </div>` : '';
  const linhas = (n.itens || []).map((i) => `
    <tr>
      <td>${i.numero}</td>
      <td>${esc(i.descricao)}<div class="memoria">${esc(i.ncm ? `NCM ${i.ncm}` : `NBS ${i.nbs}`)} · cClassTrib ${esc(i.cClassTrib)}${i.cst ? ` · CST ${esc(i.cst)}` : ''}</div>
        ${(i.erros || []).map((e) => `<div class="erros-item">${esc(e.code || '')} ${esc(e.title || '')}: ${esc(e.detail || '')}</div>`).join('')}
        ${memoria(i.grupoOficial)}</td>
      <td>${selo(i.estado)}</td>
      <td class="v">${moeda(i.baseCalculo)}</td>
      <td class="v">${moeda(i.tributos?.cbs)}</td>
      ${simples ? '' : `<td class="v">${moeda(i.tributos?.ibsUf)}</td><td class="v">${moeda(i.tributos?.ibsMun)}</td>`}
      <td class="v">${moeda(i.tributos?.ibs)}</td>
      <td class="v"><b>${moeda(i.tributos?.total)}</b></td>
    </tr>`).join('');
  return `<div class="cartao">
    <div class="titulo-linha">
      <h2>${salva ? `Nota nº ${n.numero} salva` : 'Resultado da simulação'} ${selo(n.situacao)}</h2>
      ${links}
    </div>
    ${avisos}${falhaOper}
    <div class="totais">
      <div class="total"><span>Base de cálculo</span><strong>${moeda(t.baseCalculo)}</strong></div>
      <div class="total"><span>CBS</span><strong>${moeda(t.cbs)}</strong></div>
      <div class="total"><span>IBS</span><strong>${moeda(t.ibs)}</strong></div>
      ${t.impostoSeletivo ? `<div class="total"><span>Imposto Seletivo</span><strong>${moeda(t.impostoSeletivo)}</strong></div>` : ''}
      <div class="total destaque"><span>Total de tributos</span><strong>${moeda(t.tributos)}</strong></div>
      <div class="total"><span>Carga efetiva</span><strong>${pct(t.cargaEfetiva)}</strong></div>
    </div>
    <div class="tabela-rolagem"><table>
      <thead><tr><th>#</th><th>Item</th><th>Estado</th><th class="direita">Base</th><th class="direita">CBS</th>
        ${simples ? '' : '<th class="direita">IBS UF</th><th class="direita">IBS Mun</th>'}<th class="direita">IBS</th><th class="direita">Tributos</th></tr></thead>
      <tbody>${linhas}</tbody>
    </table></div>
    <p class="memoria">Calculado por ${esc(n.versoes?.calculadora || '')} ${n.versoes?.versaoApp ? `v${esc(n.versoes.versaoApp)}` : ''} ${n.versoes?.versaoDb ? `· base ${esc(n.versoes.versaoDb)}` : ''}</p>
  </div>`;
}

function memoria(g) {
  const m = g?.IBSCBS?.memoriaCalculo || g?.memoriaCalculo;
  if (!m) return '';
  return `<details><summary>memória de cálculo</summary><div class="memoria">${Object.entries(m).map(([k, v]) => `<p><b>${esc(k)}</b>: ${esc(v)}</p>`).join('')}</div></details>`;
}

// ------------------------------------------------------------------ Notas salvas
$('#filtro-tipo').addEventListener('change', () => carregarNotas(1));
$('#filtro-todos').addEventListener('change', () => { usuarioFiltrado = null; carregarNotas(1); });
async function carregarNotas(pagina) {
  const filtro = $('#filtro-tipo').value;
  const escopo = usuarioFiltrado ? `&usuario=${usuarioFiltrado}` : ($('#filtro-todos').checked ? '&todos=1' : '');
  const r = await api(`/api/notas?pagina=${pagina}&limite=20${filtro ? `&tipo=${filtro}` : ''}${escopo}`).catch(() => ({ notas: [], total: 0 }));
  const comDono = r.notas.some((n) => n.dono);
  $('.col-dono').classList.toggle('oculto', !comDono);
  $('#lista-notas').innerHTML = r.notas.map((n) => `
    <tr>
      <td>${n.numero}</td>
      <td>${n.tipo === 'servico' ? 'Serviço' : 'Material'}</td>
      <td>${n.regime === 'simples' ? 'Simples' : 'Regular'}</td>
      <td>${new Date(n.dataFatoGerador).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</td>
      <td>${esc(n.emitente?.nome || '—')}</td>
      <td>${n.quantidadeItens}</td>
      <td class="v">${moeda(n.totais?.baseCalculo)}</td>
      <td class="v">${moeda(n.totais?.tributos)}</td>
      <td>${selo(n.situacao)}</td>
      ${comDono ? `<td title="${esc(n.dono?.email || '')}">${esc(n.dono?.nome || '—')}</td>` : ''}
      <td class="links">
        <a href="#" data-ver="${n.id}">abrir</a>
        <a href="/notas/${n.id}/espelho" target="_blank">espelho</a>
        ${n.tipo === 'servico' ? `<a href="/api/notas/${n.id}/danfse" target="_blank">DANFSe</a>` : ''}
        ${!n.dono || n.dono.id === eu.id ? `<a href="#" data-recalc="${n.id}">recalcular</a>
        <a href="#" data-excluir="${n.id}">excluir</a>` : ''}
      </td>
    </tr>`).join('') || '<tr><td colspan="11" class="ajuda">Nenhuma nota salva ainda.</td></tr>';
  const paginas = Math.ceil(r.total / 20);
  $('#paginacao').innerHTML = paginas > 1
    ? Array.from({ length: paginas }, (_, i) => `<button class="${i + 1 === pagina ? '' : 'sec'}" data-pag="${i + 1}">${i + 1}</button>`).join('')
    : '';
}
$('#paginacao').addEventListener('click', (ev) => { if (ev.target.dataset.pag) carregarNotas(Number(ev.target.dataset.pag)); });
$('#lista-notas').addEventListener('click', async (ev) => {
  const a = ev.target;
  if (a.dataset.ver) { ev.preventDefault(); verNota(a.dataset.ver); }
  if (a.dataset.recalc) {
    ev.preventDefault();
    const n = await api(`/api/notas/${a.dataset.recalc}/recalcular`, { method: 'POST' });
    $('#detalhe-nota').innerHTML = renderResultado(n, true);
    carregarNotas(1);
  }
  if (a.dataset.excluir) {
    ev.preventDefault();
    if (!a.dataset.confirmar) { a.dataset.confirmar = '1'; a.textContent = 'confirmar exclusão'; return; }
    await api(`/api/notas/${a.dataset.excluir}`, { method: 'DELETE' });
    $('#detalhe-nota').innerHTML = '';
    carregarNotas(1);
  }
});
async function verNota(id) {
  const n = await api(`/api/notas/${id}`);
  $('#detalhe-nota').innerHTML = renderResultado(n, true);
  $('#detalhe-nota').scrollIntoView({ behavior: 'smooth' });
}

// ------------------------------------------------------------------ Sistema
async function carregarSistema() {
  const v = await api('/api/versoes').catch(() => ({}));
  const linha = (nome, o) => (o ? `<tr><td>${nome}</td><td>${esc(o.versaoApp || '')}</td><td>${esc(o.versaoDb || '')} ${esc(o.dataVersaoDb || '')}</td><td>${esc(o.descricaoVersaoDb || '')}</td></tr>` : `<tr><td>${nome}</td><td colspan="3">indisponível</td></tr>`);
  const impl = v.implantadas ? Object.entries(v.implantadas.componentes || {}).map(([k, c]) => `<tr><td>${esc(k)}</td><td colspan="3"><code>${esc(c.ref || c)}</code> ${c.implantadoEm ? `· implantado em ${new Date(c.implantadoEm).toLocaleString('pt-BR')}` : ''}</td></tr>`).join('') : '';
  $('#versoes').innerHTML = `<div class="tabela-rolagem"><table><thead><tr><th>Componente</th><th>Versão</th><th>Base de dados</th><th>Descrição</th></tr></thead>
    <tbody>${linha('Calculadora regime regular', v.regimeRegular)}${linha('Calculadora Simples Nacional', v.simplesNacional)}${impl}</tbody></table></div>`;
  const h = await api('/api/atualizacoes?limite=50').catch(() => []);
  $('#atualizacoes').innerHTML = h.map((e) => `<tr><td>${e.quando ? new Date(e.quando).toLocaleString('pt-BR') : ''}</td><td>${esc(e.componente || '')}</td><td>${seloEvento(e.evento)}</td><td>${esc(e.mensagem || '')}</td></tr>`).join('')
    || '<tr><td colspan="4" class="ajuda">Nenhuma verificação registrada ainda.</td></tr>';
}

function seloEvento(ev) {
  const mapa = {
    implantado: ['ok', 'implantado'], testado: ['ok', 'testado'], sem_novidade: ['', 'sem novidade'],
    nova_versao: ['alerta', 'versão nova'], compilando: ['', 'compilando'], aguardando: ['alerta', 'aguardando'],
    falhou: ['erro', 'recusada'], revertido: ['erro', 'revertido'], erro: ['erro', 'erro'],
  };
  const [classe, rotulo] = mapa[ev] || ['', ev || ''];
  return `<span class="selo ${classe}">${esc(rotulo)}</span>`;
}

// ------------------------------------------------------------------ Início
(async function iniciar() {
  try { await carregarConta(); } catch { return; } // sem sessão: já foi para /entrar.html
  form.data.value = hoje();
  verificarSaude();
  setInterval(verificarSaude, 30000);
  await carregarUfs();
  definirTipo('material');
  definirRegime();
  adicionarItem();
})();
