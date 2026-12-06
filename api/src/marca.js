'use strict';

// Duas versões de exibição do mesmo app, escolhidas pelo Secret URL_OWNER:
//  - ausente, vazio ou "Blend": a versão Blend IT, exatamente como sempre foi;
//  - "taxbraERP": logo taxbraERP no topo e no login, sem menção à Blend IT, especialistas em SAP e Oracle,
//    rodapé sem a parceria SAP e carrossel das empresas parceiras na página inicial.
// Os dados (contas, notas, chamados, parceiros) são os mesmos nas duas: só muda o que aparece na tela.
//
// Nas páginas (api/public/*.html), um trecho entre <!--se:taxbraerp--> e <!--/se--> só sai na versão
// taxbraERP; um entre <!--se:blend--> e <!--/se-->, só na versão Blend. {{MARCA}} vira "blend" ou "taxbraerp".

const fs = require('node:fs');
const path = require('node:path');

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
function idMarca(valor = process.env.URL_OWNER) {
  const v = String(valor ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return v.startsWith('taxbra') ? 'taxbraerp' : 'blend';
}

/** A marca em uso agora (lida a cada chamada: trocar o Secret e reiniciar basta). */
const marca = (valor) => MARCAS[idMarca(valor)];

/** Mantém os trechos da marca pedida e tira os da outra. */
function aplicarMarca(html, id = idMarca()) {
  return String(html)
    .replace(/<!--se:([a-z0-9,]+)-->([\s\S]*?)<!--\/se-->/g, (_, quem, trecho) => (quem.split(',').includes(id) ? trecho : ''))
    .replace(/\{\{MARCA\}\}/g, id);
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

module.exports = { ARQUIVO_DA_MARCA, MARCAS, idMarca, marca, aplicarMarca, modelo, pagina, paginas };
