'use strict';
// Cópia de segurança do banco (todas as tabelas do app) num arquivo .jsonl.gz, e restauração.
//
//   npm run backup                     cria uma cópia em .backups/ (guarda as 10 mais novas)
//   npm run backup -- listar           mostra as cópias existentes
//   npm run restaurar -- <arquivo>     devolve ao banco o que estiver na cópia
//
// A cópia é feita pelo próprio Node (não depende do pg_dump nem da versão do PostgreSQL do Replit),
// numa única transação de leitura, então é um retrato consistente do banco naquele instante.
// A restauração SÓ ACRESCENTA: linhas que ainda existem no banco ficam como estão (ON CONFLICT DO
// NOTHING) e o que sumiu volta. Ela nunca apaga nem sobrescreve nada.
//
// Variáveis: DATABASE_URL, BACKUP_DIR (padrão: .backups na raiz do projeto), BACKUP_MANTER (padrão: 10).

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const readline = require('node:readline');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const { Client } = require('pg');

const FORMATO = 'calculadora-rtc-backup';
const PASTA_PADRAO = path.join(__dirname, '..', '..', '.backups');
const LOTE = 200;

const q = (nome) => `"${nome.replace(/"/g, '""')}"`;

function pastaBackups() { return process.env.BACKUP_DIR || PASTA_PADRAO; }
function quantosManter() {
  const n = Number(process.env.BACKUP_MANTER || 10);
  return Number.isInteger(n) && n >= 1 ? n : 10;
}

async function conectar(databaseUrl) {
  const cliente = new Client({ connectionString: databaseUrl || process.env.DATABASE_URL || require('./config').databaseUrl });
  await cliente.connect();
  return cliente;
}

async function tabelasDoApp(cliente) {
  const r = await cliente.query(`SELECT table_name FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name`);
  return r.rows.map((l) => l.table_name);
}

// Ordem em que as tabelas podem receber linhas sem quebrar as chaves estrangeiras (pais antes dos filhos).
async function ordemDasTabelas(cliente, tabelas) {
  const r = await cliente.query(`SELECT c.conrelid::regclass::text AS filho, c.confrelid::regclass::text AS pai
    FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.contype = 'f' AND n.nspname = current_schema()`);
  const limpa = (t) => t.replace(/^"|"$/g, '').replace(/^.*\./, '');
  const pais = new Map(tabelas.map((t) => [t, new Set()]));
  for (const { filho, pai } of r.rows) {
    const f = limpa(filho); const p = limpa(pai);
    if (pais.has(f) && pais.has(p) && f !== p) pais.get(f).add(p);
  }
  const ordem = []; const feito = new Set();
  const visitar = (t, caminho = new Set()) => {
    if (feito.has(t) || caminho.has(t)) return;
    caminho.add(t);
    for (const p of pais.get(t) || []) visitar(p, caminho);
    feito.add(t); ordem.push(t);
  };
  tabelas.forEach((t) => visitar(t));
  return ordem;
}

function nomeArquivo(data = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `banco-${data.getFullYear()}${p(data.getMonth() + 1)}${p(data.getDate())}-`
    + `${p(data.getHours())}${p(data.getMinutes())}${p(data.getSeconds())}.jsonl.gz`;
}

function listar(pasta = pastaBackups()) {
  if (!fs.existsSync(pasta)) return [];
  return fs.readdirSync(pasta).filter((f) => /^banco-.*\.jsonl\.gz$/.test(f)).sort()
    .map((f) => ({ arquivo: path.join(pasta, f), bytes: fs.statSync(path.join(pasta, f)).size }));
}

// Apaga só as cópias mais antigas, deixando as `manter` mais novas (nunca mexe em outros arquivos).
function aplicarRetencao(pasta = pastaBackups(), manter = quantosManter()) {
  const todas = listar(pasta);
  const sobra = todas.slice(0, Math.max(0, todas.length - manter));
  for (const b of sobra) fs.unlinkSync(b.arquivo);
  return sobra.map((b) => b.arquivo);
}

async function criar({ databaseUrl, pasta = pastaBackups(), manter = quantosManter() } = {}) {
  fs.mkdirSync(pasta, { recursive: true, mode: 0o700 });
  const destino = path.join(pasta, nomeArquivo());
  const temporario = `${destino}.parcial`;
  const cliente = await conectar(databaseUrl);
  const contagem = {};
  try {
    await cliente.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const tabelas = await tabelasDoApp(cliente);
    async function* linhas() {
      yield `${JSON.stringify({ formato: FORMATO, versao: 1, criado_em: new Date().toISOString(), tabelas })}\n`;
      for (const t of tabelas) {
        contagem[t] = 0;
        await cliente.query(`DECLARE copia NO SCROLL CURSOR FOR SELECT row_to_json(x)::text AS j FROM ${q(t)} x`);
        for (;;) {
          const r = await cliente.query(`FETCH ${LOTE} FROM copia`);
          if (!r.rows.length) break;
          contagem[t] += r.rows.length;
          yield r.rows.map((l) => `{"t":${JSON.stringify(t)},"r":${l.j}}\n`).join('');
        }
        await cliente.query('CLOSE copia');
      }
    }
    await pipeline(Readable.from(linhas()), zlib.createGzip(),
      fs.createWriteStream(temporario, { mode: 0o600 }));
    await cliente.query('COMMIT');
    fs.renameSync(temporario, destino);
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    fs.rmSync(temporario, { force: true });
    throw e;
  } finally {
    await cliente.end();
  }
  const removidas = aplicarRetencao(pasta, manter);
  return { arquivo: destino, bytes: fs.statSync(destino).size, contagem, removidas };
}

