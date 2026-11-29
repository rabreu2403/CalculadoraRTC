// =============================================================================
// Agente de atualização automática do simulador.
//
// Para cada repositório oficial da Receita Federal:
//   1. compara o último commit do ramo (main) com a versão em uso (.env);
//   2. se mudou, compila a imagem nova SEM tocar no que está no ar;
//   3. sobe a imagem nova isolada ("candidata") e roda testes de fumaça;
//   4. se passou, implanta (docker compose up) e confere de ponta a ponta pela API;
//   5. se qualquer passo falhar, mantém ou volta para a versão anterior.
// Tudo fica registrado em /estado/atualizacoes.jsonl (aba "Sistema" da interface).
//
// Uso:
//   node atualizador.mjs              uma verificação (implanta se houver novidade)
//   node atualizador.mjs --verificar  só informa, não implanta
//   node atualizador.mjs --laco       verifica a cada INTERVALO_HORAS (modo do container)
// =============================================================================
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const env = process.env;
const PROJETO_DIR = env.PROJETO_DIR || '/projeto';
const ENV_ARQ = path.join(PROJETO_DIR, '.env');
const ESTADO_DIR = env.ESTADO_DIR || '/estado';
const LOG = path.join(ESTADO_DIR, 'atualizacoes.jsonl');
const VERSOES = path.join(ESTADO_DIR, 'versoes.json');
const RAMO = env.RAMO || 'main';
const GIT_BASE = (env.GIT_BASE_URL || 'https://github.com/ReceitaFederal').replace(/\/$/, '');
const REDE = env.REDE || 'simulador-nf_default';
const API_URL = env.API_URL || 'http://api:3000';
const AUTO_IMPLANTAR = (env.AUTO_IMPLANTAR || 'true') === 'true';
const AMOSTRAS = env.AMOSTRAS || '/amostras';
const INTERVALO_HORAS = Number(env.INTERVALO_HORAS || 6);
const args = process.argv.slice(2);
const SO_VERIFICAR = args.includes('--verificar');

// A calculadora do Simples usa o banco gerado com os scripts do regime regular,
// por isso uma versão nova do regime regular também reconstrói o Simples.
const COMPONENTES = [
  { nome: 'regime-regular', repo: 'calculadora-rtc-regime-regular', variavel: 'RR_REF',
    servicos: ['calc-regime-regular', 'calc-simples-nacional'] },
  { nome: 'simples-nacional', repo: 'calculadora-rtc-simples-nacional', variavel: 'SN_REF',
    servicos: ['calc-simples-nacional'] },
  { nome: 'danfse', repo: 'calculadora-rtc-gerador-danfse', variavel: 'DANFSE_REF', servicos: ['danfse'] },
];
const PORTAS = { 'calc-regime-regular': 8080, 'calc-simples-nacional': 8082, danfse: 8080 };

// ---------------------------------------------------------------- utilidades

const curto = (s) => (s ? s.slice(0, 7) : '-');
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

function registrar(componente, evento, mensagem, extra = {}) {
  fs.mkdirSync(ESTADO_DIR, { recursive: true });
  const linha = { quando: new Date().toISOString(), componente, evento, mensagem, ...extra };
  fs.appendFileSync(LOG, `${JSON.stringify(linha)}\n`);
  console.log(`[${new Date().toLocaleString('pt-BR')}] ${componente}: ${evento} - ${mensagem}`);
}

function lerEnv() {
  const v = {};
  for (const l of fs.readFileSync(ENV_ARQ, 'utf8').split('\n')) {
    const m = l.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) v[m[1]] = m[2].trim();
  }
  return v;
}

function gravarEnv(variavel, valor) {
  const texto = fs.readFileSync(ENV_ARQ, 'utf8');
  const re = new RegExp(`^${variavel}=.*$`, 'm');
  fs.writeFileSync(ENV_ARQ, re.test(texto) ? texto.replace(re, `${variavel}=${valor}`) : `${texto.trimEnd()}\n${variavel}=${valor}\n`);
}

