'use strict';
// Proteção dos dados dos usuários nas atualizações (ver CLAUDE.md).
// Se este teste falhar, alguma mudança tenta apagar ou reescrever dados num deploy: NÃO desligue o teste.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { verificarSql, verificarPasta } = require('../src/protecao-migracoes');

const RAIZ = path.join(__dirname, '..', '..');
const motivos = (sql) => verificarSql(sql).map((p) => p.motivo);

test('os scripts do banco (api/db) só acrescentam: nenhum apaga ou reescreve dados', () => {
  assert.doesNotThrow(() => verificarPasta(path.join(RAIZ, 'api', 'db')));
});

test('comandos que apagam dados são recusados', () => {
  const destrutivos = [
    'DROP TABLE chave_api',
    'DROP TABLE IF EXISTS nota CASCADE',
    'drop schema public cascade',
    'DROP DATABASE simulador',
    'ALTER TABLE usuario DROP COLUMN telefone',
    'ALTER TABLE usuario DROP COLUMN IF EXISTS telefone',
    'ALTER TABLE usuario DROP IF EXISTS telefone',
    'ALTER TABLE usuario DROP telefone',
    'TRUNCATE nota',
    'TRUNCATE TABLE chamado RESTART IDENTITY',
    'DELETE FROM usuario',
    "DELETE FROM nota WHERE criada_em < now() - interval '30 days'",
    'UPDATE usuario SET email = lower(email)',
    'ALTER TABLE nota ALTER COLUMN uf TYPE CHAR(1)',
    'ALTER TABLE nota ALTER uf SET DATA TYPE INTEGER USING 0',
    'ALTER TABLE chamado RENAME TO chamado_antigo',
    'ALTER TABLE usuario RENAME COLUMN email TO email2',
    'ALTER TABLE nota SET UNLOGGED',
    'DROP TYPE situacao CASCADE',
    'DO $$ BEGIN DELETE FROM sessao; END $$',
  ];
  for (const sql of destrutivos) assert.ok(motivos(sql).length > 0, `deveria recusar: ${sql}`);
});

test('comandos que só acrescentam passam', () => {
  const seguros = [
    'CREATE TABLE IF NOT EXISTS x (id UUID PRIMARY KEY, usuario_id UUID REFERENCES usuario(id) ON DELETE CASCADE)',
    'ALTER TABLE usuario ADD COLUMN IF NOT EXISTS apelido TEXT',
    'CREATE INDEX IF NOT EXISTS x_idx ON x (id)',
    'DROP INDEX IF EXISTS x_idx',
    'ALTER TABLE nota DROP CONSTRAINT IF EXISTS nota_tipo_check',
    'ALTER TABLE nota ALTER COLUMN observacoes DROP NOT NULL',
    'ALTER TABLE nota ALTER COLUMN situacao DROP DEFAULT',
    'UPDATE usuario SET total_logins = 0 WHERE total_logins IS NULL',
    "COMMENT ON TABLE nota IS 'não usar DROP TABLE nem DELETE FROM aqui'",
    '-- DROP TABLE nota (comentário não conta)\nSELECT 1',
    '/* TRUNCATE nota */ SELECT 1',
    'SELECT 1',
  ];
  for (const sql of seguros) assert.deepStrictEqual(motivos(sql), [], `deveria aceitar: ${sql}`);
});

