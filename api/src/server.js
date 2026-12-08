'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');

const config = require('./config');
const repo = require('./repositorio');
const auth = require('./auth');
const divulgacao = require('./divulgacao');
const oficiais = require('./oficiais');
const { normalizarNota, calcular, ErroValidacao } = require('./simulacao');
const { gerarXmlNfse } = require('./nfse-xml');
const { gerarXmlNfe } = require('./nfe-xml');
const danfe = require('./danfe');
const { versaoDanfse } = require('./danfse-versao');
const importacao = require('./importacao');
const massa = require('./massa');
const { comparar } = require('./comparacao');
const uso = require('./uso');
const ajuda = require('./ajuda');
const parceiros = require('./parceiros');
const logoMarca = require('./logo-marca');
const marca = require('./marca');
const configTributos = require('./config-tributos');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Replit/Caddy na frente: cookies "Secure" e endereço acessado (X-Forwarded-*)
app.use(marca.porEndereco); // Blend IT ou taxbraERP conforme o endereço acessado (ver src/marca.js)
app.use('/api/ajuda', express.json({ limit: ajuda.LIMITE_JSON })); // mensagens com imagens coladas
app.use(express.json({ limit: '8mb' })); // cabe o XML importado junto com a nota
const corpoXml = express.text({ type: ['application/xml', 'text/xml', 'text/plain', 'application/octet-stream'], limit: '6mb' });
const corpoPdf = express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: importacao.MAX_PDF });
const corpoZip = express.raw({ type: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'], limit: massa.MAX_ZIP });

// Cada pessoa se cadastra e confirma o email; só vê as próprias notas (ver src/auth.js).
app.use(divulgacao.rotas);
app.use(logoMarca.rotasPublicas); // /marca/logo: logo do site da versão de quem chamou // páginas públicas /inicio e /calculadora-rtc, robots.txt e sitemap.xml
app.use('/api/auth', auth.rotas);
app.use('/api', ajuda.rotasPublicas); // aberto: pedido de contato de especialista da página /inicio
app.use('/api', parceiros.rotasPublicas); // aberto: logos das empresas parceiras ativas (carrossel do /inicio)
app.use('/api', (req, res, next) => {
  if (req.path === '/saude') return next(); // aberta (não expõe dados)
  return auth.exigirLogin(req, res, next);
});
app.use('/api', configTributos.atualizar); // padrões de base IBS/CBS e ICMS/ISS da aba Configuração
app.use('/api/conta', auth.rotasConta);
app.use('/api/config/tributos', configTributos.rotas);
app.use('/api/admin/tributos', configTributos.rotasAdmin); // padrões tributários (só o administrador)
app.use('/api/admin/marcas', logoMarca.rotasAdmin); // logo do site de cada versão (só o administrador)
app.use('/api/admin/parceiros', parceiros.rotasAdmin); // cadastro de empresas parceiras (só o administrador)
app.use('/api/admin', auth.rotasAdmin);
app.use('/api/ajuda', ajuda.rotas); // central de ajuda: chamados com o suporte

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
app.post('/api/simular', uso.contar('simulacao'), rota(async (req, res) => {
  const nota = normalizarNota(req.body);
  const origem = lerOrigem(req.body);
  const calc = await calcular(nota);
  const resposta = respostaSemGravar(nota, calc);
  if (origem.documento || origem.danfe) {
    resposta.comparacao = comparar({ documento: origem.documento, espelho: resposta, danfe: origem.danfe });
  }
  res.json(resposta);
}));

/** Calcula e grava. Com "origem", guarda junto o XML e/ou os dados do DANFE importados. */
app.post('/api/notas', uso.contar('notaCriada'), rota(async (req, res) => {
  const nota = normalizarNota(req.body);
  const origem = lerOrigem(req.body);
  const id = crypto.randomUUID();
  const calc = await calcular(nota, id);
  let salva = await repo.salvar(req.usuario.id, id, nota, calc);
  if (origem.documento) await repo.salvarXmlOrigem(req.usuario.id, id, origem.xml, origem.documento);
  if (origem.danfe) await repo.salvarDanfe(req.usuario.id, id, { dados: origem.danfe });
  if (origem.documento || origem.danfe) {
    salva = await repo.buscar(req.usuario.id, id);
    salva.comparacao = comparar({ documento: salva.documentoOrigem, espelho: salva, danfe: salva.danfe });
  }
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
app.put('/api/notas/:id', uso.contar('recalculo'), rota(async (req, res) => {
  const atual = await carregar(req, res);
  if (!atual) return;
  const nota = normalizarNota(req.body);
  const calc = await calcular(nota, atual.id);
  res.json(await repo.salvar(req.usuario.id, atual.id, nota, calc, true));
}));

/** Recalcula com os mesmos dados (útil depois de uma atualização das calculadoras). */
app.post('/api/notas/:id/recalcular', uso.contar('recalculo'), rota(async (req, res) => {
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
app.get('/api/notas/:id/xml', uso.contar('documento'), rota(async (req, res) => {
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

/**
 * NF-e completa (modelo 55) de uma nota de material: dados da nota + grupos IBSCBS do gerador
 * oficial. É o XML usado para o DANFE (sem validade fiscal: ambiente de homologação).
 */
async function xmlNfeCompleto(nota) {
  let xmlOficial = null;
  if (nota.regime === 'regular') {
    const resposta = nota.respostaCalculo || {};
    const objetos = (resposta.objetos || []).filter((o) => o.tribCalc);
    if (objetos.length) {
      try {
        const r = await oficiais.gerarXmlNfe({ ...resposta, objetos });
        if (r.status < 400 && typeof r.corpo === 'string') xmlOficial = r.corpo;
      } catch { /* sem o gerador oficial, os grupos saem do resultado do cálculo */ }
    }
  }
  return gerarXmlNfe(nota, { nomeMunicipio: await nomeMunicipio(nota.uf, nota.municipio), xmlOficial });
}

app.get('/api/notas/:id/xml-nfe', uso.contar('documento'), rota(async (req, res) => {
  const nota = await carregar(req, res, { comCalculo: true, leitura: true });
  if (!nota) return;
  if (nota.tipo !== 'material') return res.status(422).json({ erro: 'A NF-e completa é só para nota de material. Para serviço, use /api/notas/{id}/xml (NFS-e).' });
  const { xml } = await xmlNfeCompleto(nota);
  res.type('application/xml').attachment(`nfe-${nota.numero}.xml`).send(xml);
}));

function enviarDanfe(req, res, pdf, nome) {
  res.type('application/pdf');
  res.set('X-Aviso-Danfe', encodeURIComponent(danfe.AVISO));
  if (req.query.download !== undefined) res.attachment(nome);
  else res.set('Content-Disposition', `inline; filename="${nome}"`);
  res.send(pdf);
}

/**
 * PDF do DANFE (nota de material), gerado com a biblioteca NFePHP sped-da (não há gerador oficial
 * da Receita para o DANFE de NF-e). ?origem=importado usa o XML de NF-e importado na nota.
 */
app.get('/api/notas/:id/danfe', uso.contar('documento'), rota(async (req, res) => {
  if (req.query.origem === 'importado') {
    if (!UUID.test(req.params.id)) return res.status(404).json({ erro: 'Nota não encontrada' });
    const r = await repo.lerXmlOrigem(req.usuario.id, req.params.id);
    if (!r?.xml_origem) return res.status(404).json({ erro: 'Esta nota não tem XML importado' });
    const pdf = await danfe.gerarDanfe(r.xml_origem);
    return enviarDanfe(req, res, pdf, `danfe-${r.numero}-xml-importado.pdf`);
  }
  const nota = await carregar(req, res, { comCalculo: true, leitura: true });
  if (!nota) return;
  if (nota.tipo !== 'material') {
    return res.status(422).json({ erro: 'DANFE é só para nota de material (NF-e). Para serviço, use o DANFSe oficial em /api/notas/{id}/danfse.' });
  }
  const { xml } = await xmlNfeCompleto(nota);
  enviarDanfe(req, res, await danfe.gerarDanfe(xml), `danfe-${nota.numero}.pdf`);
}));

/** DANFE de qualquer XML de NF-e (modelo 55) enviado no corpo, sem gravar nada. */
app.post('/api/danfe', corpoXml, uso.contar('documento'), rota(async (req, res) => {
  const xml = typeof req.body === 'string' ? req.body : req.body?.xml;
  enviarDanfe(req, res, await danfe.gerarDanfe(xml), 'danfe.pdf');
}));

/** PDF do DANFSe (somente nota de serviço), gerado pelo serviço oficial. */
app.get('/api/notas/:id/danfse', uso.contar('documento'), rota(async (req, res) => {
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

// ---------------------------------------------------------------- Documentos externos (XML e DANFE)

/** Lê um XML de NF-e/NFS-e e devolve os dados para preencher a nota + os valores de cada tag. Não grava nada. */
app.post('/api/importar/xml', corpoXml, uso.contar('importacao'), rota(async (req, res) => {
  const xml = typeof req.body === 'string' ? req.body : req.body?.xml;
  res.json(importacao.lerXml(xml));
}));

/** Lê o PDF de um DANFE/DANFSe (melhor esforço). Não grava nada. */
app.post('/api/importar/danfe', corpoPdf, uso.contar('importacao'), rota(async (req, res) => {
  if (!Buffer.isBuffer(req.body)) return res.status(415).json({ erro: 'Envie o PDF com Content-Type: application/pdf.' });
  res.json({ danfe: await importacao.lerDanfe(req.body) });
}));

/**
 * Criação em Massa: ZIP com vários XMLs (e os PDFs dos DANFEs). Cada XML vira uma nota salva na
 * conta de quem enviou, com o XML e o DANFE guardados e as divergências calculadas.
 * Resposta em NDJSON (uma linha JSON por evento) para a tela mostrar o andamento:
 *   { tipo: "inicio", xmls, pdfs, ignorados } · { tipo: "lendo", arquivo } ·
 *   { tipo: "arquivo", ...linha do resumo } · { tipo: "fim", resumo, pdfsSemXml }
 */
const loteEmAndamento = new Set();
app.post('/api/importar/massa', corpoZip, rota(async (req, res) => {
  if (!Buffer.isBuffer(req.body)) return res.status(415).json({ erro: 'Envie o ZIP com Content-Type: application/zip.' });
  const dono = req.usuario.id;
  if (loteEmAndamento.has(dono)) return res.status(409).json({ erro: 'Já existe uma criação em massa em andamento na sua conta. Aguarde terminar.' });
  const zip = massa.abrirZip(req.body); // erros do ZIP saem como JSON comum, antes do NDJSON
  loteEmAndamento.add(dono);
  let cancelado = false;
  const linhas = [];
  res.on('close', () => { if (!res.writableFinished) cancelado = true; });
  const enviar = (o) => { if (!cancelado) res.write(`${JSON.stringify(o)}\n`); };
  try {
    res.status(200).type('application/x-ndjson').set({ 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    enviar({ tipo: 'inicio', xmls: zip.xmls.length, pdfs: zip.pdfs.length, ignorados: zip.ignorados });
    const { grupos, pdfsSoltos } = await massa.parear(zip, (f) => enviar({ tipo: 'lendo', ...f }));
    const dep = { normalizarNota, calcular, comparar, repo, novoId: () => crypto.randomUUID() };
    for (const g of grupos) {
      if (cancelado) break;
      const linha = await massa.importarGrupo(dono, g, dep);
      linhas.push(linha);
      enviar({ tipo: 'arquivo', ...linha });
    }
    const pdfsSemXml = pdfsSoltos.map((p) => {
      const chave = String(p.danfe?.chave || '');
      const repetido = chave && grupos.find((g) => g.pdf && String(g.pdf.danfe?.chave || '') === chave);
      let motivo = 'nenhum XML do ZIP corresponde a este DANFE (pela chave ou pelo nome do arquivo)';
      if (p.erro) motivo = `não foi lido: ${p.erro}`;
      else if (repetido) motivo = `DANFE repetido: a mesma chave já foi ligada a ${repetido.xml.nome.split('/').pop()}`;
      return { arquivo: p.nome, motivo };
    });
    enviar({ tipo: 'fim', resumo: massa.resumir(linhas), pdfsSemXml });
  } catch (e) {
    console.error(e);
    enviar({ tipo: 'falha', erro: 'A criação em massa parou por um erro interno. As notas já criadas continuam salvas.' });
  } finally {
    loteEmAndamento.delete(dono);
    uso.registrar(dono, 'importacao');
    uso.registrar(dono, 'notaCriada', linhas.filter((l) => l.notaId).length);
    if (!cancelado) res.end();
  }
}));

/** Compara nota (XML), espelho (cálculo) e DANFE de uma nota salva. */
app.get('/api/notas/:id/divergencias', rota(async (req, res) => {
  const nota = await carregar(req, res, { leitura: true });
  if (nota) res.json(comparar({ documento: nota.documentoOrigem, espelho: nota, danfe: nota.danfe }));
}));

app.put('/api/notas/:id/xml-origem', corpoXml, uso.contar('importacao'), rota(async (req, res) => {
  const nota = await carregar(req, res);
  if (!nota) return;
  const xml = typeof req.body === 'string' ? req.body : req.body?.xml;
  const { documento, avisos } = importacao.lerXml(xml);
  await repo.salvarXmlOrigem(req.usuario.id, nota.id, xml, documento);
  res.json({ documento, avisos, comparacao: comparar({ documento, espelho: nota, danfe: nota.danfe }) });
}));

app.get('/api/notas/:id/xml-origem', rota(async (req, res) => {
  if (!UUID.test(req.params.id)) return res.status(404).json({ erro: 'Nota não encontrada' });
  const r = await repo.lerXmlOrigem(req.usuario.id, req.params.id);
  if (!r?.xml_origem) return res.status(404).json({ erro: 'Esta nota não tem XML importado' });
  res.type('application/xml').attachment(`nota-${r.numero}-xml-importado.xml`).send(r.xml_origem);
}));

app.delete('/api/notas/:id/xml-origem', rota(async (req, res) => {
  if (!UUID.test(req.params.id) || !(await repo.removerImportado(req.usuario.id, req.params.id, 'xml'))) {
    return res.status(404).json({ erro: 'Nota não encontrada' });
  }
  res.status(204).end();
}));

app.put('/api/notas/:id/danfe-externo', corpoPdf, uso.contar('importacao'), rota(async (req, res) => {
  const nota = await carregar(req, res);
  if (!nota) return;
  if (!Buffer.isBuffer(req.body)) return res.status(415).json({ erro: 'Envie o PDF com Content-Type: application/pdf.' });
  let dados = await importacao.lerDanfe(req.body);
  // Correções feitas à mão antes (por exemplo na tela Nova nota) continuam valendo.
  const anteriores = nota.danfe?.corrigidos || [];
  if (anteriores.length) {
    const ler = (o, c) => c.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
    dados = importacao.aplicarCorrecoes(dados, Object.fromEntries(anteriores.map((c) => [c, ler(nota.danfe, c) ?? null])));
  }
  let nome = String(req.get('X-Nome-Arquivo') || '');
  try { nome = decodeURIComponent(nome); } catch { /* como veio */ }
  nome = nome.replace(/[^\w.\- ]/g, '').slice(0, 120) || null;
  await repo.salvarDanfe(req.usuario.id, nota.id, { pdf: req.body, nomeArquivo: nome, dados });
  res.json({ danfe: dados, comparacao: comparar({ documento: nota.documentoOrigem, espelho: nota, danfe: dados }) });
}));

/** Correções manuais dos valores do DANFE: { "totais.cbs": 12.34, ... } (null apaga o campo). */
app.patch('/api/notas/:id/danfe-externo', rota(async (req, res) => {
  const nota = await carregar(req, res);
  if (!nota) return;
  const dados = importacao.aplicarCorrecoes(nota.danfe, req.body?.correcoes || req.body);
  await repo.atualizarDadosDanfe(req.usuario.id, nota.id, dados);
  res.json({ danfe: dados, comparacao: comparar({ documento: nota.documentoOrigem, espelho: nota, danfe: dados }) });
}));

app.get('/api/notas/:id/danfe-externo', rota(async (req, res) => {
  if (!UUID.test(req.params.id)) return res.status(404).json({ erro: 'Nota não encontrada' });
  const r = await repo.lerDanfePdf(req.usuario.id, req.params.id);
  if (!r?.danfe_pdf) return res.status(404).json({ erro: 'Esta nota não tem PDF de DANFE importado' });
  res.type('application/pdf');
  res.set('Content-Disposition', `${req.query.download !== undefined ? 'attachment' : 'inline'}; filename="${r.danfe_nome_arquivo || `danfe-importado-${r.numero}.pdf`}"`);
  res.send(r.danfe_pdf);
}));

app.delete('/api/notas/:id/danfe-externo', rota(async (req, res) => {
  if (!UUID.test(req.params.id) || !(await repo.removerImportado(req.usuario.id, req.params.id, 'danfe'))) {
    return res.status(404).json({ erro: 'Nota não encontrada' });
  }
  res.status(204).end();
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
  // referencia: decisão cadastrada na aba Configuração (ex.: TCU) que vale na data, se houver
  res.json({ data, cbs: ler(uniao), ibsUf: ler(uf), ibsMun: ler(mun), oficiais: ler(uniao) !== null,
    referencia: configTributos.referenciaDaData(data) });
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
  // DANFE (PHP/sped-da) é informativo: não derruba a saúde da aplicação
  res.status(ok ? 200 : 503).json({ ok, banco, regimeRegular, simplesNacional, danfse, danfe: await danfe.disponivel() });
}));

app.get('/api/versoes', rota(async (req, res) => {
  const ler = async (fn) => { try { const r = await fn(); return r.status < 400 ? r.corpo : null; } catch { return null; } };
  const online = async (fn) => { try { return (await fn()).status < 400; } catch { return false; } };
  const [rr, sn, danfseOnline, danfeVersao] = await Promise.all([
    ler(oficiais.versaoRegimeRegular), ler(oficiais.versaoSimplesNacional), online(oficiais.saudeDanfse), danfe.versao(),
  ]);
  let implantadas = null;
  try { implantadas = JSON.parse(fs.readFileSync(config.versoesArquivo, 'utf8')); } catch { /* sem agente */ }
  const danfseVersao = versaoDanfse(config.danfseDir, {
    online: danfseOnline, refImplantada: implantadas?.componentes?.danfse?.ref || null,
  });
  res.json({ regimeRegular: rr, simplesNacional: sn, danfse: danfseVersao, danfe: danfeVersao, implantadas });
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

// ---------------------------------------------------------------- Web

const publico = path.join(__dirname, '..', 'public');
// Sem sessão, a calculadora e as telas de nota vão direto (no servidor) para a abertura ou o login.
app.get(['/', '/index.html'], auth.paginaComLogin('/inicio'));
app.get(['/notas/:id/espelho', '/notas/:id/comparar'], auth.paginaComLogin('/entrar.html'));
app.use(marca.paginas); // páginas .html com a marca do endereço acessado (Blend IT ou taxbraERP)
app.use(express.static(publico, { index: 'index.html' }));
const enviarPagina = (arquivo) => (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(marca.pagina(arquivo));
app.get(['/notas/:id/espelho'], enviarPagina('espelho.html'));
app.get(['/notas/:id/comparar'], enviarPagina('comparar.html'));

// ---------------------------------------------------------------- Erros

app.use((req, res) => res.status(404).json({ erro: 'Recurso não encontrado' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof ErroValidacao) return res.status(400).json({ erro: err.message, erros: err.erros });
  if (err instanceof danfe.ErroDanfe) return res.status(err.status).json({ erro: err.message, aviso: danfe.AVISO });
  if (err instanceof oficiais.ErroOficial) return res.status(err.status === 503 ? 503 : 502).json({ erro: err.message, detalhe: err.corpo });
  if (err instanceof auth.ErroAcesso) return res.status(err.status).json({ erro: err.message, ...err.extra });
  if (err instanceof importacao.ErroImportacao) return res.status(err.status).json({ erro: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ erro: 'JSON inválido' });
  if (err.type === 'entity.too.large') return res.status(413).json({ erro: 'Arquivo grande demais.' });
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
    // Nota salva antes do ICMS/ISS: recalcula como antes (base = valor do item, sem ICMS/ISS).
    baseIbsCbs: n.baseIbsCbs || { excluirIcms: false, excluirIss: false, outrasExclusoes: 0 },
    observacoes: n.observacoes,
    itens: n.itens.map((i) => ({
      descricao: i.descricao, ncm: i.ncm, nbs: i.nbs, cst: i.cst, cClassTrib: i.cClassTrib,
      quantidade: i.quantidade, unidade: i.unidade, valorUnitario: i.valorUnitario, desconto: i.desconto,
      outros: i.outros, valorImpostoSeletivo: i.valorImpostoSeletivo,
      ...(n.baseIbsCbs ? { aliquotaIcms: i.aliquotaIcms, aliquotaIss: i.aliquotaIss, baseIbsCbs: i.baseIbsCbsInformada ?? undefined }
        : { aliquotaIcms: 0, aliquotaIss: 0 }),
    })),
  };
}

/** XML e/ou DANFE importados que vieram junto com a nota em "origem": { xml, danfe }. */
function lerOrigem(corpo) {
  const o = corpo?.origem || {};
  const r = { xml: null, documento: null, danfe: null };
  if (typeof o.xml === 'string' && o.xml.trim()) {
    r.xml = o.xml;
    r.documento = importacao.lerXml(o.xml).documento;
  }
  if (o.danfe && typeof o.danfe === 'object') r.danfe = importacao.limparDanfe(o.danfe);
  return r;
}

function respostaSemGravar(nota, calc) {
  return {
    tipo: nota.tipo,
    regime: nota.regime,
    emitente: nota.emitente,
    destinatario: nota.destinatario,
    aliquotas: nota.aliquotas,
    baseIbsCbs: nota.baseIbsCbs,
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
      ...camposIcmsIss(i),
      tributos: { cbs: i.v_cbs, ibsUf: i.v_ibs_uf, ibsMun: i.v_ibs_mun, ibs: i.v_ibs, impostoSeletivo: i.v_is, total: i.total_tributos,
        icms: i.v_icms, iss: i.v_iss, totalComIcmsIss: i.total_com_icms_iss },
      grupoOficial: i.tributos, erros: i.erros,
    })),
  };
}

/** ICMS/ISS e base do IBS/CBS de um item calculado (mesmo formato de repo.buscar). */
function camposIcmsIss(i) {
  return {
    valorItem: i.valorItem, aliquotaIcms: i.aliquotaIcms, aliquotaIss: i.aliquotaIss, aliquotaEfetiva: i.aliquotaEfetiva,
    fatorTransicao: i.fatorTransicao, baseIbsCbsInformada: i.baseIbsCbsInformada,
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
    .then(() => configTributos.carregar().catch((e) => console.warn('Padrões tributários: usando os de fábrica.', e.message)))
    .then(() => app.listen(config.porta, '0.0.0.0', () => {
      console.log(`Simulador NF ouvindo na porta ${config.porta}`);
      logoMarca.iniciarTemas(); // tema claro/escuro de cada versão (aba Configuração)
      require('./limpeza').iniciarAgendador(); // apaga os dados de quem pediu, todo dia às 23h59 (Brasília)
    }))
    .catch((e) => { console.error('Falha ao preparar o banco:', e); process.exit(1); });
}

module.exports = app;
