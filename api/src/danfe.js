'use strict';

// Gera o PDF do DANFE (NF-e modelo 55) chamando o PHP com a biblioteca NFePHP sped-da
// (api/danfe/gerar.php). O XML vai pela entrada padrão e o PDF volta pela saída padrão.
//
// Não existe gerador oficial da Receita Federal para o DANFE de NF-e. A sped-da é o
// padrão da comunidade: mais de uma década em produção, comunidade enorme e atualização
// rápida com as regras da SEFAZ.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PHP = process.env.PHP_BIN || 'php';
const SCRIPT = process.env.DANFE_SCRIPT || path.join(__dirname, '..', 'danfe', 'gerar.php');
const TIMEOUT_MS = Number(process.env.DANFE_TIMEOUT_MS || 30000);

const AVISO = 'O DANFE de NF-e (produto) não tem gerador oficial da Receita Federal. Este PDF é gerado com a biblioteca '
  + 'NFePHP sped-da, considerada o padrão ouro da comunidade: mais de uma década em produção, comunidade gigantesca '
  + 'e rápida atualização com as regras da SEFAZ.';

class ErroDanfe extends Error {
  constructor(mensagem, status) {
    super(mensagem);
    this.status = status;
  }
}

function executar(xml) {
  return new Promise((resolve, reject) => {
    let filho;
    try {
      filho = spawn(PHP, [SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      reject(new ErroDanfe(`PHP não encontrado (${e.message})`, 503));
      return;
    }
    const saida = [];
    const erros = [];
    const relogio = setTimeout(() => filho.kill('SIGKILL'), TIMEOUT_MS);
    filho.stdout.on('data', (c) => saida.push(c));
    filho.stderr.on('data', (c) => erros.push(c));
    filho.stdin.on('error', () => { /* o PHP pode fechar a entrada antes de ler tudo */ });
    filho.on('error', (e) => {
      clearTimeout(relogio);
      const semPhp = e.code === 'ENOENT';
      reject(new ErroDanfe(semPhp
        ? 'PHP não está instalado neste servidor. No Replit, rode "npm run atualizar" e clique em Run de novo (o .replit instala o PHP).'
        : `Falha ao chamar o PHP: ${e.message}`, 503));
    });
    filho.on('close', (codigo, sinal) => {
      clearTimeout(relogio);
      const msg = Buffer.concat(erros).toString('utf8').trim();
      if (sinal) return reject(new ErroDanfe(`O gerador de DANFE demorou mais de ${TIMEOUT_MS / 1000}s e foi interrompido.`, 504));
      if (codigo === 2) return reject(new ErroDanfe(msg || 'XML recusado pelo gerador de DANFE.', 422));
      if (codigo !== 0) return reject(new ErroDanfe(msg || `O gerador de DANFE terminou com código ${codigo}.`, 500));
      const pdf = Buffer.concat(saida);
      if (pdf.subarray(0, 4).toString('latin1') !== '%PDF') return reject(new ErroDanfe('O gerador de DANFE não devolveu um PDF.', 500));
      return resolve(pdf);
    });
    filho.stdin.end(xml);
  });
}

/** Gera o PDF do DANFE a partir do XML de uma NF-e (modelo 55). */
async function gerarDanfe(xml) {
  if (typeof xml !== 'string' || !xml.trim()) throw new ErroDanfe('Envie o XML da NF-e.', 400);
  return executar(xml);
}

/** true se o PHP e as dependências da sped-da estão instalados. */
function disponivel() {
  return new Promise((resolve) => {
    if (!fs.existsSync(path.join(path.dirname(SCRIPT), 'vendor', 'autoload.php'))) return resolve(false);
    const filho = spawn(PHP, ['-r', 'echo extension_loaded("dom") && extension_loaded("gd") && extension_loaded("mbstring") ? "ok" : "falta";'],
      { stdio: ['ignore', 'pipe', 'ignore'] });
    let s = '';
    filho.stdout.on('data', (c) => { s += c; });
    filho.on('error', () => resolve(false));
    filho.on('close', () => resolve(s.trim() === 'ok'));
  });
}

/** Roda um trecho de PHP e devolve a saída (ou null se o PHP não existir / falhar). */
function rodarPhp(codigo) {
  return new Promise((resolve) => {
    let filho;
    try {
      filho = spawn(PHP, ['-r', codigo], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch { return resolve(null); }
    let s = '';
    const relogio = setTimeout(() => filho.kill('SIGKILL'), 5000);
    filho.stdout.on('data', (c) => { s += c; });
    filho.on('error', () => { clearTimeout(relogio); resolve(null); });
    filho.on('close', (codigo2) => { clearTimeout(relogio); resolve(codigo2 === 0 && s.trim() ? s.trim() : null); });
  });
}

/** Versões instaladas agora: sped-da e sped-common (vendor/composer/installed.json) e o PHP. */
async function versao() {
  let pacotes = [];
  try {
    const j = JSON.parse(fs.readFileSync(path.join(path.dirname(SCRIPT), 'vendor', 'composer', 'installed.json'), 'utf8'));
    pacotes = Array.isArray(j) ? j : (j.packages || []);
  } catch { /* sped-da não instalada */ }
  const de = (nome) => {
    const p = pacotes.find((x) => x.name === nome);
    return p && p.version ? String(p.version).replace(/^v/, '') : null;
  };
  const [php, pronto] = await Promise.all([rodarPhp('echo PHP_VERSION;'), disponivel()]);
  return { spedDa: de('nfephp-org/sped-da'), spedCommon: de('nfephp-org/sped-common'), php, pronto };
}

module.exports = { gerarDanfe, disponivel, versao, ErroDanfe, AVISO };