function atualizarVersoes(alterado) {
  let v = { componentes: {} };
  try { v = JSON.parse(fs.readFileSync(VERSOES, 'utf8')); } catch { /* primeiro uso */ }
  const e = lerEnv();
  v.verificadoEm = new Date().toISOString();
  for (const c of COMPONENTES) {
    v.componentes[c.nome] = { ...(v.componentes[c.nome] || {}), repositorio: c.repo, ref: e[c.variavel] };
  }
  if (alterado) v.componentes[alterado].implantadoEm = new Date().toISOString();
  fs.mkdirSync(ESTADO_DIR, { recursive: true });
  fs.writeFileSync(VERSOES, JSON.stringify(v, null, 2));
}

/** Executa um comando e devolve { codigo, saida }. */
function rodar(cmd, argumentos, { envExtra = {}, silencioso = true } = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, argumentos, { cwd: PROJETO_DIR, env: { ...env, ...envExtra } });
    let saida = '';
    const juntar = (d) => { saida += d; if (!silencioso) process.stdout.write(d); };
    p.stdout.on('data', juntar);
    p.stderr.on('data', juntar);
    p.on('close', (codigo) => resolve({ codigo, saida }));
    p.on('error', (e) => resolve({ codigo: -1, saida: e.message }));
  });
}
const compose = (argumentos, opcoes) =>
  rodar('docker', ['compose', '--project-directory', PROJETO_DIR, '-p', 'simulador-nf', ...argumentos], opcoes);

/** Último commit do ramo, pelo protocolo HTTP do git (sem precisar do git instalado). */
async function ultimoCommit(repo) {
  const r = await fetch(`${GIT_BASE}/${repo}.git/info/refs?service=git-upload-pack`, {
    headers: { 'User-Agent': 'git/2.49 simulador-nf-atualizador' }, signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const texto = await r.text();
  const m = texto.match(new RegExp(`([0-9a-f]{40}) refs/heads/${RAMO}(?:\\s|$)`));
  if (!m) throw new Error(`ramo ${RAMO} não encontrado`);
  return m[1];
}

// ---------------------------------------------------------------- testes de fumaça

async function esperarHttp(url, segundos) {
  const fim = Date.now() + segundos * 1000;
  while (Date.now() < fim) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(5000) }); if (r.ok) return true; } catch { /* ainda subindo */ }
    await espera(3000);
  }
  return false;
}

async function postar(url, arquivo, tipo = 'application/json') {
  const r = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': tipo }, body: fs.readFileSync(path.join(AMOSTRAS, arquivo)),
    signal: AbortSignal.timeout(60000),
  });
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, buf, json: () => JSON.parse(buf.toString('utf8')) };
}

const TESTES = {
  async 'calc-regime-regular'(base) {
    if (!(await esperarHttp(`${base}/api/calculadora/dados-abertos/versao`, 240))) throw new Error('não respondeu');
    const r = (await postar(`${base}/api/calculadora/observabilidade/regime-geral`, 'regime-regular.json')).json();
    if (!r.objetos?.every((o) => ['CALCULADO', 'CALCULO_SIMULADO'].includes(o.estadoItem))) {
      throw new Error(`resultado inesperado: ${JSON.stringify(r).slice(0, 300)}`);
    }
    const vCBS = r.total?.tribCalc?.IBSCBSTot?.gCBS?.vCBS;
    if (vCBS !== '9.00') throw new Error(`CBS calculada ${vCBS}, esperado 9.00`);
  },
  async 'calc-simples-nacional'(base) {
    if (!(await esperarHttp(`${base}/api/versao`, 240))) throw new Error('não respondeu');
    const r = (await postar(`${base}/api/calculadora/observabilidade/simples-nacional`, 'simples-nacional.json')).json();
    if (r.total?.totalTributos !== '40.00') throw new Error(`resultado inesperado: ${JSON.stringify(r).slice(0, 300)}`);
  },
  async danfse(base) {
    if (!(await esperarHttp(`${base}/health/ready`, 120))) throw new Error('não respondeu');
    const r = await postar(`${base}/api/danfse`, 'nfse.xml', 'application/xml');
    if (r.status !== 200 || r.buf.subarray(0, 4).toString() !== '%PDF') throw new Error(`não gerou o PDF (HTTP ${r.status})`);
  },
};

