'use strict';

// Duas versões de exibição do mesmo app, num deploy e num banco só, escolhidas pelo ENDEREÇO acessado:
//  - Blend IT: a versão de sempre (ex.: calculadorartc.blendit.com);
//  - taxbraERP: logo taxbraERP no topo e no login, sem menção à Blend IT, especialistas em SAP e Oracle,
//    rodapé sem a parceria SAP, carrossel das empresas parceiras e termo de uso próprio (ex.: taxbraerp.com.br).
// Endereço com "taxbra" no nome (ou listado no Secret DOMINIOS_TAXBRAERP) abre a taxbraERP; um listado em
// DOMINIOS_BLEND abre a Blend; qualquer outro usa o Secret URL_OWNER como padrão (sem ele, Blend IT).
// Os dados (contas, notas, chamados, parceiros) são os mesmos nas duas: só muda o que aparece na tela e nos emails.
//
// Atalho por caminho: /blendit (ou /blendit/qualquer/coisa) em qualquer domínio fixa a versão Blend IT naquele
// navegador, como se a pessoa tivesse entrado por calculadorartc.blendit.com; /taxbraerp faz o mesmo com a taxbraERP.
// A escolha fica num cookie ("marca", 1 ano) e vale até a pessoa usar o outro atalho.
//
// Nas páginas (api/public/*.html), um trecho entre <!--se:taxbraerp--> e <!--/se--> só sai na versão
// taxbraERP; um entre <!--se:blend--> e <!--/se-->, só na versão Blend. {{MARCA}} vira "blend" ou "taxbraerp".

const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');

const env = process.env;
// A marca da requisição em andamento (definida pelo endereço acessado, ver porEndereco abaixo).
const contexto = new AsyncLocalStorage();

const MARCAS = {
  blend: {
    id: 'blend',
    nome: 'Blend IT',
    site: 'https://blendit.com',
    especialista: 'especialista Blend IT em SAP',
    especialistaCurto: 'especialista Blend IT',
    erps: 'SAP',
  },
  taxbraerp: {
    id: 'taxbraerp',
    nome: 'taxbraERP',
    site: 'https://taxbraerp.com.br',
    especialista: 'especialista em SAP e Oracle',
    especialistaCurto: 'especialista em SAP e Oracle',
    erps: 'SAP e Oracle',
  },
};

