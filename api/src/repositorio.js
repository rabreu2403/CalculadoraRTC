'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const config = require('./config');
const { verificarPasta } = require('./protecao-migracoes');

const pool = new Pool({ connectionString: config.databaseUrl, max: 10 });

async function migrar() {
  const dir = path.join(__dirname, '..', 'db');
  // Recusa (sem tocar no banco) qualquer script que apague ou reescreva dados de usuário.
  const arquivos = verificarPasta(dir);
  for (let tentativa = 1; ; tentativa += 1) {
    try {
      for (const f of arquivos) await pool.query(fs.readFileSync(path.join(dir, f), 'utf8'));
      return;
    } catch (e) {
      if (tentativa >= 30) throw e;
      console.log(`Banco ainda não disponível (${e.code || e.message}); nova tentativa em 2s...`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function salvar(usuarioId, id, nota, calculo, existente = false) {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const parametros = { aliquotas: nota.aliquotas, simples: nota.simples, baseIbsCbs: nota.baseIbsCbs, avisos: calculo.avisos };
    const valores = [id, nota.tipo, nota.regime, nota.dataFatoGerador, nota.uf, nota.municipio,
      nota.emitente, nota.destinatario, parametros, calculo.situacao, calculo.totais.baseCalculo || 0,
      calculo.totais.tributos || 0, calculo.totais, calculo.requisicao, calculo.resposta, calculo.versoes,
      nota.observacoes, usuarioId];
    if (existente) {
      await cliente.query(
        `UPDATE nota SET tipo=$2, regime=$3, data_fato_gerador=$4, uf=$5, municipio=$6, emitente=$7,
           destinatario=$8, parametros=$9, situacao=$10, total_itens=$11, total_tributos=$12, totais=$13,
           requisicao_calculo=$14, resposta_calculo=$15, versoes=$16, observacoes=$17, atualizada_em=now()
         WHERE id=$1 AND usuario_id=$18`, valores);
      await cliente.query('DELETE FROM nota_item WHERE nota_id=$1', [id]);
    } else {
      await cliente.query(
        `INSERT INTO nota (id, tipo, regime, data_fato_gerador, uf, municipio, emitente, destinatario,
           parametros, situacao, total_itens, total_tributos, totais, requisicao_calculo, resposta_calculo,
           versoes, observacoes, usuario_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`, valores);
    }
    for (const it of calculo.itens) {
      await cliente.query(
        `INSERT INTO nota_item (nota_id, numero, descricao, ncm, nbs, cst, cclasstrib, quantidade, unidade,
           valor_unitario, desconto, outros, valor_is, base_calculo, estado, v_cbs, v_ibs_uf, v_ibs_mun, v_ibs,
           v_is, total_tributos, tributos, erros, valor_item, aliquota_icms, aliquota_iss, aliquota_efetiva, v_icms, v_iss,
           base_ibs_cbs_informada)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)`,
        [id, it.numero, it.descricao, it.ncm, it.nbs, it.cst, it.cClassTrib, it.quantidade, it.unidade,
          it.valorUnitario, it.desconto, it.outros, it.valorImpostoSeletivo, it.baseCalculo, it.estado,
          it.v_cbs, it.v_ibs_uf, it.v_ibs_mun, it.v_ibs, it.v_is, it.total_tributos,
          it.tributos ? JSON.stringify(it.tributos) : null, it.erros ? JSON.stringify(it.erros) : null,
          it.valorItem ?? null, it.aliquotaIcms ?? null, it.aliquotaIss ?? null, it.aliquotaEfetiva ?? null,
          it.v_icms || 0, it.v_iss || 0, it.baseIbsCbsInformada ?? null]);
    }
    await cliente.query('COMMIT');
  } catch (e) {
    await cliente.query('ROLLBACK');
    throw e;
  } finally {
    cliente.release();
  }
  return buscar(usuarioId, id);
}

const n = (v) => (v === null || v === undefined ? null : Number(v));

function paraApi(linha, itens) {
  const nota = {
    id: linha.id,
    numero: Number(linha.numero),
    tipo: linha.tipo,
    regime: linha.regime,
    situacao: linha.situacao,
    dataFatoGerador: linha.data_fato_gerador,
    uf: linha.uf,
    municipio: linha.municipio,
    emitente: linha.emitente,
    destinatario: linha.destinatario,
    aliquotas: linha.parametros?.aliquotas,
    simples: linha.regime === 'simples' ? linha.parametros?.simples : undefined,
    baseIbsCbs: linha.parametros?.baseIbsCbs || null, // null = nota de antes do ICMS/ISS (base = valor do item)
    avisos: linha.parametros?.avisos || [],
    observacoes: linha.observacoes,
    totais: linha.totais,
    versoes: linha.versoes,
    criadaEm: linha.criada_em,
    atualizadaEm: linha.atualizada_em,
    importados: {
      xml: linha.documento_origem
        ? { modelo: linha.documento_origem.modelo, numero: linha.documento_origem.numero, chave: linha.documento_origem.chave }
        : null,
      danfe: linha.danfe_dados
        ? { modelo: linha.danfe_dados.modelo, nomeArquivo: linha.danfe_nome_arquivo || null, temPdf: !!linha.tem_pdf }
        : null,
    },
  };
  if (itens) {
    nota.itens = itens.map((i) => ({
      numero: i.numero,
      descricao: i.descricao,
      ncm: i.ncm,
      nbs: i.nbs,
      cst: i.cst,
      cClassTrib: i.cclasstrib,
      quantidade: n(i.quantidade),
      unidade: i.unidade,
      valorUnitario: n(i.valor_unitario),
      desconto: n(i.desconto),
      outros: n(i.outros),
      valorImpostoSeletivo: n(i.valor_is),
      baseCalculo: n(i.base_calculo),
      // Notas de antes do ICMS/ISS não têm valor_item: lá a base do IBS/CBS era o próprio valor do item.
      valorItem: n(i.valor_item) ?? n(i.base_calculo),
      aliquotaIcms: n(i.aliquota_icms),
      aliquotaIss: n(i.aliquota_iss),
      aliquotaEfetiva: n(i.aliquota_efetiva),
      baseIbsCbsInformada: n(i.base_ibs_cbs_informada),
      estado: i.estado,
      tributos: {
        cbs: n(i.v_cbs), ibsUf: n(i.v_ibs_uf), ibsMun: n(i.v_ibs_mun), ibs: n(i.v_ibs), impostoSeletivo: n(i.v_is),
        total: n(i.total_tributos), icms: n(i.v_icms) ?? 0, iss: n(i.v_iss) ?? 0,
        totalComIcmsIss: Math.round((Number(i.total_tributos || 0) + Number(i.v_icms || 0) + Number(i.v_iss || 0)) * 100) / 100,
      },
      grupoOficial: i.tributos,
      erros: i.erros,
    }));
  }
  return nota;
}

// Colunas da nota sem os arquivos importados (XML e PDF), que podem ser grandes.
const COLUNAS = `n.id, n.numero, n.tipo, n.regime, n.data_fato_gerador, n.uf, n.municipio, n.emitente, n.destinatario,
  n.parametros, n.situacao, n.total_itens, n.total_tributos, n.totais, n.versoes, n.observacoes, n.criada_em,
  n.atualizada_em, n.usuario_id, n.documento_origem, n.danfe_dados, n.danfe_nome_arquivo,
  (n.danfe_pdf IS NOT NULL) AS tem_pdf`;

// usuarioId = null só é usado para o administrador ler notas de todos os usuários.
async function buscar(usuarioId, id, { comCalculo = false } = {}) {
  const extra = comCalculo ? ', n.requisicao_calculo, n.resposta_calculo' : '';
  const { rows } = usuarioId === null
    ? await pool.query(`SELECT ${COLUNAS}${extra} FROM nota n WHERE n.id=$1`, [id])
    : await pool.query(`SELECT ${COLUNAS}${extra} FROM nota n WHERE n.id=$1 AND n.usuario_id=$2`, [id, usuarioId]);
  if (!rows.length) return null;
  const itens = await pool.query('SELECT * FROM nota_item WHERE nota_id=$1 ORDER BY numero', [id]);
  const nota = paraApi(rows[0], itens.rows);
  nota.documentoOrigem = rows[0].documento_origem || null;
  nota.danfe = rows[0].danfe_dados || null;
  if (comCalculo) {
    nota.requisicaoCalculo = rows[0].requisicao_calculo;
    nota.respostaCalculo = rows[0].resposta_calculo;
  }
  return nota;
}

async function listar(usuarioId, { limite = 50, pagina = 1, tipo } = {}) {
  const lim = Math.min(Math.max(Number(limite) || 50, 1), 200);
  const desloc = (Math.max(Number(pagina) || 1, 1) - 1) * lim;
  const params = [];
  const filtros = ['true'];
  if (usuarioId !== null) { params.push(usuarioId); filtros.push(`usuario_id=$${params.length}`); }
  if (tipo) { params.push(tipo); filtros.push(`tipo=$${params.length}`); }
  const where = `WHERE ${filtros.join(' AND ')}`;
  const total = await pool.query(`SELECT count(*)::int AS c FROM nota ${where}`, params);
  params.push(lim, desloc);
  const { rows } = await pool.query(
    `SELECT ${COLUNAS}, (SELECT count(*)::int FROM nota_item i WHERE i.nota_id=n.id) AS qtd_itens,
            u.nome AS dono_nome, u.email AS dono_email
       FROM nota n LEFT JOIN usuario u ON u.id = n.usuario_id
       ${where} ORDER BY numero DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return {
    total: total.rows[0].c,
    pagina: Math.max(Number(pagina) || 1, 1),
    limite: lim,
    notas: rows.map((r) => ({
      ...paraApi(r),
      quantidadeItens: r.qtd_itens,
      ...(usuarioId === null ? { dono: { id: r.usuario_id, nome: r.dono_nome, email: r.dono_email } } : {}),
    })),
  };
}

async function remover(usuarioId, id) {
  const r = await pool.query('DELETE FROM nota WHERE id=$1 AND usuario_id=$2', [id, usuarioId]);
  return r.rowCount > 0;
}

// ---------------------------------------------------------------- Documentos importados
// Todas as consultas filtram pelo dono: ninguém lê nem altera o XML/DANFE de outra pessoa.

async function salvarXmlOrigem(usuarioId, id, xml, documento) {
  const r = await pool.query('UPDATE nota SET xml_origem=$3, documento_origem=$4, atualizada_em=now() WHERE id=$1 AND usuario_id=$2',
    [id, usuarioId, xml, documento]);
  return r.rowCount > 0;
}

async function lerXmlOrigem(usuarioId, id) {
  const { rows } = await pool.query('SELECT xml_origem, numero FROM nota WHERE id=$1 AND usuario_id=$2', [id, usuarioId]);
  return rows[0] || null;
}

async function salvarDanfe(usuarioId, id, { pdf, nomeArquivo, dados }) {
  const r = await pool.query(
    `UPDATE nota SET danfe_pdf=$3, danfe_nome_arquivo=$4, danfe_dados=$5, atualizada_em=now()
      WHERE id=$1 AND usuario_id=$2`, [id, usuarioId, pdf || null, nomeArquivo || null, dados]);
  return r.rowCount > 0;
}

async function atualizarDadosDanfe(usuarioId, id, dados) {
  const r = await pool.query('UPDATE nota SET danfe_dados=$3, atualizada_em=now() WHERE id=$1 AND usuario_id=$2', [id, usuarioId, dados]);
  return r.rowCount > 0;
}

async function lerDanfePdf(usuarioId, id) {
  const { rows } = await pool.query('SELECT danfe_pdf, danfe_nome_arquivo, numero FROM nota WHERE id=$1 AND usuario_id=$2', [id, usuarioId]);
  return rows[0] || null;
}

async function removerImportado(usuarioId, id, qual) {
  const sql = qual === 'xml'
    ? 'UPDATE nota SET xml_origem=NULL, documento_origem=NULL, atualizada_em=now() WHERE id=$1 AND usuario_id=$2'
    : 'UPDATE nota SET danfe_pdf=NULL, danfe_nome_arquivo=NULL, danfe_dados=NULL, atualizada_em=now() WHERE id=$1 AND usuario_id=$2';
  const r = await pool.query(sql, [id, usuarioId]);
  return r.rowCount > 0;
}

async function saude() {
  await pool.query('SELECT 1');
  return true;
}

module.exports = {
  pool, migrar, salvar, buscar, listar, remover, saude,
  salvarXmlOrigem, lerXmlOrigem, salvarDanfe, atualizarDadosDanfe, lerDanfePdf, removerImportado,
};