async function testarPontaAPonta() {
  if (!(await esperarHttp(`${API_URL}/api/saude`, 300))) throw new Error('o simulador não ficou saudável');
  for (const arquivo of ['nota-servico.json', 'nota-simples.json', 'nota-material.json']) {
    const r = (await postar(`${API_URL}/api/simular`, arquivo)).json();
    if (r.situacao !== 'CALCULADA') throw new Error(`${arquivo}: ${JSON.stringify(r).slice(0, 300)}`);
  }
}

// ---------------------------------------------------------------- fluxo principal

async function processar(c) {
  const atual = lerEnv()[c.variavel];
  let novo;
  try {
    novo = await ultimoCommit(c.repo);
  } catch (e) {
    registrar(c.nome, 'erro', `Não consegui consultar o repositório ${c.repo}: ${e.message}`);
    return false;
  }
  if (novo === atual) {
    registrar(c.nome, 'sem_novidade', `Versão em uso ${curto(atual)} é a mais recente.`);
    return true;
  }
  const versoes = { de: atual, para: novo };
  registrar(c.nome, 'nova_versao', `Nova versão ${curto(novo)} encontrada (em uso: ${curto(atual)}).`, versoes);
  if (SO_VERIFICAR || !AUTO_IMPLANTAR) {
    registrar(c.nome, 'aguardando', 'Implantação automática desligada; nada foi alterado.', versoes);
    return true;
  }

  // 1) Compila as imagens novas sem mexer nas que estão no ar
  const envNovo = { [c.variavel]: novo };
  registrar(c.nome, 'compilando', `Compilando ${c.servicos.join(', ')}.`, versoes);
  const build = await compose(['build', ...c.servicos], { envExtra: envNovo });
  if (build.codigo !== 0) {
    registrar(c.nome, 'falhou', `A compilação falhou; a versão atual continua no ar. ${build.saida.slice(-400)}`, versoes);
    return false;
  }

  // 2) Testa cada imagem candidata isolada, antes de trocar
  for (const s of c.servicos) {
    const imagem = (await compose(['config', '--images', s], { envExtra: envNovo })).saida.trim().split('\n').pop();
    const nome = `candidato-${s}`;
    await rodar('docker', ['rm', '-f', nome]);
    const r = await rodar('docker', ['run', '-d', '--name', nome, '--network', REDE, imagem]);
    try {
      if (r.codigo !== 0) throw new Error(r.saida.slice(-200));
      await TESTES[s](`http://${nome}:${PORTAS[s]}`);
    } catch (e) {
      registrar(c.nome, 'falhou', `O teste da versão nova de ${s} falhou (${e.message}); a versão atual continua no ar.`, versoes);
      return false;
    } finally {
      await rodar('docker', ['rm', '-f', nome]);
    }
  }
  registrar(c.nome, 'testado', 'A versão nova passou nos testes de fumaça.', versoes);

  // 3) Implanta e confere de ponta a ponta; se falhar, volta
  gravarEnv(c.variavel, novo);
  await compose(['up', '-d', '--no-deps', ...c.servicos]);
  try {
    await testarPontaAPonta();
  } catch (e) {
    gravarEnv(c.variavel, atual);
    await compose(['up', '-d', '--no-deps', ...c.servicos]);
    registrar(c.nome, 'revertido', `Falhou depois da troca (${e.message}); voltei para ${curto(atual)}.`, versoes);
    return false;
  }
  atualizarVersoes(c.nome);
  registrar(c.nome, 'implantado', `Versão ${curto(novo)} implantada e conferida de ponta a ponta.`, versoes);
  return true;
}

let rodando = false;
async function verificar() {
  if (rodando) { console.log('Outra verificação já está em andamento.'); return 0; }
  rodando = true;
  let falhas = 0;
  try {
    for (const c of COMPONENTES) if (!(await processar(c))) falhas += 1;
    atualizarVersoes();
  } finally {
    rodando = false;
  }
  return falhas;
}

if (args.includes('--laco')) {
  console.log(`Agente de atualização iniciado. Intervalo: ${INTERVALO_HORAS}h. Implantação automática: ${AUTO_IMPLANTAR}.`);
  await espera(Number(env.ESPERA_INICIAL_SEGUNDOS || 120) * 1000); // deixa o sistema subir
  for (;;) {
    try { await verificar(); } catch (e) { console.error('Erro na verificação:', e); }
    await espera(INTERVALO_HORAS * 3600 * 1000);
  }
} else {
  process.exit(await verificar());
}
