'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');

const config = require('./config');
const repo = require('./repositorio');
const auth = require('./auth');
const oficiais = require('./oficiais');
const { normalizarNota, calcular, ErroValidacao } = require('./simulacao');
const { gerarXmlNfse } = require('./nfse-xml');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

// Cada pessoa se cadastra e confirma o email; só vê as próprias notas (ver src/auth.js).
app.set('trust proxy', 1); // Replit/Caddy na frente: cookies "Secure" quando o acesso é por HTTPS
app.use('/api/auth', auth.rotas);
app.use('/api', (req, res, next) => {
  if (req.path === '/saude' || req.path === '/openapi.json') return next(); // abertas (não expõem dados)
  return auth.exigirLogin(req, res, next);
});
app.use('/api/chaves', auth.rotasChaves);
app.use('/api/admin', auth.rotasAdmin);

/**
 * Quem pode ler: o dono; o administrador lê as notas de todos.
 * Na lista, o administrador vê só as dele, a não ser que peça ?todos=1 (ou ?usuario=<id>).
 */
function escopoLeitura(req, lista = false) {
  if (!req.usuario.admin) return req.usuario.id;
  if (!lista) return null;
  if (req.query.usuario && UUID.test(req.query.usuario)) return req.query.usuario;
  return req.query.todos === '1' || req.query.todos === 'true' ? null : req.usuario.id;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rota = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------------------------------------------------------------- Notas

/** Calcula sem gravar. */
app.post('/api/simular', rota(async (req, res) => {
  const nota = normalizarNota(req.body);
  const calc = await calcular(nota);
  res.json(respostaSemGravar(nota, calc));
}));

/** Calcula e grava. */
app.post('/api/notas', rota(async (req, res) => {
  const nota = normalizarNota(req.body);
  const id = crypto.randomUUID();
  const calc = await calcular(nota, id);
  const salva = await repo.salvar(req.usuario.id, id, nota, calc);
  res.status(201).location(`/api/notas/${id}`).json(salva);
}));

app.get('/api/notas', rota(async (req, res) => {
  res.json(await repo.listar(escopoLeitura(req, true), { limite: req.query.limite, pagina: req.query.pagina, tipo: req.query.tipo }));
}));

app.get('/api/notas/:id', rota(async (req, res) => {
  const nota = await carregar(req, res, { comCalculo: req.query.detalhe === 'completo', leitura: true });
  if (nota) res.json(nota);
}));

/** Substitui os dados da nota e recalcula. */
app.put('/api/notas/:id', rota(async (req, res) => {
  const atual = await carregar(req, res);
  if (!atual) return;
  const nota = normalizarNota(req.body);
  const calc = await calcular(nota, atual.id);
  res.json(await repo.salvar(req.usuario.id, atual.id, nota, calc, true));
}));

/** Recalcula com os mesmos dados (útil depois de uma atualização das calculadoras). */
app.post('/api/notas/:id/recalcular', rota(async (req, res) => {
  const atual = await carregar(req, res);
  if (!atual) return;
  const nota = normalizarNota(notaParaEntrada(atual));
  const calc = await calcular(nota, atual.id);
  res.json(await repo.salvar(req.usuario.id, atual.id, nota, calc, true));
}));

app.delete('/api/notas/:id', rota(async (req, res) => {
  if (!UUID.test(req.params.id)) return res.status(404).json({ erro: 'Nota não encontrada' });
  const ok = await repo.remover(req.usuario.id, req.params.id);
  if (!ok) return res.status(404).json({ erro: 'Nota não encontrada' });
  res.status(204).end();
}));

/** XML: NF-e (grupos IBSCBS gerados pela calculadora oficial) ou NFS-e completa para o DANFSe. */
app.get('/api/notas/:id/xml', rota(async (req, res) => {
  const nota = await carregar(req, res, { comCalculo: true, leitura: true });
  if (!nota) return;
  if (nota.tipo === 'servico') {
    const xml = gerarXmlNfse(nota, await nomeMunicipio(nota.uf, nota.municipio));
    return res.type('application/xml').attachment(`nfse-${nota.numero}.xml`).send(xml);
  }
  if (nota.regime !== 'regular') {
    return res.status(422).json({ erro: 'A calculadora do Simples Nacional não gera XML; o XML de NF-e só existe para o regime regular.' });
  }
  // O gerador oficial não aceita itens sem cálculo; vão só os itens calculados.
  const resposta = nota.respostaCalculo || {};
  const objetos = (resposta.objetos || []).filter((o) => o.tribCalc);
  if (!objetos.length) return res.status(422).json({ erro: 'Nenhum item calculado para gerar o XML.' });
  const r = await oficiais.gerarXmlNfe({ ...resposta, objetos });
  if (r.status >= 400) return res.status(502).json({ erro: 'A calculadora não gerou o XML', detalhe: r.corpo });
  res.type('application/xml').attachment(`nfe-${nota.numero}-grupos-ibscbs.xml`).send(r.corpo);
}));

/** PDF do DANFSe (somente nota de serviço), gerado pelo serviço oficial. */
app.get('/api/notas/:id/danfse', rota(async (req, res) => {
  const nota = await carregar(req, res, { leitura: true });
  if (!nota) return;
  if (nota.tipo !== 'servico') {
    return res.status(422).json({ erro: 'DANFSe é só para nota de serviço. Para material, use o espelho em /notas/:id/espelho na interface web.' });
  }
  const xml = gerarXmlNfse(nota, await nomeMunicipio(nota.uf, nota.municipio));
  try {
    const r = await oficiais.gerarDanfse(xml);
    res.type('application/pdf');
    if (req.query.download !== undefined) res.attachment(`danfse-${nota.numero}.pdf`);
    res.send(r.corpo);
  } catch (e) {
    res.status(502).json({ erro: 'O gerador de DANFSe recusou o XML', detalhe: e.corpo || e.message });
  }
}));

// ---------------------------------------------------------------- Catálogos (repasse às tabelas oficiais)

const repassar = (fn) => rota(async (req, res) => {
  const r = await fn(req);
  res.status(r.status).json(r.corpo);
});
const qs = (req, nomes) => {
  const p = new URLSearchParams();
  for (const n of nomes) if (req.query[n] !== undefined) p.set(n, req.query[n]);
  const s = p.toString();
  return s ? `?${s}` : '';
};

app.get('/api/catalogos/ufs', repassar(() => oficiais.dadosAbertos('/ufs')));
app.get('/api/catalogos/municipios', repassar((req) => oficiais.dadosAbertos(`/ufs/municipios${qs(req, ['siglaUf'])}`)));
app.get('/api/catalogos/cst', repassar((req) =>
  oficiais.dadosAbertos(`/situacoes-tributarias/cbs-ibs${qs(req, ['siglaDfe', 'data'])}`)));
app.get('/api/catalogos/classificacoes/:cClassTrib', repassar((req) =>
  oficiais.dadosAbertos(`/classificacoes-tributarias/cbs-ibs/class-trib/${encodeURIComponent(req.params.cClassTrib)}${qs(req, ['data'])}`)));
app.get('/api/catalogos/ncm/:ncm', repassar((req) =>
  oficiais.dadosAbertos(`/ncm?ncm=${encodeURIComponent(req.params.ncm)}&data=${encodeURIComponent(req.query.data || hoje())}`)));
app.get('/api/catalogos/nbs/:nbs', repassar((req) =>
  oficiais.dadosAbertos(`/nbs?nbs=${encodeURIComponent(req.params.nbs)}&data=${encodeURIComponent(req.query.data || hoje())}`)));
app.get('/api/catalogos/aliquotas', rota(async (req, res) => {
  const data = req.query.data || hoje();
  const [uniao, uf, mun] = await Promise.all([
    oficiais.dadosAbertos(`/aliquota-uniao?data=${encodeURIComponent(data)}`),
    req.query.codigoUf ? oficiais.dadosAbertos(`/aliquota-uf?codigoUf=${encodeURIComponent(req.query.codigoUf)}&data=${encodeURIComponent(data)}`) : null,
    req.query.codigoMunicipio ? oficiais.dadosAbertos(`/aliquota-municipio?codigoMunicipio=${encodeURIComponent(req.query.codigoMunicipio)}&data=${encodeURIComponent(data)}`) : null,
  ]);
  const ler = (r) => (r && r.status === 200 ? r.corpo.aliquotaReferencia ?? null : null);
  res.json({ data, cbs: ler(uniao), ibsUf: ler(uf), ibsMun: ler(mun), oficiais: ler(uniao) !== null });
}));
app.get('/api/catalogos/atividades-simples', repassar((req) =>
  oficiais.atividadesSimples(`?data=${encodeURIComponent(req.query.data || hoje())}`)));

// ---------------------------------------------------------------- Operação

app.get('/api/saude', rota(async (req, res) => {
  const verificar = async (fn) => { try { const r = await fn(); return r.status < 400; } catch { return false; } };
  const [banco, regimeRegular, simplesNacional, danfse] = await Promise.all([
    repo.saude().catch(() => false),
    verificar(oficiais.versaoRegimeRegular),
    verificar(oficiais.versaoSimplesNacional),
    verificar(oficiais.saudeDanfse),
  ]);
  const ok = banco && regimeRegular && simplesNacional && danfse;
  res.status(ok ? 200 : 503).json({ ok, banco, regimeRegular, simplesNacional, danfse });
}));

app.get('/api/versoes', rota(async (req, res) => {
  const ler = async (fn) => { try { const r = await fn(); return r.status < 400 ? r.corpo : null; } catch { return null; } };
  const [rr, sn] = await Promise.all([ler(oficiais.versaoRegimeRegular), ler(oficiais.versaoSimplesNacional)]);
  let implantadas = null;
  try { implantadas = JSON.parse(fs.readFileSync(config.versoesArquivo, 'utf8')); } catch { /* sem agente */ }
  res.json({ regimeRegular: rr, simplesNacional: sn, implantadas });
}));

/** Histórico do agente de atualização automática. */
app.get('/api/atualizacoes', rota(async (req, res) => {
  let linhas = [];
  try {
    linhas = fs.readFileSync(config.logAtualizacoes, 'utf8').trim().split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return { mensagem: l }; } });
  } catch { /* ainda sem log */ }
  res.json(linhas.slice(-Number(req.query.limite || 100)).reverse());
}));

