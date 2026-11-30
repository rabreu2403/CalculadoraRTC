'use strict';
// Guarda dos dados dos usuários: os scripts de banco (api/db/*.sql) rodam a cada atualização
// e a cada início da aplicação, então só podem ACRESCENTAR (tabelas, colunas, índices).
// Qualquer comando que apague ou reescreva dados é recusado aqui, antes de tocar no banco,
// e o teste api/test/protecao-dados.test.js falha se um script assim entrar no repositório.
//
// Não há exceção por comentário de propósito: para liberar um comando destrutivo é preciso
// mudar este arquivo num pull request, com aprovação explícita do Roberto (ver CLAUDE.md).

const fs = require('node:fs');
const path = require('node:path');

// DROP que não apaga dados (índice, gatilho, função, visão, restrição, valor padrão, NOT NULL...)
const DROP_PERMITIDO = new Set(['INDEX', 'TRIGGER', 'FUNCTION', 'PROCEDURE', 'VIEW', 'CONSTRAINT',
  'DEFAULT', 'NOT', 'IDENTITY', 'EXPRESSION', 'POLICY']);

// Tira comentários e o conteúdo de textos entre aspas simples (onde "DROP" não é comando).
// Corpos de função entre $$ ficam: um DELETE lá dentro também conta.
function limparSql(sql) {
  let saida = '';
  for (let i = 0; i < sql.length; i += 1) {
    const c = sql[i];
    if (c === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      saida += '\n';
    } else if (c === '/' && sql[i + 1] === '*') {
      i = sql.indexOf('*/', i + 2);
      if (i < 0) break;
      i += 1;
      saida += ' ';
    } else if (c === "'") {
      i += 1;
      while (i < sql.length && !(sql[i] === "'" && sql[i + 1] !== "'")) i += sql[i] === "'" ? 2 : 1;
      saida += "''";
    } else {
      saida += c;
    }
  }
  return saida;
}

// Devolve a lista de problemas (vazia = script seguro).
function verificarSql(sql) {
  const problemas = [];
  const comandos = limparSql(sql).split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  for (const comando of comandos) {
    const c = comando.toUpperCase();
    const achar = (motivo) => problemas.push({ motivo, comando: comando.slice(0, 160) });

    // DROP TABLE/SCHEMA/DATABASE/COLUMN/... apaga dados. "ALTER TABLE t DROP [IF EXISTS] x" apaga a coluna x.
    for (const m of c.matchAll(/\bDROP\s+(IF\s+EXISTS\s+)?("?[A-Z_][A-Z0-9_$]*"?)/g)) {
      if (m[1] || !DROP_PERMITIDO.has(m[2])) {
        achar(`DROP ${m[1] ? 'de coluna' : m[2].replace(/"/g, '')} apaga dados (tabela, coluna, esquema ou banco)`);
        break;
      }
    }
    if (/\bDROP\b[^;]*\bCASCADE\b/.test(c)) achar('DROP ... CASCADE pode apagar tabelas ou colunas dependentes');
    if (/\bTRUNCATE\b/.test(c)) achar('TRUNCATE esvazia tabelas');
    if (/\bDELETE\s+FROM\b/.test(c) || /^DELETE\b/.test(c)) achar('DELETE apaga linhas');
    if (/\bUPDATE\s+[^ ]+\s+(?:AS\s+\w+\s+|\w+\s+)?SET\b/.test(c) && !/\bWHERE\b.*\bIS\s+NULL\b/.test(c)) {
      achar('UPDATE reescreve dados existentes (só é aceito para preencher vazios: WHERE coluna IS NULL)');
    }
    if (/\bALTER\s+(?:COLUMN\s+)?"?[A-Z_][A-Z0-9_$]*"?\s+(?:SET\s+DATA\s+)?TYPE\b/.test(c)) {
      achar('ALTER COLUMN ... TYPE pode converter ou perder valores');
    }
    if (/\bRENAME\b/.test(c)) achar('RENAME faz a aplicação deixar de achar os dados (e criar outra tabela/coluna vazia)');
    if (/\bSET\s+UNLOGGED\b/.test(c)) achar('SET UNLOGGED faz a tabela perder dados numa queda do banco');
  }
  return problemas;
}

// Confere todos os scripts da pasta; lança erro (e nada roda) se algum for destrutivo.
function verificarPasta(dir) {
  const arquivos = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const erros = [];
  for (const f of arquivos) {
    for (const p of verificarSql(fs.readFileSync(path.join(dir, f), 'utf8'))) {
      erros.push(`  ${f}: ${p.motivo}\n      ${p.comando}`);
    }
  }
  if (erros.length) {
    const e = new Error('Migração recusada para proteger os dados dos usuários. Os scripts do banco só podem '
      + 'acrescentar tabelas, colunas e índices:\n' + erros.join('\n'));
    e.code = 'MIGRACAO_DESTRUTIVA';
    throw e;
  }
  return arquivos;
}

module.exports = { verificarSql, verificarPasta, limparSql };