test('migrar() recusa a pasta inteira antes de rodar qualquer script se um deles for destrutivo', () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'migr-'));
  try {
    fs.writeFileSync(path.join(dir, '001_ok.sql'), 'CREATE TABLE IF NOT EXISTS a (id INT);');
    fs.writeFileSync(path.join(dir, '002_ruim.sql'), '-- limpar\nDROP TABLE a;');
    assert.throws(() => verificarPasta(dir), (e) => e.code === 'MIGRACAO_DESTRUTIVA' && /002_ruim\.sql/.test(e.message));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('nenhum código da aplicação muda a estrutura do banco fora de api/db', () => {
  const ddl = /\b(DROP\s+(TABLE|SCHEMA|DATABASE|COLUMN)|TRUNCATE\s|ALTER\s+TABLE\b)/i;
  const arquivos = [
    ...fs.readdirSync(path.join(RAIZ, 'api', 'src')).filter((f) => f.endsWith('.js') && f !== 'protecao-migracoes.js')
      .map((f) => path.join('api', 'src', f)),
    ...fs.readdirSync(path.join(RAIZ, 'replit')).filter((f) => f.endsWith('.sh')).map((f) => path.join('replit', f)),
    ...fs.readdirSync(path.join(RAIZ, 'producao')).filter((f) => f.endsWith('.sh')).map((f) => path.join('producao', f)),
    path.join('atualizador', 'atualizador.mjs'),
  ];
  for (const f of arquivos) {
    const texto = fs.readFileSync(path.join(RAIZ, f), 'utf8');
    assert.doesNotMatch(texto, ddl, `${f} tem comando que muda/apaga tabelas`);
    assert.doesNotMatch(texto, /\bdropdb\b|compose\s+down\s+(-v|--volumes)|volume\s+rm\b/, `${f} apaga o banco ou o volume de dados`);
  }
});

test('backups do banco ficam fora do Git', () => {
  assert.match(fs.readFileSync(path.join(RAIZ, '.gitignore'), 'utf8'), /^\.backups\/$/m);
});

test('npm run atualizar faz backup antes de preparar o banco e para se o backup falhar', () => {
  const sh = fs.readFileSync(path.join(RAIZ, 'replit', 'atualizar.sh'), 'utf8');
  const iBackup = sh.indexOf('run -s db:backup');
  const iMigrar = sh.indexOf('run -s db:migrar');
  assert.ok(iBackup > 0 && iMigrar > iBackup, 'o backup tem que vir antes do db:migrar');
  assert.match(sh.slice(iBackup, iMigrar), /exit 1/);
});

test('retenção apaga só as cópias mais antigas', () => {
  const { aplicarRetencao, listar } = require('../src/backup');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bkp-'));
  try {
    for (let i = 1; i <= 5; i += 1) fs.writeFileSync(path.join(dir, `banco-2026010${i}-000000.jsonl.gz`), 'x');
    fs.writeFileSync(path.join(dir, 'outro-arquivo.txt'), 'não mexer');
    const removidas = aplicarRetencao(dir, 3).map((f) => path.basename(f));
    assert.deepStrictEqual(removidas, ['banco-20260101-000000.jsonl.gz', 'banco-20260102-000000.jsonl.gz']);
    assert.strictEqual(listar(dir).length, 3);
    assert.ok(fs.existsSync(path.join(dir, 'outro-arquivo.txt')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Backup e restauração de verdade num PostgreSQL de teste (só roda com TEST_DATABASE_URL; o banco é usado à vontade).
test('backup e restauração devolvem os dados apagados sem sobrescrever os atuais', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const { Client } = require('pg');
  const backup = require('../src/backup');
  const url = process.env.TEST_DATABASE_URL;
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bkp-'));
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('DROP SCHEMA IF EXISTS teste_backup CASCADE; CREATE SCHEMA teste_backup; SET search_path TO teste_backup');
    await c.query(`CREATE TABLE pai (id UUID PRIMARY KEY, nome TEXT NOT NULL, numero BIGSERIAL UNIQUE, foto BYTEA, extra JSONB);
      CREATE TABLE filho (id BIGSERIAL PRIMARY KEY, pai_id UUID NOT NULL REFERENCES pai(id) ON DELETE CASCADE, texto TEXT)`);
    await c.query(`INSERT INTO pai (id, nome, foto, extra) VALUES
      ('11111111-1111-1111-1111-111111111111', 'Ana', '\\x00ff10'::bytea, '{"a":[1,2]}'),
      ('22222222-2222-2222-2222-222222222222', 'Bia', NULL, NULL)`);
    await c.query(`INSERT INTO filho (pai_id, texto) VALUES ('11111111-1111-1111-1111-111111111111', 'olá; DROP TABLE x')`);
    const urlSchema = `${url}${url.includes('?') ? '&' : '?'}options=${encodeURIComponent('-c search_path=teste_backup')}`;

    const feito = await backup.criar({ databaseUrl: urlSchema, pasta: dir, manter: 2 });
    assert.deepStrictEqual(feito.contagem, { filho: 1, pai: 2 });

    // "Atualização ruim": apaga a Ana (e o filho, por cascata) e muda o nome da Bia; depois a tabela ganha uma coluna nova.
    await c.query(`DELETE FROM pai WHERE nome = 'Ana'; UPDATE pai SET nome = 'Bia (atual)';
      ALTER TABLE pai ADD COLUMN ativo BOOLEAN NOT NULL DEFAULT true`);

    const r = await backup.restaurar(feito.arquivo, { databaseUrl: urlSchema });
    assert.deepStrictEqual(r.tabelas, { pai: { no_backup: 2, devolvidas: 1 }, filho: { no_backup: 1, devolvidas: 1 } });
    const pais = (await c.query('SELECT nome, encode(foto, \'hex\') AS foto, extra, ativo FROM pai ORDER BY numero')).rows;
    assert.deepStrictEqual(pais, [
      { nome: 'Ana', foto: '00ff10', extra: { a: [1, 2] }, ativo: true },
      { nome: 'Bia (atual)', foto: null, extra: null, ativo: true },
    ]);
    assert.strictEqual((await c.query('SELECT texto FROM filho')).rows[0].texto, 'olá; DROP TABLE x');
    // o contador continua depois do maior número restaurado
    const novo = await c.query("INSERT INTO pai (id, nome) VALUES ('33333333-3333-3333-3333-333333333333', 'Caio') RETURNING numero");
    assert.strictEqual(Number(novo.rows[0].numero), 3);
  } finally {
    await c.query('DROP SCHEMA IF EXISTS teste_backup CASCADE').catch(() => {});
    await c.end();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