app.get('/api/openapi.json', (req, res) => res.sendFile(path.join(__dirname, 'openapi.json')));

// ---------------------------------------------------------------- Web

const publico = path.join(__dirname, '..', 'public');
app.use(express.static(publico, { index: 'index.html' }));
app.get(['/notas/:id/espelho'], (req, res) => res.sendFile(path.join(publico, 'espelho.html')));

// ---------------------------------------------------------------- Erros

app.use((req, res) => res.status(404).json({ erro: 'Recurso não encontrado' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof ErroValidacao) return res.status(400).json({ erro: err.message, erros: err.erros });
  if (err instanceof oficiais.ErroOficial) return res.status(err.status === 503 ? 503 : 502).json({ erro: err.message, detalhe: err.corpo });
  if (err instanceof auth.ErroAcesso) return res.status(err.status).json({ erro: err.message, ...err.extra });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ erro: 'JSON inválido' });
  console.error(err);
  res.status(500).json({ erro: 'Erro interno' });
});

// ---------------------------------------------------------------- Auxiliares

function hoje() {
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Carrega a nota da URL. Leitura: dono ou administrador; alteração: só o dono. */
async function carregar(req, res, { leitura = false, ...opcoes } = {}) {
  const dono = leitura ? escopoLeitura(req) : req.usuario.id;
  const nota = UUID.test(req.params.id) ? await repo.buscar(dono, req.params.id, opcoes) : null;
  if (!nota) res.status(404).json({ erro: 'Nota não encontrada' });
  return nota;
}

function notaParaEntrada(n) {
  return {
    tipo: n.tipo,
    regime: n.regime,
    dataFatoGerador: n.dataFatoGerador instanceof Date ? n.dataFatoGerador.toISOString() : n.dataFatoGerador,
    uf: n.uf,
    municipio: n.municipio,
    emitente: n.emitente,
    destinatario: n.destinatario,
    aliquotas: n.aliquotas,
    simples: n.simples,
    observacoes: n.observacoes,
    itens: n.itens.map((i) => ({
      descricao: i.descricao, ncm: i.ncm, nbs: i.nbs, cst: i.cst, cClassTrib: i.cClassTrib,
      quantidade: i.quantidade, unidade: i.unidade, valorUnitario: i.valorUnitario, desconto: i.desconto,
      outros: i.outros, valorImpostoSeletivo: i.valorImpostoSeletivo,
    })),
  };
}

function respostaSemGravar(nota, calc) {
  return {
    tipo: nota.tipo,
    regime: nota.regime,
    situacao: calc.situacao,
    dataFatoGerador: nota.dataFatoGerador,
    uf: nota.uf,
    municipio: nota.municipio,
    avisos: calc.avisos,
    totais: calc.totais,
    versoes: calc.versoes,
    itens: calc.itens.map((i) => ({
      numero: i.numero, descricao: i.descricao, ncm: i.ncm, nbs: i.nbs, cst: i.cst, cClassTrib: i.cClassTrib,
      quantidade: i.quantidade, unidade: i.unidade, valorUnitario: i.valorUnitario, desconto: i.desconto,
      outros: i.outros, baseCalculo: i.baseCalculo, estado: i.estado,
      tributos: { cbs: i.v_cbs, ibsUf: i.v_ibs_uf, ibsMun: i.v_ibs_mun, ibs: i.v_ibs, impostoSeletivo: i.v_is, total: i.total_tributos },
      grupoOficial: i.tributos, erros: i.erros,
    })),
  };
}

const cacheMunicipios = new Map();
async function nomeMunicipio(uf, codigo) {
  try {
    if (!cacheMunicipios.has(uf)) {
      const r = await oficiais.dadosAbertos(`/ufs/municipios?siglaUf=${uf}`);
      if (r.status === 200 && Array.isArray(r.corpo)) cacheMunicipios.set(uf, new Map(r.corpo.map((m) => [Number(m.codigo), m.nome])));
    }
    return cacheMunicipios.get(uf)?.get(Number(codigo)) || '';
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------- Início

if (require.main === module) {
  // No Replit o banco pode ser preparado à parte (npm run db:migrar) com MIGRAR_AO_INICIAR=false.
  const preparar = process.env.MIGRAR_AO_INICIAR === 'false' ? Promise.resolve() : repo.migrar();
  preparar
    .then(() => app.listen(config.porta, '0.0.0.0', () => console.log(`Simulador NF ouvindo na porta ${config.porta}`)))
    .catch((e) => { console.error('Falha ao preparar o banco:', e); process.exit(1); });
}

module.exports = app;