async function restaurar(arquivo, { databaseUrl } = {}) {
  if (!arquivo || !fs.existsSync(arquivo)) throw new Error(`Arquivo de backup não encontrado: ${arquivo || '(nenhum)'}`);
  const leitor = readline.createInterface({ input: fs.createReadStream(arquivo).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  let cabecalho = null;
  const porTabela = new Map();
  for await (const linha of leitor) {
    if (!linha) continue;
    if (!cabecalho) {
      cabecalho = JSON.parse(linha);
      if (cabecalho.formato !== FORMATO) throw new Error('Este arquivo não é um backup da Calculadora.');
      continue;
    }
    const { t, r } = JSON.parse(linha);
    if (!porTabela.has(t)) porTabela.set(t, []);
    porTabela.get(t).push(r);
  }
  if (!cabecalho) throw new Error('Arquivo de backup vazio.');

  const cliente = await conectar(databaseUrl);
  const resultado = {};
  try {
    const existentes = await tabelasDoApp(cliente);
    const ordem = await ordemDasTabelas(cliente, existentes);
    await cliente.query('BEGIN');
    for (const t of ordem) {
      const linhas = porTabela.get(t);
      if (!linhas || !linhas.length) continue;
      const cols = (await cliente.query(`SELECT column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = $1 AND is_generated = 'NEVER'`, [t]))
        .rows.map((c) => c.column_name);
      // Só as colunas que existem no backup E no banco de hoje; as novas ficam com o valor padrão.
      const noBackup = new Set(linhas.flatMap((l) => Object.keys(l)));
      const usadas = cols.filter((c) => noBackup.has(c)).map(q).join(', ');
      let inseridas = 0;
      for (let i = 0; i < linhas.length; i += LOTE) {
        const r = await cliente.query(`INSERT INTO ${q(t)} (${usadas})
          SELECT ${usadas} FROM jsonb_populate_recordset(NULL::${q(t)}, $1::jsonb) ON CONFLICT DO NOTHING`,
        [JSON.stringify(linhas.slice(i, i + LOTE))]);
        inseridas += r.rowCount;
      }
      // Contadores automáticos (numero da nota/chamado) seguem do maior número restaurado.
      const seqs = await cliente.query(`SELECT column_name, pg_get_serial_sequence($1, column_name) AS seq
        FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $2
        AND pg_get_serial_sequence($1, column_name) IS NOT NULL`, [q(t), t]);
      for (const { column_name: c, seq } of seqs.rows) {
        await cliente.query(`SELECT setval($1, m) FROM (SELECT max(${q(c)}) AS m FROM ${q(t)}) x
          WHERE m IS NOT NULL AND m > (SELECT last_value FROM ${seq})`, [seq]);
      }
      resultado[t] = { no_backup: linhas.length, devolvidas: inseridas };
    }
    await cliente.query('COMMIT');
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await cliente.end();
  }
  const ignoradas = [...porTabela.keys()].filter((t) => !resultado[t] && porTabela.get(t).length);
  return { criado_em: cabecalho.criado_em, tabelas: resultado, ignoradas };
}

const mb = (b) => `${(b / 1024 / 1024).toFixed(1)} MB`;

async function principal(args) {
  const [acao = 'criar', arquivo] = args;
  if (acao === 'listar') {
    const lista = listar();
    if (!lista.length) console.log(`Nenhum backup em ${pastaBackups()}.`);
    for (const b of lista) console.log(`${b.arquivo}  (${mb(b.bytes)})`);
    return;
  }
  if (acao === 'restaurar') {
    if (!arquivo) {
      console.error('Diga qual arquivo restaurar. Backups disponíveis (o último é o mais novo):');
      for (const b of listar()) console.error(`  ${b.arquivo}`);
      process.exit(1);
    }
    const r = await restaurar(arquivo);
    console.log(`Backup de ${r.criado_em} restaurado (só acrescenta; nada foi apagado ou sobrescrito).`);
    for (const [t, c] of Object.entries(r.tabelas)) {
      console.log(`  ${t}: ${c.devolvidas} linha(s) devolvida(s) de ${c.no_backup} no backup`);
    }
    if (r.ignoradas.length) console.log(`  Tabelas do backup que não existem mais no banco (ignoradas): ${r.ignoradas.join(', ')}`);
    return;
  }
  if (acao !== 'criar') throw new Error(`Ação desconhecida: ${acao} (use criar, listar ou restaurar <arquivo>)`);
  const r = await criar();
  const linhas = Object.values(r.contagem).reduce((a, b) => a + b, 0);
  console.log(`Backup do banco criado: ${r.arquivo} (${mb(r.bytes)}, ${linhas} linha(s) em ${Object.keys(r.contagem).length} tabela(s)).`);
  if (r.removidas.length) console.log(`  ${r.removidas.length} backup(s) mais antigo(s) removido(s); ficam os ${quantosManter()} mais novos.`);
}

if (require.main === module) {
  principal(process.argv.slice(2)).catch((e) => { console.error('Falha no backup:', e.message); process.exit(1); });
}

module.exports = { criar, restaurar, listar, aplicarRetencao, nomeArquivo, FORMATO };
