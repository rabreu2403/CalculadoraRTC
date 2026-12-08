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
  const { tipoConteudo, cabecalhos, ...resto } = opcoes;
  const headers = { ...(opcoes.body ? { 'Content-Type': tipoConteudo || 'application/json' } : {}), ...(cabecalhos || {}) };
  const r = await fetch(caminho, { ...resto, headers });
  const texto = await r.text();
  let corpo = texto;
  try { corpo = JSON.parse(texto); } catch { /* texto puro */ }
  if (r.status === 401) {
    location.href = `/inicio?volta=${encodeURIComponent(location.pathname + location.search)}`;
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
  const papeis = [eu.admin && 'admin', eu.suporte && 'suporte'].filter(Boolean);
  $('#conta-nome').textContent = papeis.length ? `${eu.nome} (${papeis.join(' · ')})` : eu.nome;
  $('#conta-nome').title = eu.email;
  $$('.so-admin').forEach((el) => el.classList.toggle('oculto', !eu.admin));
}

// ------------------------------------------------------------------ Usuários (administrador)
const dataHora = (d) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—');
const DIA = 86400e3;
const ativoEm = (u, dias) => u.ultimaAtividade && Date.now() - new Date(u.ultimaAtividade).getTime() <= dias * DIA;
let usuarioFiltrado = null;
let usuarios = [];

function quandoRelativo(d) {
  if (!d) return '';
  const min = Math.round((Date.now() - new Date(d).getTime()) / 60e3);
  if (min < 2) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const dias = Math.round(h / 24);
  return dias === 1 ? 'ontem' : `há ${dias} dias`;
}

function usuariosVisiveis() {
  const busca = $('#usuarios-busca').value.trim().toLowerCase();
  const filtro = $('#usuarios-filtro').value;
  return usuarios.filter((u) => {
    if (busca && ![u.empresa?.nome, u.nome, u.email, u.telefone].some((v) => String(v || '').toLowerCase().includes(busca))) return false;
    if (filtro === 'corporativos') return u.empresa?.corporativo;
    if (filtro === 'pf') return !u.empresa?.corporativo;
    if (filtro === 'ativos7') return ativoEm(u, 7);
    if (filtro === 'ativos30') return ativoEm(u, 30);
    if (filtro === 'termo') return Boolean(u.termo);
    if (filtro === 'semtermo') return !u.termo;
    if (filtro === 'termo-blendit' || filtro === 'termo-taxbraerp') return u.termo?.termo === filtro.slice(6);
    if (filtro === 'naoconfirmado') return !u.verificadoEm;
    if (filtro === 'equipe') return u.admin || u.suporte;
    return true;
  });
}

function mostrarUsuarios() {
  const confirmados = usuarios.filter((u) => u.verificadoEm);
  const soma = (k) => usuarios.reduce((t, u) => t + (u.uso[k] || 0), 0);
  const resumo = [
    ['Usuários', usuarios.length, true],
    ['Empresas', new Set(usuarios.filter((u) => u.empresa?.corporativo).map((u) => u.empresa.nome)).size],
    ['Email confirmado', confirmados.length],
    ['Aceitaram o termo', usuarios.filter((u) => u.termo).length],
    ['Ativos em 7 dias', usuarios.filter((u) => ativoEm(u, 7)).length],
    ['Ativos em 30 dias', usuarios.filter((u) => ativoEm(u, 30)).length],
    ['Notas criadas', soma('notasCriadas')],
    ['Simulações', soma('simulacoes')],
  ];
  $('#usuarios-resumo').innerHTML = resumo.map(([n, v, d]) =>
    `<div class="total${d ? ' destaque' : ''}"><span>${n}</span><strong>${Number(v).toLocaleString('pt-BR')}</strong></div>`).join('');

  const lista = usuariosVisiveis();
  const num = (v) => `<td class="v">${Number(v || 0).toLocaleString('pt-BR')}</td>`;
  $('#lista-usuarios').innerHTML = lista.map((u) => `<tr>
    <td class="sem-quebra">${u.empresa?.corporativo
    ? `<strong title="${esc(u.empresa.dominio)}">${esc(u.empresa.nome)}</strong>` : `<span class="suave">${esc(u.empresa?.nome || '')}</span>`}</td>
    <td>${esc(u.nome)}${u.admin ? ' <span class="selo">admin</span>' : ''}${u.suporte ? ' <span class="selo ok">suporte</span>' : ''}</td>
    <td><a href="mailto:${esc(u.email)}">${esc(u.email)}</a>${u.verificadoEm ? '' : '<br><span class="selo alerta">email não confirmado</span>'}</td>
    <td class="sem-quebra">${esc(u.telefone)}</td>
    <td class="sem-quebra">${dataHora(u.criadoEm)}</td>
    <td class="sem-quebra">${u.termo
    ? `<span class="selo ok" title="Versão ${esc(u.termo.versao)}${u.termo.ip ? ` · IP ${esc(u.termo.ip)}` : ''}">aceito</span> <span class="selo" title="Termo de uso assinado">${esc(u.termo.termo)}</span><br><small>${dataHora(u.termo.aceitoEm)}</small>`
    : '<span class="selo">não registrado</span>'}</td>
    <td class="sem-quebra">${dataHora(u.ultimoLogin)}</td>
    ${num(u.totalLogins)}
    <td class="sem-quebra">${u.ultimaAtividade ? `${dataHora(u.ultimaAtividade)}<br><small class="suave">${quandoRelativo(u.ultimaAtividade)}</small>` : '—'}</td>
    ${num(u.uso.notasAtuais)}${num(u.uso.notasCriadas)}${num(u.uso.simulacoes)}${num(u.uso.recalculos)}${num(u.uso.importacoes)}${num(u.uso.documentos)}
    <td>${u.uso.notasAtuais ? `<a href="#" data-ver-usuario="${u.id}">ver notas</a>` : ''}</td></tr>`).join('')
    || '<tr><td colspan="16" class="ajuda">Nenhum usuário encontrado.</td></tr>';
  $('#usuarios-contagem').textContent = lista.length === usuarios.length
    ? `${usuarios.length} usuário(s).` : `Mostrando ${lista.length} de ${usuarios.length} usuário(s).`;
}