/** "taxbraERP" (sem diferenciar maiúsculas, espaços ou pontuação) → taxbraerp; qualquer outro valor → blend. */
function lerMarca(valor) {
  const v = String(valor ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return v.startsWith('taxbra') ? 'taxbraerp' : 'blend';
}

/**
 * A marca em uso: com um valor, a desse valor ("taxbraERP", "Blend"...); sem valor, a do endereço da requisição
 * em andamento ou, fora de uma requisição (tarefas agendadas), a do Secret URL_OWNER.
 */
function idMarca(...valor) {
  if (valor.length) return lerMarca(valor[0]);
  return contexto.getStore()?.id || lerMarca(env.URL_OWNER);
}

const marca = (...valor) => MARCAS[idMarca(...valor)];

const lista = (texto) => String(texto || '').split(/[\s,;]+/).map((d) => d.trim().toLowerCase()).filter(Boolean);
const nomeDoHost = (host) => String(host || '').toLowerCase().replace(/^https?:\/\//, '').replace(/[:/].*$/, '');
const casa = (host, dominio) => host === dominio || host.endsWith(`.${dominio}`);

/** A marca de um endereço: "taxbraerp.com.br", "www.taxbraerp.com.br" → taxbraerp; "calculadorartc.blendit.com" → blend. */
function marcaDoHost(host) {
  const h = nomeDoHost(host);
  if (h) {
    if (lista(env.DOMINIOS_TAXBRAERP).some((d) => casa(h, nomeDoHost(d)))) return 'taxbraerp';
    if (lista(env.DOMINIOS_BLEND).some((d) => casa(h, nomeDoHost(d)))) return 'blend';
    if (h.includes('taxbra')) return 'taxbraerp';
    if (h.includes('blendit') || h.includes('blend-it')) return 'blend';
  }
  return lerMarca(env.URL_OWNER);
}

const COOKIE = 'marca';
const PREFIXO = { blend: 'blendit', taxbraerp: 'taxbraerp' }; // caminho do atalho de cada marca
const DO_PREFIXO = { blendit: 'blend', taxbraerp: 'taxbraerp' };

function marcaDoCookie(req) {
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const [k, v] = parte.trim().split('=');
    if (k === COOKIE && MARCAS[v]) return v;
  }
  return null;
}

/**
 * Middleware: toda a requisição (páginas, API e emails que ela dispara) usa a marca do endereço acessado,
 * ou a fixada pelo atalho /blendit ou /taxbraerp (cookie). O atalho grava o cookie e segue para o resto do caminho.
 */
function porEndereco(req, res, next) {
  const atalho = /^\/(blendit|taxbraerp)(\/.*)?$/i.exec(req.path);
  if (atalho && (req.method === 'GET' || req.method === 'HEAD')) {
    const id = DO_PREFIXO[atalho[1].toLowerCase()];
    res.cookie(COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/', maxAge: 365 * 86400e3 });
    const resto = `/${(atalho[2] || '/').replace(/^\/+/, '')}`; // nunca "//outro-site"
    const consulta = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    res.set('Cache-Control', 'no-store');
    return res.redirect(302, resto + consulta);
  }
  res.vary('Host');
  res.vary('Cookie');
  const id = marcaDoCookie(req) || marcaDoHost(req.hostname || req.get('host'));
  return contexto.run({ id }, next);
}

/** Roda fn com uma marca fixa (ex.: aviso por email para quem se cadastrou pela outra versão). */
const comMarca = (id, fn) => contexto.run({ id: MARCAS[id] ? id : lerMarca(id) }, fn);

/**
 * Endereço público para links (emails, canonical, sitemap). Se um dos Secrets URL_PUBLICA ou APP_URL (um ou
 * vários endereços separados por vírgula) for da marca em uso, vale ele; senão, o endereço que a pessoa acessou.
 */
function enderecoPublico(req) {
  const id = idMarca();
  const fixos = [...lista(env.URL_PUBLICA), ...lista(env.APP_URL)].map((u) => u.replace(/\/+$/, ''))
    .filter((u) => /^https?:\/\/[^/\s]+$/i.test(u));
  const daMarca = fixos.find((u) => marcaDoHost(u) === id);
  if (daMarca) return daMarca;
  const host = String(req?.get?.('host') || '').replace(/[^a-z0-9.:-]/gi, '');
  // No domínio da outra marca (atalho /blendit ou /taxbraerp), o link passa pelo atalho: abre na marca certa
  // mesmo num navegador sem o cookie (ex.: o link do email aberto no celular).
  if (host) return `${req.protocol}://${host}${marcaDoHost(host) === id ? '' : `/${PREFIXO[id]}`}`;
  const replit = lista(env.REPLIT_DOMAINS)[0];
  return replit ? `https://${replit}` : (fixos[0] || 'http://localhost');
}

// Tema de cada versão escolhido na aba Configuração: 'claro', 'escuro' ou automático (segue o aparelho).
// Fica em memória para montar a página sem consultar o banco; logo-marca.js carrega e atualiza.
const TEMAS = {};
const TEMA_HTML = { claro: 'light', escuro: 'dark' };
function definirTema(id, tema) { TEMAS[id] = TEMA_HTML[tema] ? tema : 'auto'; }
const temaDe = (id = idMarca()) => TEMAS[id] || 'auto';

// Tamanho do logo na página inicial, em % do padrão (100 = tamanho atual). Também vem da aba Configuração.
const TAMANHO_MIN = 50;
const TAMANHO_MAX = 200;
const TAMANHOS = {};
function definirTamanhoLogo(id, valor) {
  const n = Math.round(Number(valor));
  TAMANHOS[id] = Number.isFinite(n) && n >= TAMANHO_MIN && n <= TAMANHO_MAX ? n : 100;
}
const tamanhoLogoDe = (id = idMarca()) => TAMANHOS[id] || 100;

// Há logo próprio para a versão escura? Sem ele, o mesmo logo vale para claro e escuro.
const LOGO_ESCURO = {};
function definirLogoEscuro(id, tem) { LOGO_ESCURO[id] = Boolean(tem); }
const temLogoEscuro = (id = idMarca()) => Boolean(LOGO_ESCURO[id]);

// Troca o logo do site pelo da versão escura: fixo no tema escuro; no automático, só quando o aparelho está escuro.
function logoPorTema(html, tema) {
  if (tema === 'light') return html;
  if (tema === 'dark') return html.replace(/(<img\b[^>]*\bsrc=")\/marca\/logo"/g, '$1/marca/logo/escuro"');
  return html.replace(/<img\b[^>]*\bsrc="\/marca\/logo"[^>]*>/g,
    (img) => `<picture class="logo-tema"><source media="(prefers-color-scheme: dark)" srcset="/marca/logo/escuro">${img}</picture>`);
}

/** Mantém os trechos da marca pedida e tira os da outra, e aplica o tema e o tamanho do logo da versão. */
function aplicarMarca(html, id = idMarca()) {
  const tema = TEMA_HTML[temaDe(id)];
  const tamanho = tamanhoLogoDe(id);
  const escuro = temLogoEscuro(id) && tema !== 'light';
  const extra = (tema ? ` data-theme="${tema}"` : '') + (escuro ? ' data-logo-escuro' : '')
    + (tamanho !== 100 ? ` style="--logo-escala:${tamanho / 100}"` : '');
  const saida = String(html)
    .replace(/<!--se:([a-z0-9,]+)-->([\s\S]*?)<!--\/se-->/g, (_, quem, trecho) => (quem.split(',').includes(id) ? trecho : ''))
    .replace(/\{\{MARCA\}\}/g, id)
    .replace(/<html(?![^>]*data-theme)([^>]*)>/i, (tag, resto) => (extra ? `<html${resto}${extra}>` : tag));
  return escuro ? logoPorTema(saida, tema) : saida;
}

// Relê o HTML quando o arquivo muda (ex.: depois do npm run atualizar), sem precisar reiniciar.
const PUBLICO = path.join(__dirname, '..', 'public');
const cache = new Map();
function modelo(arquivo) {
  const caminho = path.join(PUBLICO, arquivo);
  const { mtimeMs } = fs.statSync(caminho);
  const atual = cache.get(caminho);
  if (atual && atual.mtimeMs === mtimeMs) return atual.texto;
  const texto = fs.readFileSync(caminho, 'utf8');
  cache.set(caminho, { mtimeMs, texto });
  return texto;
}

// Páginas que têm um arquivo inteiro próprio numa das versões (ex.: o Termo de Uso da taxbraERP, que cita a
// taxbraERP e os parceiros e tem versão própria no aceite). O arquivo próprio só é entregue na sua versão.
const ARQUIVO_DA_MARCA = {
  taxbraerp: { 'termo-de-uso.html': 'termo-de-uso-taxbraerp.html' },
};
const exclusivo = (arquivo) => /-(taxbraerp)\.html$/i.exec(arquivo)?.[1].toLowerCase() || null;

/** O HTML de uma página de api/public já com a marca aplicada. */
const pagina = (arquivo, id = idMarca()) => aplicarMarca(modelo(ARQUIVO_DA_MARCA[id]?.[arquivo] || arquivo), id);

/** Entrega as páginas .html (e "/") com a marca aplicada; o resto segue para o express.static. */
function paginas(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const p = req.path === '/' ? '/index.html' : req.path;
  if (!/^\/[a-z0-9-]+\.html$/i.test(p)) return next();
  const arquivo = p.slice(1);
  const dono = exclusivo(arquivo); // arquivo de uma versão só: na outra, não existe
  if (dono && dono !== idMarca()) return res.status(404).json({ erro: 'Recurso não encontrado' });
  if (!fs.existsSync(path.join(PUBLICO, arquivo))) return next();
  return res.set('Cache-Control', 'no-cache').type('html').send(pagina(arquivo));
}

module.exports = { definirLogoEscuro, temLogoEscuro, definirTema, temaDe, definirTamanhoLogo, tamanhoLogoDe, TAMANHO_MIN, TAMANHO_MAX, ARQUIVO_DA_MARCA, MARCAS, idMarca, lerMarca, marcaDoHost, porEndereco, comMarca, enderecoPublico, marca, aplicarMarca, modelo, pagina, paginas };