async function carregarUsuarios() {
  if (!eu.admin) return;
  try {
    usuarios = await api('/api/admin/usuarios');
    mostrarUsuarios();
  } catch (e) {
    $('#lista-usuarios').innerHTML = `<tr><td colspan="16" class="erro-txt">${esc(e.message)}</td></tr>`;
  }
}
$('#usuarios-busca').addEventListener('input', mostrarUsuarios);
$('#usuarios-filtro').addEventListener('change', mostrarUsuarios);
$('#usuarios-atualizar').addEventListener('click', carregarUsuarios);
$('#usuarios-csv').addEventListener('click', () => {
  const cel = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const cab = ['Empresa', 'Domínio', 'Nome', 'Email', 'Telefone', 'Criado em', 'Email confirmado em', 'Último login', 'Logins', 'Última atividade',
    'Notas agora', 'Notas criadas', 'Simulações', 'Recálculos', 'Importações', 'Documentos', 'Termo aceito em', 'Termo assinado', 'Versão do termo'];
  const linhas = usuariosVisiveis().map((u) => [u.empresa?.nome, u.empresa?.corporativo ? u.empresa.dominio : '', u.nome, u.email, u.telefone, dataHora(u.criadoEm), dataHora(u.verificadoEm),
    dataHora(u.ultimoLogin), u.totalLogins, dataHora(u.ultimaAtividade), u.uso.notasAtuais, u.uso.notasCriadas, u.uso.simulacoes,
    u.uso.recalculos, u.uso.importacoes, u.uso.documentos, u.termo ? dataHora(u.termo.aceitoEm) : 'Não registrado', u.termo?.termo || '', u.termo?.versao || '']);
  const csv = `﻿${[cab, ...linhas].map((l) => l.map(cel).join(';')).join('\r\n')}`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `usuarios-${hoje()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#lista-usuarios').addEventListener('click', (ev) => {
  const id = ev.target.dataset.verUsuario;
  if (!id) return;
  ev.preventDefault();
  usuarioFiltrado = id;
  abrirAba('notas');
});
$('#sair').addEventListener('click', async () => {
  if ($('#limpeza-sair').checked && !confirm('Ao sair, todas as suas notas serão apagadas (regra "apagar ao sair"). Continuar?')) return;
  await fetch('/api/auth/sair', { method: 'POST' }).catch(() => {});
  location.href = '/inicio';
});

// ------------------------------------------------------------------ Regras para apagar os dados
function msgLimpeza(texto, tipo) { const m = $('#limpeza-msg'); m.textContent = texto || ''; m.className = `mensagem ${tipo || ''}`; }
function mostrarRegras(r) {
  $('#limpeza-diaria').checked = r.diaria;
  $('#limpeza-sair').checked = r.aoSair;
  $('#limpeza-ultima').textContent = r.ultimaExclusao
    ? `Última exclusão: ${new Date(r.ultimaExclusao).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.` : '';
}
async function carregarRegras() { mostrarRegras(await api('/api/conta/limpeza')); }
$('#abrir-limpeza').addEventListener('click', () => {
  $('#painel-limpeza').classList.toggle('oculto');
  msgLimpeza('');
  carregarRegras().catch(() => {});
});
async function salvarRegra(campo, valor) {
  try {
    mostrarRegras(await api('/api/conta/limpeza', { method: 'PUT', body: JSON.stringify({ [campo]: valor }) }));
    msgLimpeza('Regra salva.', 'ok');
  } catch (e) { msgLimpeza(e.message, 'erro'); carregarRegras().catch(() => {}); }
}
$('#limpeza-diaria').addEventListener('change', (ev) => salvarRegra('diaria', ev.target.checked));
$('#limpeza-sair').addEventListener('change', (ev) => salvarRegra('aoSair', ev.target.checked));
$('#form-apagar').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.target;
  if (!confirm('Apagar todas as suas notas agora? Isso não pode ser desfeito.')) return;
  const botao = f.querySelector('button');
  botao.disabled = true;
  try {
    const r = await api('/api/conta/apagar-dados', { method: 'POST', body: JSON.stringify({ senha: f.senha.value }) });
    f.senha.value = '';
    msgLimpeza(`${r.notasApagadas} nota(s) apagada(s).`, 'ok');
    carregarRegras().catch(() => {});
    carregarNotas(1);
    $('#detalhe-nota').innerHTML = '';
  } catch (e) { msgLimpeza(e.message, 'erro'); } finally { botao.disabled = false; }
});

// ------------------------------------------------------------------ Abas
$$('.aba').forEach((b) => b.addEventListener('click', () => abrirAba(b.dataset.aba)));
function abrirAba(nome) {
  $$('.aba').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === nome));
  $$('.painel').forEach((p) => p.classList.toggle('oculto', p.id !== `aba-${nome}`));
  if (nome === 'notas') carregarNotas(1);
  if (nome === 'sistema') carregarSistema();
  if (nome === 'usuarios') carregarUsuarios();
  if (nome === 'parceiros') window.parceirosAdmin?.carregar();
  if (nome === 'configuracao') window.parceirosAdmin?.carregarMarcas();
  if (nome === 'ajuda') window.ajudaApp?.aoAbrirAba();
  else window.ajudaApp?.aoSairDaAba();
}

// ------------------------------------------------------------------ Saúde
async function verificarSaude() {
  let s = {};
  try { s = await api('/api/saude'); } catch (e) { s = e.corpo || {}; }
  const nomes = { banco: 'Banco', regimeRegular: 'Calc. regime regular', simplesNacional: 'Calc. Simples', danfse: 'DANFSe', danfe: 'DANFE (NFePHP)' };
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
  await atualizarAliquotas();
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
  const emTeste = !!ref.referencia?.emTeste; // vigência de teste da decisão (notas antes de 2027)
  const editavel = ano >= 2027 || emTeste;
  delete form.cbs.dataset.decisao;
  for (const n of ['cbs', 'ibsUf', 'ibsMun']) form[n].disabled = !editavel;
  if (!editavel) {
    form.cbs.value = ref.cbs ?? 0.9; form.ibsUf.value = ref.ibsUf ?? 0.1; form.ibsMun.value = ref.ibsMun ?? 0;
    $('#aliq-origem').textContent = 'oficiais de 2026 (aplicadas pela calculadora)';
  } else if (ref.referencia) {
    const r = ref.referencia;
    if (form.cbs.dataset.auto !== 'nao') { form.cbs.value = r.cbs; form.ibsUf.value = r.ibsUf; form.ibsMun.value = r.ibsMun; }
    form.cbs.dataset.decisao = r.decisao;
    const dataBr = r.dataDecisao ? ` de ${r.dataDecisao.split('-').reverse().join('/')}` : '';
    $('#aliq-origem').textContent = `${emTeste ? 'em teste: ' : 'de referência: '}${r.decisao}${dataBr}`
      + `${r.cbsReferencia !== null && r.cbsReferencia !== undefined ? ` · CBS de referência ${pct(r.cbsReferencia)}, efetiva ${pct(r.cbs)}` : ''} (editáveis)`
      + `${emTeste ? ` · a calculadora oficial calcula com a data ${r.vigenciaInicio.split('-').reverse().join('/')}` : ''}`;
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

// ------------------------------------------------------------------ Base do IBS/CBS e ICMS/ISS
// Padrões da aba Configuração (o servidor aplica os mesmos quando um campo vem vazio).
let padroesTributos = { baseIbsCbs: { excluirIcms: true, excluirIss: true, outrasExclusoes: 0 }, issPadrao: 5, icmsPorUf: {} };
const FATOR_TRANSICAO = { 2029: 0.9, 2030: 0.8, 2031: 0.7, 2032: 0.6 };
const fatorTransicao = (ano) => (ano >= 2033 ? 0 : FATOR_TRANSICAO[ano] ?? 1);
const anoDaNota = () => Number((form.data.value || hoje()).slice(0, 4));

async function carregarPadroesTributos() {
  try { padroesTributos = await api('/api/config/tributos'); } catch { /* fica com os de fábrica */ }
  aplicarRegraBase(padroesTributos.baseIbsCbs, 'padrão da Configuração');
}
function aplicarRegraBase(r, origem) {
  const regra = r || padroesTributos.baseIbsCbs;
  form.excluirIcms.checked = !!regra.excluirIcms;
  form.excluirIss.checked = !!regra.excluirIss;
  form.outrasExclusoes.value = Number(regra.outrasExclusoes || 0) || '';
  $('#base-origem').textContent = origem || '';
  atualizarTodasBases();
}
function regraBaseTela() {
  return { excluirIcms: form.excluirIcms.checked, excluirIss: form.excluirIss.checked, outrasExclusoes: Number(form.outrasExclusoes.value || 0) };
}
function aliquotaPadraoItem() {
  if (form.regime.value === 'simples') return 0;
  if (tipo === 'servico') return Number(padroesTributos.issPadrao || 0);
  return Number(padroesTributos.icmsPorUf?.[form.uf.value] ?? 0);
}
function atualizarTodasBases() {
  const fator = fatorTransicao(anoDaNota());
  $('#fator-transicao').textContent = `${Math.round(fator * 100)}%`;
  $$('#linhas tr').forEach((tr) => atualizarBase(tr));
}
['excluirIcms', 'excluirIss', 'outrasExclusoes'].forEach((n) => form[n].addEventListener('input', () => {
  $('#base-origem').textContent = 'alterada nesta nota';
  atualizarTodasBases();
}));
form.uf.addEventListener('change', atualizarTodasBases);
form.data.addEventListener('change', atualizarTodasBases);

// ------------------------------------------------------------------ Tipo / regime
$$('#tipo button').forEach((b) => b.addEventListener('click', () => definirTipo(b.dataset.v)));
function definirTipo(t) {
  tipo = t;
  $$('#tipo button').forEach((b) => b.classList.toggle('sel', b.dataset.v === t));
  $('.col-cod').textContent = t === 'servico' ? 'NBS' : 'NCM';
  $('.col-aliq').textContent = t === 'servico' ? 'ISS (%)' : 'ICMS (%)';
  atualizarTodasBases();
  $$('#linhas input[name="codigo"]').forEach((i) => { i.placeholder = t === 'servico' ? '9 dígitos' : '8 dígitos'; i.maxLength = t === 'servico' ? 9 : 8; });
  carregarClassificacoes();
  carregarAtividades();
}
form.regime.addEventListener('change', definirRegime);
function definirRegime() {
  const simples = form.regime.value === 'simples';
  $('#bloco-simples').classList.toggle('oculto', !simples);
  $$('.so-regular').forEach((e) => e.classList.toggle('oculto', simples));
  atualizarTodasBases();
  return atualizarAliquotas();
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
// Mesma conta do servidor (src/tributos-transicao.js): valor do item, ICMS/ISS e base automática do IBS/CBS.
function atualizarBase(tr) {
  const v = (n) => Number(tr.querySelector(`[name="${n}"]`).value || 0);
  const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
  const valor = r2(v('quantidade') * v('valorUnitario') + v('outros') - v('desconto'));
  tr.querySelector('.base').textContent = moeda(valor);
  const campoAliq = tr.querySelector('[name="aliquota"]');
  const padrao = aliquotaPadraoItem();
  campoAliq.placeholder = String(padrao).replace('.', ',');
  const aliq = campoAliq.value === '' ? padrao : Number(campoAliq.value);
  const imposto = r2(Math.max(valor, 0) * (aliq * fatorTransicao(anoDaNota())) / 100);
  const regra = regraBaseTela();
  const excl = (tipo === 'servico' ? regra.excluirIss : regra.excluirIcms) ? imposto : 0;
  const auto = Math.max(0, r2(valor - excl - r2(valor * regra.outrasExclusoes / 100)));
  const campoBase = tr.querySelector('[name="baseIbsCbs"]');
  campoBase.placeholder = auto.toFixed(2);
  tr.querySelector('.base-auto').textContent = `${tipo === 'servico' ? 'ISS' : 'ICMS'} ${moeda(imposto)}`
    + `${campoBase.value === '' ? '' : ' · base digitada'}`;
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
    aliquotas: { cbs: form.cbs.value, ibsUf: form.ibsUf.value, ibsMun: form.ibsMun.value,
      // alíquotas ainda as da decisão cadastrada: o aviso do resultado cita a decisão
      decisao: form.cbs.dataset.auto !== 'nao' ? form.cbs.dataset.decisao : undefined },
    simples: { cAtivSN: form.cAtivSN.value, crt: form.crt.value, pCBSSN: form.pCBSSN.value, pIBSSN: form.pIBSSN.value },
    baseIbsCbs: regraBaseTela(),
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
        // Vazio = alíquota padrão (Configuração) e base pela regra acima.
        [tipo === 'servico' ? 'aliquotaIss' : 'aliquotaIcms']: v('aliquota') === '' ? undefined : v('aliquota'),
        baseIbsCbs: v('baseIbsCbs') === '' ? undefined : v('baseIbsCbs'),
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
    if (importado.xml || importado.danfe) nota.origem = { xml: importado.xml || undefined, danfe: importado.danfe || undefined };
    const r = acao === 'salvar'
      ? await api('/api/notas', { method: 'POST', body: JSON.stringify(nota) })
      : await api('/api/simular', { method: 'POST', body: JSON.stringify(nota) });
    if (acao === 'salvar' && importado.arquivoDanfe && r.id) {
      // O PDF do DANFE vai junto da nota salva (só o dono vê).
      try {
        const d = await api(`/api/notas/${r.id}/danfe-externo`, {
          method: 'PUT', body: importado.arquivoDanfe, tipoConteudo: 'application/pdf',
          cabecalhos: { 'X-Nome-Arquivo': encodeURIComponent(importado.arquivoDanfe.name || 'danfe.pdf') },
        });
        r.comparacao = d.comparacao;
        r.importados = { ...(r.importados || {}), danfe: { modelo: d.danfe.modelo, temPdf: true } };
      } catch (e2) {
        (r.avisos = r.avisos || []).push(`A nota foi salva, mas o PDF do DANFE não: ${e2.message}`);
      }
    }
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

const resultados = new Map(); // dados de cada resultado desenhado (para comparar lado a lado)
let seqResultado = 0;

const AVISO_DANFE = 'O DANFE de produto (NF-e) não é oficial da Receita Federal: não existe gerador oficial para ele. '
  + 'O PDF é gerado com a biblioteca NFePHP sped-da, considerada o padrão ouro da comunidade: mais de uma década em produção, '
  + 'comunidade gigantesca e rápida atualização com as regras da SEFAZ. Documento de simulação, sem validade fiscal.';

function renderResultado(n, salva) {
  const chave = String(++seqResultado);
  resultados.set(chave, { nota: n, salva, documento: salva ? null : importado.documento, danfe: salva ? null : importado.danfe,
    pdfDanfe: salva ? null : urlPdfDanfe() });
  const temImportado = !!(n.comparacao || n.importados?.xml || n.importados?.danfe);
  const t = n.totais || {};
  const simples = n.regime === 'simples';
  const servico = n.tipo === 'servico';
  const nomeLocal = servico ? 'ISS' : 'ICMS';
  const valorLocal = Number(t[servico ? 'iss' : 'icms'] || 0);
  const avisos = (n.avisos || []).map((a) => `<div class="avisos">${esc(a)}</div>`).join('');
  const falhaOper = t.erros ? `<div class="falha"><b>A calculadora recusou a operação:</b><ul>${t.erros.map((e) => `<li>${esc(e.title || '')} ${esc(e.detail || '')}</li>`).join('')}</ul></div>` : '';
  const links = salva && n.id ? `<div class="links">
      <a href="/notas/${n.id}/espelho" target="_blank">Espelho da nota (imprimir/PDF)</a>
      ${n.tipo === 'servico' ? `<a href="/api/notas/${n.id}/danfse" target="_blank">DANFSe oficial (PDF)</a>` : ''}
      ${n.tipo === 'material' ? `<a href="/api/notas/${n.id}/danfe" target="_blank" title="${esc(AVISO_DANFE)}">DANFE (PDF, NFePHP)</a>` : ''}
      ${n.tipo === 'material' && n.importados?.xml?.modelo === 'NF-e' ? `<a href="/api/notas/${n.id}/danfe?origem=importado" target="_blank">DANFE do XML importado</a>` : ''}
      ${n.tipo === 'material' ? `<a href="/api/notas/${n.id}/xml-nfe" title="NF-e completa usada no DANFE">XML NF-e completo</a>` : ''}
      ${n.tipo === 'servico' || !simples ? `<a href="/api/notas/${n.id}/xml">${n.tipo === 'material' ? 'XML grupos IBS/CBS' : 'XML'}</a>` : ''}
      <a href="/api/notas/${n.id}?detalhe=completo" target="_blank">JSON completo</a>
      <a href="/notas/${n.id}/comparar" target="_blank">Comparar nota × espelho × DANFE</a>
    </div>` : '';
  const botoesComparar = temImportado ? `<div class="acoes">
      <button type="button" class="sec" data-divergencias="${chave}">Mostrar divergências</button>
      <button type="button" class="sec" data-lado="${chave}">Comparar lado a lado</button>
    </div>` : '';
  const linhas = (n.itens || []).map((i) => `
    <tr>
      <td>${i.numero}</td>
      <td>${esc(i.descricao)}<div class="memoria">${esc(i.ncm ? `NCM ${i.ncm}` : `NBS ${i.nbs}`)} · cClassTrib ${esc(i.cClassTrib)}${i.cst ? ` · CST ${esc(i.cst)}` : ''}</div>
        ${(i.erros || []).map((e) => `<div class="erros-item">${esc(e.code || '')} ${esc(e.title || '')}: ${esc(e.detail || '')}</div>`).join('')}
        ${memoria(i.grupoOficial)}</td>
      <td>${selo(i.estado)}</td>
      <td class="v">${moeda(i.valorItem ?? i.baseCalculo)}</td>
      <td class="v">${moeda(i.tributos?.[servico ? 'iss' : 'icms'])}${aliqItem(i, servico)}</td>
      <td class="v">${moeda(i.baseCalculo)}${i.baseIbsCbsInformada !== null && i.baseIbsCbsInformada !== undefined ? '<div class="memoria">digitada</div>' : ''}</td>
      <td class="v">${moeda(i.tributos?.cbs)}</td>
      ${simples ? '' : `<td class="v">${moeda(i.tributos?.ibsUf)}</td><td class="v">${moeda(i.tributos?.ibsMun)}</td>`}
      <td class="v">${moeda(i.tributos?.ibs)}</td>
      <td class="v"><b>${moeda(i.tributos?.total)}</b></td>
    </tr>`).join('');
  return `<div class="cartao" data-resultado="${chave}">
    <div class="titulo-linha">
      <h2>${salva ? `Nota nº ${n.numero} salva` : 'Resultado da simulação'} ${selo(n.situacao)}</h2>
      ${links}
    </div>
    ${avisos}${falhaOper}
    ${salva && n.id && n.tipo === 'material' ? `<div class="aviso-danfe"><b>Sobre o DANFE:</b> ${esc(AVISO_DANFE)}</div>` : ''}
    <div class="totais">
      <div class="total"><span>Valor dos itens</span><strong>${moeda(t.valorItens ?? t.baseCalculo)}</strong></div>
      <div class="total"><span>${nomeLocal}</span><strong>${moeda(valorLocal)}</strong></div>
      <div class="total"><span>Base do IBS/CBS</span><strong>${moeda(t.baseCalculo)}</strong></div>
      <div class="total"><span>CBS</span><strong>${moeda(t.cbs)}</strong></div>
      <div class="total"><span>IBS</span><strong>${moeda(t.ibs)}</strong></div>
      ${t.impostoSeletivo ? `<div class="total"><span>Imposto Seletivo</span><strong>${moeda(t.impostoSeletivo)}</strong></div>` : ''}
      <div class="total destaque"><span>Total IBS/CBS${t.impostoSeletivo ? '/IS' : ''}</span><strong>${moeda(t.tributos)}</strong></div>
      <div class="total"><span>Carga IBS/CBS</span><strong>${pct(t.cargaEfetiva)}</strong></div>
      <div class="total destaque"><span>Total com ${nomeLocal}</span><strong>${moeda(t.tributosComIcmsIss ?? t.tributos)}</strong></div>
      ${t.cargaTotal !== undefined ? `<div class="total"><span>Carga total</span><strong>${pct(t.cargaTotal)}</strong></div>` : ''}
    </div>
    <p class="memoria">${esc(textoRegraBase(n.baseIbsCbs))}</p>
    <div class="tabela-rolagem"><table>
      <thead><tr><th>#</th><th>Item</th><th>Estado</th><th class="direita">Valor</th><th class="direita">${nomeLocal}</th>
        <th class="direita">Base IBS/CBS</th><th class="direita">CBS</th>
        ${simples ? '' : '<th class="direita">IBS UF</th><th class="direita">IBS Mun</th>'}<th class="direita">IBS</th><th class="direita">Tributos</th></tr></thead>
      <tbody>${linhas}</tbody>
    </table></div>
    <p class="memoria">Calculado por ${esc(n.versoes?.calculadora || '')} ${n.versoes?.versaoApp ? `v${esc(n.versoes.versaoApp)}` : ''} ${n.versoes?.versaoDb ? `· base ${esc(n.versoes.versaoDb)}` : ''}</p>
    ${n.comparacao ? `<div class="area-divergencias">${ComparacaoUI.quadro(n.comparacao, { titulo: 'Divergências entre as tags' })}</div>` : '<div class="area-divergencias oculto"></div>'}
    ${botoesComparar}
    <div class="area-lado oculto"></div>
  </div>`;
}

function aliqItem(i, servico) {
  const nominal = servico ? i.aliquotaIss : i.aliquotaIcms;
  if (nominal === null || nominal === undefined) return '';
  const efetiva = i.aliquotaEfetiva ?? nominal;
  return `<div class="memoria">${pct(efetiva)}${Number(efetiva) !== Number(nominal) ? ` (${pct(nominal)} × transição)` : ''}</div>`;
}

function textoRegraBase(r) {
  if (!r) return 'Base do IBS/CBS = valor do item (nota salva antes do cálculo de ICMS/ISS).';
  const partes = [r.excluirIcms && 'ICMS', r.excluirIss && 'ISS', Number(r.outrasExclusoes) > 0 && `outras exclusões de ${pct(r.outrasExclusoes)}`].filter(Boolean);
  return partes.length ? `Base do IBS/CBS = valor do item − ${partes.join(' − ')} (salvo base digitada no item).`
    : 'Base do IBS/CBS = valor do item, sem exclusões (salvo base digitada no item).';
}

function memoria(g) {
  const m = g?.IBSCBS?.memoriaCalculo || g?.memoriaCalculo;
  if (!m) return '';
  return `<details><summary>memória de cálculo</summary><div class="memoria">${Object.entries(m).map(([k, v]) => `<p><b>${esc(k)}</b>: ${esc(v)}</p>`).join('')}</div></details>`;
}


// ------------------------------------------------------------------ Documentos externos (XML / DANFE)
const importado = { xml: null, nomeXml: null, documento: null, avisosXml: [], danfe: null, arquivoDanfe: null };
let urlDanfe = null;
function urlPdfDanfe() {
  if (!importado.arquivoDanfe) return null;
  if (!urlDanfe) urlDanfe = URL.createObjectURL(importado.arquivoDanfe);
  return urlDanfe;
}

$('#importar-xml').addEventListener('click', () => $('#arquivo-xml').click());
$('#importar-danfe').addEventListener('click', () => $('#arquivo-danfe').click());

$('#arquivo-xml').addEventListener('change', async (ev) => {
  const arquivo = ev.target.files[0];
  ev.target.value = '';
  if (!arquivo) return;
  const botao = $('#importar-xml');
  botao.disabled = true;
  try {
    if (arquivo.size > 6 * 1024 * 1024) throw new Error('O XML passa de 6 MB.');
    const xml = await arquivo.text();
    const r = await api('/api/importar/xml', { method: 'POST', body: xml, tipoConteudo: 'application/xml' });
    Object.assign(importado, { xml, nomeXml: arquivo.name, documento: r.documento, avisosXml: r.avisos || [] });
    const avisos = await preencherFormulario(r.nota);
    importado.avisosXml.push(...avisos);
    desenharImportados();
    $('#resultado').innerHTML = '';
  } catch (e) {
    desenharImportados(`Não foi possível usar o XML: ${e.message}`);
  } finally {
    botao.disabled = false;
  }
});

$('#arquivo-danfe').addEventListener('change', async (ev) => {
  const arquivo = ev.target.files[0];
  ev.target.value = '';
  if (!arquivo) return;
  const botao = $('#importar-danfe');
  botao.disabled = true;
  try {
    if (arquivo.size > 10 * 1024 * 1024) throw new Error('O PDF passa de 10 MB.');
    const r = await api('/api/importar/danfe', { method: 'POST', body: arquivo, tipoConteudo: 'application/pdf' });
    if (urlDanfe) { URL.revokeObjectURL(urlDanfe); urlDanfe = null; }
    Object.assign(importado, { danfe: r.danfe, arquivoDanfe: arquivo });
    desenharImportados();
  } catch (e) {
    desenharImportados(`Não foi possível ler o DANFE: ${e.message}`);
  } finally {
    botao.disabled = false;
  }
});

// ------------------------------------------------------------------ Criação em Massa (ZIP)
$('#criacao-massa').addEventListener('click', () => $('#arquivo-massa').click());
$('#arquivo-massa').addEventListener('change', async (ev) => {
  const arquivo = ev.target.files[0];
  ev.target.value = '';
  if (arquivo) await criarEmMassa(arquivo);
});

const LIGADO_POR = { chave: 'pela chave de acesso', nome: 'pelo nome do arquivo', 'único': 'único XML e PDF sem par' };
const SELO_MASSA = { ok: ['ok', 'ok'], divergente: ['alerta', 'divergências'], erro: ['erro', 'erro'] };

async function criarEmMassa(arquivo) {
  const area = $('#massa');
  const botao = $('#criacao-massa');
  const estado = { nome: arquivo.name, total: 0, pdfs: 0, ignorados: [], linhas: [], lendo: null, fim: null, falha: null };
  const desenhar = () => { area.innerHTML = htmlMassa(estado); };
  area.classList.remove('oculto');
  botao.disabled = true;
  desenhar();
  try {
    if (arquivo.size > 50 * 1024 * 1024) throw new Error('O ZIP passa de 50 MB. Divida em lotes menores.');
    const r = await fetch('/api/importar/massa', { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: arquivo });
    if (r.status === 401) { location.href = `/inicio?volta=${encodeURIComponent(location.pathname)}`; return; }
    if (!r.ok) {
      const corpo = await r.json().catch(() => ({}));
      throw new Error(corpo.erro || `Erro ${r.status}`);
    }
    const leitor = r.body.getReader();
    const dec = new TextDecoder();
    let resto = '';
    for (;;) {
      const { value, done } = await leitor.read();
      resto += dec.decode(value || new Uint8Array(), { stream: !done });
      const partes = resto.split('\n');
      resto = done ? '' : partes.pop();
      for (const l of partes) {
        if (!l.trim()) continue;
        const ev = JSON.parse(l);
        if (ev.tipo === 'inicio') Object.assign(estado, { total: ev.xmls, pdfs: ev.pdfs, ignorados: ev.ignorados || [] });
        else if (ev.tipo === 'lendo') estado.lendo = ev.arquivo;
        else if (ev.tipo === 'arquivo') { estado.lendo = null; estado.linhas.push(ev); }
        else if (ev.tipo === 'fim') estado.fim = ev;
        else if (ev.tipo === 'falha') estado.falha = ev.erro;
      }
      desenhar();
      if (done) break;
    }
    if (!estado.fim && !estado.falha) estado.falha = 'A conexão caiu antes do fim. As notas já criadas estão em Notas salvas.';
  } catch (e) {
    estado.falha = e.message;
  } finally {
    botao.disabled = false;
    desenhar();
  }
}

function htmlMassa(s) {
  const feitos = s.linhas.length;
  const cab = `<div class="titulo-linha"><h3>Criação em Massa · ${esc(s.nome)}</h3>
    ${s.fim || s.falha ? '<div class="acoes"><button type="button" class="sec" id="fechar-massa">Fechar</button></div>' : ''}</div>`;
  let andamento = '';
  if (!s.fim && !s.falha) {
    andamento = s.total
      ? `<p class="ajuda">${s.lendo ? `Lendo o DANFE ${esc(s.lendo.split('/').pop())}…` : `Calculando e salvando: ${feitos} de ${s.total} XML(s)…`}</p><progress max="${s.total}" value="${feitos}"></progress>`
      : '<p class="ajuda">Enviando e abrindo o ZIP…</p>';
  }
  const r = s.fim?.resumo;
  const resumo = r ? `<div class="massa-resumo">
      <span class="selo">${r.arquivos} XML(s)</span>
      <span class="selo ok">${r.criadas} nota(s) criada(s)</span>
      <span class="selo ok">${r.ok} sem divergência</span>
      <span class="selo ${r.divergentes ? 'alerta' : ''}">${r.divergentes} com divergências</span>
      <span class="selo ${r.erros ? 'erro' : ''}">${r.erros} com erro</span>
      <span class="selo">${r.comDanfe} com DANFE</span></div>` : '';
  const falha = s.falha ? `<p class="mensagem erro">${esc(s.falha)}</p>` : '';
  const linhas = s.linhas.map((l) => {
    const [classe, rotulo] = SELO_MASSA[l.situacao] || ['', l.situacao];
    const det = [
      l.erro ? `<p class="det">${esc(l.erro)}</p>` : '',
      ...(l.detalhes || []).map((d) => `<p class="det">${esc(d)}</p>`),
      ...(l.avisos || []).map((a) => `<p class="det">⚠ ${esc(a)}</p>`),
    ].join('');
    const nomeDanfe = l.danfe ? `${esc(l.danfe.split('/').pop())}${l.ligadoPor ? ` <span class="det">(${esc(LIGADO_POR[l.ligadoPor] || l.ligadoPor)})</span>` : ''}` : '<span class="ajuda">—</span>';
    return `<tr>
      <td class="arquivo">${esc(l.xml.split('/').pop())}${l.modelo ? `<p class="det">${esc(l.modelo)}${l.numeroDocumento ? ` nº ${esc(l.numeroDocumento)}` : ''}</p>` : ''}</td>
      <td class="arquivo">${nomeDanfe}</td>
      <td>${l.numero ?? '—'}</td>
      <td><span class="selo ${classe}">${esc(rotulo)}</span>${det ? `<details><summary>detalhes</summary>${det}</details>` : ''}</td>
      <td class="v">${l.notaId ? `${l.divergencias} de ${l.comparados}` : '—'}</td>
      <td class="v">${l.totais ? moeda(l.totais.tributos) : '—'}</td>
      <td class="links">${l.notaId ? `<a href="/notas/${l.notaId}/comparar" target="_blank">comparar</a> <a href="/notas/${l.notaId}/espelho" target="_blank">espelho</a>` : ''}</td>
    </tr>`;
  }).join('');
  const tabela = s.linhas.length ? `<div class="tabela-rolagem"><table class="lista">
      <thead><tr><th>XML</th><th>DANFE</th><th>Nota</th><th>Situação</th><th>Divergências</th><th>Tributos</th><th></th></tr></thead>
      <tbody>${linhas}</tbody></table></div>` : '';
  const soltos = (s.fim?.pdfsSemXml || []).map((p) => `<li>${esc(p.arquivo.split('/').pop())}: ${esc(p.motivo)}</li>`);
  const ignorados = s.ignorados.map((i) => `<li>${esc(i.nome.split('/').pop())}: ${esc(i.motivo)}</li>`);
  const extras = soltos.length || ignorados.length
    ? `<details ${soltos.length ? 'open' : ''}><summary>${soltos.length} DANFE(s) sem XML · ${ignorados.length} arquivo(s) ignorado(s)</summary><ul class="ajuda">${soltos.join('')}${ignorados.join('')}</ul></details>` : '';
  return cab + andamento + falha + resumo + tabela + extras;
}

$('#massa').addEventListener('click', (ev) => {
  if (ev.target.id === 'fechar-massa') { $('#massa').classList.add('oculto'); $('#massa').innerHTML = ''; }
});

/** Preenche a tela com a nota lida do XML. Devolve avisos do que não deu para preencher. */
async function preencherFormulario(n) {
  const avisos = [];
  form.regime.value = n.regime === 'simples' ? 'simples' : 'regular';
  if (n.dataFatoGerador) form.data.value = n.dataFatoGerador;
  definirTipo(n.tipo === 'servico' ? 'servico' : 'material');
  if (n.uf && [...form.uf.options].some((o) => o.value === n.uf)) {
    form.uf.value = n.uf;
    await carregarMunicipios(n.municipio);
    if (n.municipio && String(form.municipio.value) !== String(n.municipio)) avisos.push(`Município ${n.municipio} do XML não encontrado na tabela oficial: confira o município.`);
  } else if (n.uf) {
    avisos.push(`UF ${n.uf} do XML não encontrada: confira a UF e o município.`);
  }
  await definirRegime();
  const a = n.aliquotas || {};
  if (!form.cbs.disabled && a.cbs !== null && a.cbs !== undefined) {
    form.cbs.dataset.auto = 'nao';
    form.cbs.value = a.cbs; form.ibsUf.value = a.ibsUf ?? ''; form.ibsMun.value = a.ibsMun ?? '';
  }
  if (n.simples?.crt && [...form.crt.options].some((o) => o.value === n.simples.crt)) form.crt.value = n.simples.crt;
  const doc = (d) => ComparacaoUI.docFmt(d).replace('—', '');
  form.emitDoc.value = doc(n.emitente?.cnpj || n.emitente?.cpf);
  form.emitNome.value = n.emitente?.nome || '';
  form.destDoc.value = doc(n.destinatario?.cpfCnpj);
  form.destNome.value = n.destinatario?.nome || '';
  form.observacoes.value = n.observacoes || '';
  $('#linhas').innerHTML = '';
  for (const it of n.itens || []) {
    adicionarItem({
      descricao: it.descricao || '', codigo: it.ncm || it.nbs || '', cClassTrib: it.cClassTrib || '', cst: it.cst || '',
      quantidade: it.quantidade ?? 1, unidade: it.unidade || 'UN', valorUnitario: it.valorUnitario ?? 0,
      desconto: it.desconto || 0, outros: it.outros || 0,
      aliquota: (n.tipo === 'servico' ? it.aliquotaIss : it.aliquotaIcms) ?? '',
      baseIbsCbs: it.baseIbsCbs ?? '',
    });
  }
  if (n.baseIbsCbs) aplicarRegraBase(n.baseIbsCbs, 'da nota importada');
  $$('#linhas [name="cst"]').forEach((i) => { if (i.value) i.dataset.manual = '1'; });
  return avisos;
}

function desenharImportados(erro) {
  const partes = [];
  if (erro) partes.push(`<div class="falha">${esc(erro)}</div>`);
  const d = importado.documento;
  if (d) {
    partes.push(`<div class="importado">
      <div class="titulo-linha"><div><span class="selo ok">XML</span> <b>${esc(d.modelo)} nº ${esc(d.numero || '—')}</b>
        · ${d.itens.length} ${d.itens.length === 1 ? 'item' : 'itens'} · ${esc(importado.nomeXml || '')}
        ${d.chave ? `<div class="memoria">chave ${esc(d.chave)}</div>` : ''}</div>
        <button type="button" class="sec" data-remover="xml">Remover XML</button></div>
      ${(importado.avisosXml || []).map((a) => `<div class="avisos">${esc(a)}</div>`).join('')}
      <p class="memoria">A tela foi preenchida com os dados do XML. Ao simular ou salvar, as tags de CBS/IBS do XML são comparadas com o cálculo oficial.</p>
    </div>`);
  }
  const f = importado.danfe;
  if (f) {
    partes.push(`<div class="importado">
      <div class="titulo-linha"><div><span class="selo ok">DANFE</span> <b>${esc(f.modelo === 'desconhecido' ? 'PDF' : f.modelo)}${f.numero ? ` nº ${esc(f.numero)}` : ''}</b>
        · ${f.camposEncontrados || 0} campos lidos do PDF · ${esc(importado.arquivoDanfe?.name || '')}</div>
        <div class="acoes">${importado.arquivoDanfe ? `<a href="${urlPdfDanfe()}" target="_blank">ver PDF</a>` : ''}
        <button type="button" class="sec" data-remover="danfe">Remover DANFE</button></div></div>
      ${(f.avisos || []).map((a) => `<div class="avisos">${esc(a)}</div>`).join('')}
      <details><summary>conferir / corrigir os valores lidos do DANFE</summary>
        <div id="form-danfe">${ComparacaoUI.formDanfe(f)}</div>
        <div class="botoes"><button type="button" class="sec" id="aplicar-danfe">Aplicar correções</button></div>
      </details>
    </div>`);
  }
  if (!partes.length) partes.push('<p class="ajuda">Aceita XML de NF-e (com os grupos IBSCBS) ou de NFS-e nacional. O DANFE/DANFSe em PDF é lido automaticamente (melhor esforço) e você pode corrigir os valores.</p>');
  $('#importados').innerHTML = partes.join('');
}

$('#importados').addEventListener('click', (ev) => {
  const qual = ev.target.dataset.remover;
  if (qual === 'xml') Object.assign(importado, { xml: null, nomeXml: null, documento: null, avisosXml: [] });
  if (qual === 'danfe') {
    if (urlDanfe) { URL.revokeObjectURL(urlDanfe); urlDanfe = null; }
    Object.assign(importado, { danfe: null, arquivoDanfe: null });
  }
  if (qual) { desenharImportados(); return; }
  if (ev.target.id === 'aplicar-danfe') {
    importado.danfe = ComparacaoUI.aplicarCorrecoes(importado.danfe, ComparacaoUI.lerCorrecoes($('#form-danfe')));
    desenharImportados();
  }
});

// Botões dos resultados: "Mostrar divergências" e "Comparar lado a lado"
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-divergencias], [data-lado]');
  if (!b) return;
  const chave = b.dataset.divergencias || b.dataset.lado;
  const reg = resultados.get(chave);
  const cartao = b.closest('[data-resultado]');
  if (!reg || !cartao) return;
  b.disabled = true;
  try {
    await completarRegistro(reg);
    if (b.dataset.divergencias) {
      const area = cartao.querySelector('.area-divergencias');
      area.innerHTML = ComparacaoUI.quadro(reg.nota.comparacao, { titulo: 'Divergências entre as tags', aberto: true });
      area.classList.remove('oculto');
      ComparacaoUI.destacar(cartao, reg.nota.comparacao);
      area.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      const area = cartao.querySelector('.area-lado');
      const extra = reg.pdfDanfe ? `<p><a href="${reg.pdfDanfe}" target="_blank">abrir o PDF do DANFE</a></p>` : '';
      area.innerHTML = ComparacaoUI.ladoALado({ documento: reg.documento, espelho: reg.nota, danfe: reg.danfe, extraDanfe: extra });
      area.classList.toggle('oculto');
      ComparacaoUI.destacar(cartao, reg.nota.comparacao);
      if (!area.classList.contains('oculto')) area.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } catch (e) {
    mostrarErro(e.corpo || { erro: e.message });
  } finally {
    b.disabled = false;
  }
});

/** Para nota salva, busca o XML/DANFE guardados e as divergências. */
async function completarRegistro(reg) {
  if (!reg.salva || !reg.nota.id || reg.completo) return;
  const [completa, comparacao] = await Promise.all([
    api(`/api/notas/${reg.nota.id}`),
    api(`/api/notas/${reg.nota.id}/divergencias`),
  ]);
  reg.documento = completa.documentoOrigem;
  reg.danfe = completa.danfe;
  reg.pdfDanfe = completa.importados?.danfe?.temPdf ? `/api/notas/${reg.nota.id}/danfe-externo` : null;
  reg.nota = { ...completa, comparacao };
  reg.completo = true;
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
        <a href="/notas/${n.id}/comparar" target="_blank" title="Comparar com XML e DANFE importados">comparar${n.importados?.xml || n.importados?.danfe ? ' ●' : ''}</a>
        ${n.tipo === 'servico' ? `<a href="/api/notas/${n.id}/danfse" target="_blank">DANFSe</a>` : ''}
        ${n.tipo === 'material' ? `<a href="/api/notas/${n.id}/danfe" target="_blank" title="${esc(AVISO_DANFE)}">DANFE</a>` : ''}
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
    <tbody>${linha('Calculadora regime regular', v.regimeRegular)}${linha('Calculadora Simples Nacional', v.simplesNacional)}${linhaDanfse(v.danfse)}${linhaDanfe(v.danfe)}${impl}</tbody></table></div>`;
  const h = await api('/api/atualizacoes?limite=50').catch(() => []);
  $('#atualizacoes').innerHTML = h.map((e) => `<tr><td>${e.quando ? new Date(e.quando).toLocaleString('pt-BR') : ''}</td><td>${esc(e.componente || '')}</td><td>${seloEvento(e.evento)}</td><td>${esc(e.mensagem || '')}</td></tr>`).join('')
    || '<tr><td colspan="4" class="ajuda">Nenhuma verificação registrada ainda.</td></tr>';
}

function linhaDanfse(d) {
  const nome = 'Gerador de DANFSe (NFS-e)';
  const desc = 'Gerador oficial da Receita Federal (calculadora-rtc-gerador-danfse). Gera o PDF do DANFSe a partir do XML da NFS-e.';
  if (!d || !d.instalado) return `<tr><td>${nome}</td><td>não instalado</td><td>—</td><td>${desc}</td></tr>`;
  const detalhes = [
    d.commit ? `Commit <code>${esc(d.commit.slice(0, 7))}</code>` : '',
    d.dependenciasAtualizadas ? `dependência atualizada por segurança: ${esc(d.dependenciasAtualizadas)}` : '',
    d.online ? '' : '<span class="selo erro">fora do ar</span>',
  ].filter(Boolean).join(' · ');
  const versao = d.versao || (d.commit ? d.commit.slice(0, 7) : 'instalado');
  return `<tr><td>${nome}</td><td>${esc(versao)}</td><td>—</td><td>${desc}${detalhes ? `<br><span class="ajuda">${detalhes}</span>` : ''}</td></tr>`;
}

function linhaDanfe(d) {
  const nome = 'Gerador de DANFE de produto (PHP NFePHP sped-da)';
  const desc = 'Não é oficial da Receita Federal (a Receita não publica gerador de DANFE de NF-e), mas é o padrão ouro da comunidade: mais de uma década em produção e atualização rápida com as regras da SEFAZ.';
  if (!d || !d.spedDa) {
    const php = d && d.php ? `PHP ${esc(d.php)} instalado; falta a biblioteca sped-da.` : 'PHP não encontrado.';
    return `<tr><td>${nome}</td><td>não instalado</td><td>—</td><td>${desc}<br><span class="ajuda">${php}</span></td></tr>`;
  }
  const detalhes = [
    d.php ? `PHP ${esc(d.php)}` : 'PHP não encontrado',
    d.spedCommon ? `sped-common ${esc(d.spedCommon)}` : '',
    d.php && !d.pronto ? '<span class="selo erro">faltam extensões do PHP (dom, gd, mbstring)</span>' : '',
  ].filter(Boolean).join(' · ');
  return `<tr><td>${nome}</td><td>${esc(d.spedDa)}</td><td>—</td><td>${desc}<br><span class="ajuda">${detalhes}</span></td></tr>`;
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
  carregarRegras().catch(() => {});
  form.data.value = hoje();
  verificarSaude();
  setInterval(verificarSaude, 30000);
  await carregarUfs();
  await carregarPadroesTributos();
  definirTipo('material');
  definirRegime();
  adicionarItem();
})();
