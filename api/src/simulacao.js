'use strict';

// Regras do simulador: valida a nota recebida, monta a requisição no formato da
// calculadora oficial (regime regular ou Simples Nacional), interpreta a resposta
// e devolve a nota com os tributos por item e os totais.

const crypto = require('node:crypto');
const oficiais = require('./oficiais');
const transicao = require('./tributos-transicao');

const TIPOS = ['material', 'servico'];
const REGIMES = ['regular', 'simples'];
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE',
  'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

const num = (v, padrao = 0) => {
  if (v === undefined || v === null || v === '') return padrao;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};
const arred2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const dinheiro = (v) => arred2(num(v)).toFixed(2);
const soDigitos = (v) => (v === undefined || v === null ? '' : String(v).replace(/\D/g, ''));

class ErroValidacao extends Error {
  constructor(erros) {
    super('A nota tem dados inválidos');
    this.erros = erros;
  }
}

/** Normaliza a data do fato gerador para ISO com fuso de Brasília. */
function normalizarData(valor) {
  if (!valor) return null;
  const s = String(valor).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T12:00:00-03:00`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) return `${s.length === 16 ? `${s}:00` : s}-03:00`;
  const ms = valor instanceof Date ? valor.getTime() : Date.parse(s);
  if (Number.isNaN(ms)) return null;
  // Formato aceito pela calculadora: yyyy-MM-dd'T'HH:mm:ssXXX, sempre no horário de Brasília
  return `${new Date(ms - 3 * 3600 * 1000).toISOString().slice(0, 19)}-03:00`;
}

/**
 * Valida e normaliza a entrada da API. Lança ErroValidacao com a lista de problemas.
 */
function normalizarNota(entrada) {
  const erros = [];
  const e = entrada || {};
  const tipo = String(e.tipo || '').toLowerCase();
  const regime = String(e.regime || 'regular').toLowerCase();
  if (!TIPOS.includes(tipo)) erros.push({ campo: 'tipo', mensagem: 'Use "material" (NF-e) ou "servico" (NFS-e).' });
  if (!REGIMES.includes(regime)) erros.push({ campo: 'regime', mensagem: 'Use "regular" ou "simples".' });

  const dataFatoGerador = normalizarData(e.dataFatoGerador);
  if (!dataFatoGerador) erros.push({ campo: 'dataFatoGerador', mensagem: 'Informe a data (AAAA-MM-DD ou ISO 8601).' });
  const ano = dataFatoGerador ? Number(dataFatoGerador.slice(0, 4)) : null;
  if (ano && ano < 2026) erros.push({ campo: 'dataFatoGerador', mensagem: 'A CBS e o IBS começam em 2026.' });

  const uf = String(e.uf || '').toUpperCase();
  if (!UFS.includes(uf)) erros.push({ campo: 'uf', mensagem: 'UF inválida.' });
  const municipio = Number(soDigitos(e.municipio));
  if (!/^\d{7}$/.test(String(municipio))) erros.push({ campo: 'municipio', mensagem: 'Informe o código IBGE do município (7 dígitos).' });

  // Alíquotas nominais (regime regular). Em 2026 a calculadora usa as oficiais e proíbe informar.
  const a = e.aliquotas || {};
  const aliquotas = { cbs: num(a.cbs, null), ibsUf: num(a.ibsUf, null), ibsMun: num(a.ibsMun, null) };
  if (a.decisao) aliquotas.decisao = String(a.decisao).slice(0, 200); // a tela informa de qual decisão vieram
  // A partir de 2027, alíquota não informada vem da decisão cadastrada na aba Configuração (ex.: TCU).
  // Antes de 2027, só se a decisão tiver vigência de teste cobrindo a data: aí a nota usa as alíquotas dela e a
  // calculadora oficial (que em 2026 só aceita as de teste 0,9%/0,1%) recebe a data de início da vigência.
  let referencia = null;
  let dataCalculo = dataFatoGerador;
  if (regime === 'regular' && ano) {
    referencia = transicao.referenciaPara(dataFatoGerador);
    if (referencia && ano < 2027 && !referencia.emTeste) referencia = null;
  }
  if (referencia?.emTeste) {
    for (const k of ['cbs', 'ibsUf', 'ibsMun']) if (aliquotas[k] === null) aliquotas[k] = Number(referencia[k]);
    aliquotas.decisao = referencia.decisao;
    aliquotas.teste = true;
    dataCalculo = `${transicao.dataIso(referencia.vigenciaInicio)}${dataFatoGerador.slice(10)}`;
    aliquotas.dataCalculo = dataCalculo.slice(0, 10);
  } else if (referencia && Object.values(aliquotas).some((v) => v === null)) {
    for (const k of ['cbs', 'ibsUf', 'ibsMun']) if (aliquotas[k] === null) aliquotas[k] = Number(referencia[k]);
    aliquotas.decisao = referencia.decisao;
  }
  const anoCalculo = Number(dataCalculo?.slice(0, 4)) || ano;
  if (regime === 'regular' && anoCalculo >= 2027) {
    for (const k of ['cbs', 'ibsUf', 'ibsMun']) {
      const v = aliquotas[k];
      if (v === null || Number.isNaN(v) || v < 0) {
        erros.push({ campo: `aliquotas.${k}`, mensagem: 'A partir de 2027 a calculadora exige as alíquotas nominais (em %).' });
      }
    }
  }

  // Simples Nacional
  const s = e.simples || {};
  const simples = {
    crt: String(s.crt || '1'),
    cAtivSN: s.cAtivSN ? String(s.cAtivSN).padStart(2, '0') : (tipo === 'servico' ? '14' : '01'),
    pCBSSN: s.pCBSSN === undefined || s.pCBSSN === '' ? null : num(s.pCBSSN),
    pIBSSN: s.pIBSSN === undefined || s.pIBSSN === '' ? null : num(s.pIBSSN),
  };

  // Base do IBS/CBS da nota (exclusões de ICMS/ISS); sem informar, vale o padrão da aba Configuração.
  const { regra: baseIbsCbs, erros: errosBase } = transicao.lerRegraBase(e.baseIbsCbs);
  erros.push(...errosBase);

  const itensEntrada = Array.isArray(e.itens) ? e.itens : [];
  if (itensEntrada.length === 0) erros.push({ campo: 'itens', mensagem: 'A nota precisa de pelo menos um item.' });
  if (itensEntrada.length > 990) erros.push({ campo: 'itens', mensagem: 'Máximo de 990 itens por nota.' });

  const itens = itensEntrada.map((it, i) => {
    const p = `itens[${i}]`;
    const quantidade = num(it.quantidade, 1);
    const valorUnitario = num(it.valorUnitario);
    const desconto = num(it.desconto, 0);
    const outros = num(it.outros, 0);
    const valorIS = num(it.valorImpostoSeletivo, 0);
    const ncm = soDigitos(it.ncm) || null;
    const nbs = soDigitos(it.nbs) || null;
    const cClassTrib = soDigitos(it.cClassTrib);
    const cst = soDigitos(it.cst) || (cClassTrib ? cClassTrib.slice(0, 3) : '');

    if (!it.descricao) erros.push({ campo: `${p}.descricao`, mensagem: 'Descrição obrigatória.' });
    if (Number.isNaN(quantidade) || quantidade <= 0) erros.push({ campo: `${p}.quantidade`, mensagem: 'Quantidade deve ser maior que zero.' });
    if (Number.isNaN(valorUnitario) || valorUnitario < 0) erros.push({ campo: `${p}.valorUnitario`, mensagem: 'Valor unitário inválido.' });
    if (Number.isNaN(desconto) || desconto < 0) erros.push({ campo: `${p}.desconto`, mensagem: 'Desconto inválido.' });
    if (Number.isNaN(outros) || outros < 0) erros.push({ campo: `${p}.outros`, mensagem: 'Frete/seguro/outros inválido.' });
    if (!/^\d{6}$/.test(cClassTrib)) erros.push({ campo: `${p}.cClassTrib`, mensagem: 'cClassTrib deve ter 6 dígitos.' });
    if (regime === 'regular' && !/^\d{3}$/.test(cst)) erros.push({ campo: `${p}.cst`, mensagem: 'CST deve ter 3 dígitos.' });
    if (tipo === 'material' && ncm && !/^\d{8}$/.test(ncm)) erros.push({ campo: `${p}.ncm`, mensagem: 'NCM deve ter 8 dígitos.' });
    if (tipo === 'servico' && nbs && !/^\d{9}$/.test(nbs)) erros.push({ campo: `${p}.nbs`, mensagem: 'NBS deve ter 9 dígitos.' });
    if (tipo === 'material' && !ncm) erros.push({ campo: `${p}.ncm`, mensagem: 'Item de material precisa do NCM.' });
    if (tipo === 'servico' && !nbs) erros.push({ campo: `${p}.nbs`, mensagem: 'Item de serviço precisa do NBS.' });

    const bruto = quantidade * valorUnitario;
    const valorItem = arred2(bruto + outros - desconto);
    if (valorItem < 0) erros.push({ campo: `${p}.desconto`, mensagem: 'Desconto maior que o valor do item.' });

    // ICMS (material) ou ISS (serviço): alíquota fixada pela UF/município; sem informar, vale o padrão.
    const campoAliq = tipo === 'servico' ? 'aliquotaIss' : 'aliquotaIcms';
    const aliqInformada = num(it[campoAliq], null);
    const aliquota = aliqInformada === null ? transicao.aliquotaPadrao({ tipo, uf, regime }) : aliqInformada;
    if (Number.isNaN(aliquota) || aliquota < 0 || aliquota > 100) {
      erros.push({ campo: `${p}.${campoAliq}`, mensagem: `Alíquota de ${tipo === 'servico' ? 'ISS' : 'ICMS'} deve ficar entre 0 e 100%.` });
    }
    const baseInformada = num(it.baseIbsCbs, null);
    if (baseInformada !== null && (Number.isNaN(baseInformada) || baseInformada < 0)) {
      erros.push({ campo: `${p}.baseIbsCbs`, mensagem: 'Base do IBS/CBS inválida.' });
    }
    const calc = transicao.calcularItem({
      tipo, ano, valorItem: Math.max(0, valorItem || 0), aliquota: Number.isFinite(aliquota) ? aliquota : 0, regra: baseIbsCbs,
      baseInformada: Number.isFinite(baseInformada) ? baseInformada : null,
    });

    return {
      numero: i + 1,
      descricao: String(it.descricao || '').slice(0, 500),
      ncm: tipo === 'material' ? ncm : null,
      nbs: tipo === 'servico' ? nbs : null,
      cst: regime === 'regular' ? cst : null,
      cClassTrib,
      quantidade,
      unidade: it.unidade ? String(it.unidade).toUpperCase().slice(0, 6) : (tipo === 'servico' ? 'UN' : 'UN'),
      valorUnitario,
      desconto: arred2(desconto),
      outros: arred2(outros),
      valorImpostoSeletivo: arred2(valorIS),
      cAtivSN: it.cAtivSN ? String(it.cAtivSN).padStart(2, '0') : null,
      valorBruto: arred2(bruto),
      valorItem,
      aliquotaIcms: tipo === 'servico' ? null : aliquota,
      aliquotaIss: tipo === 'servico' ? aliquota : null,
      baseIbsCbsInformada: Number.isFinite(baseInformada) ? arred2(baseInformada) : null,
      ...calc,
    };
  });

  if (erros.length) throw new ErroValidacao(erros);

  return {
    tipo,
    regime,
    dataFatoGerador,
    dataCalculo, // data enviada à calculadora oficial (difere da nota só na vigência de teste)
    ano,
    uf,
    municipio,
    emitente: e.emitente || {},
    destinatario: e.destinatario || {},
    aliquotas,
    simples,
    baseIbsCbs,
    observacoes: e.observacoes ? String(e.observacoes).slice(0, 2000) : null,
    itens,
  };
}

/** Requisição no formato da calculadora do regime regular (CBS/IBS/IS). */
function montarRequisicaoRegular(nota, id) {
  const dataCalculo = nota.dataCalculo || nota.dataFatoGerador;
  const informarAliquotas = Number(dataCalculo.slice(0, 4)) >= 2027;
  return {
    id,
    versao: '1.0.0',
    dhFatoGerador: dataCalculo,
    municipio: nota.municipio,
    uf: nota.uf,
    itens: nota.itens.map((it) => {
      const item = {
        numero: it.numero,
        cst: it.cst,
        cClassTrib: it.cClassTrib,
        baseCalculo: it.baseCalculo,
        quantidade: it.quantidade,
        unidade: it.unidade,
      };
      if (it.ncm) item.ncm = it.ncm;
      if (it.nbs) item.nbs = it.nbs;
      if (informarAliquotas) {
        item.aliquotasNominais = {
          cbs: nota.aliquotas.cbs,
          ibsEstadual: nota.aliquotas.ibsUf,
          ibsMunicipal: nota.aliquotas.ibsMun,
        };
      }
      return item;
    }),
  };
}

/** Requisição no formato da calculadora do Simples Nacional. */
function montarRequisicaoSimples(nota, id) {
  return {
    id,
    versao: '2.0.0',
    data: nota.dataFatoGerador.slice(0, 10),
    tpDoc: nota.tipo === 'servico' ? '91' : '55',
    CRT: nota.simples.crt,
    itens: nota.itens.map((it) => {
      const item = {
        numero: it.numero,
        cAtivSN: it.cAtivSN || nota.simples.cAtivSN,
        cClassTrib: it.cClassTrib,
        baseCalculo: dinheiro(it.baseCalculo),
        valorImpostoSeletivo: dinheiro(it.valorImpostoSeletivo),
      };
      if (it.ncm) item.ncm = it.ncm;
      if (it.nbs) item.nbs = it.nbs;
      if (nota.simples.pCBSSN !== null) item.pCBSSN = String(nota.simples.pCBSSN);
      if (nota.simples.pIBSSN !== null) item.pIBSSN = String(nota.simples.pIBSSN);
      return item;
    }),
  };
}

function lerItemRegular(obj) {
  const g = obj?.tribCalc?.IBSCBS?.gIBSCBS || {};
  const vIS = num(obj?.tribCalc?.IS?.vIS ?? obj?.tribCalc?.IS?.gIS?.vIS, 0);
  const r = {
    v_cbs: num(g.gCBS?.vCBS, 0),
    v_ibs_uf: num(g.gIBSUF?.vIBSUF, 0),
    v_ibs_mun: num(g.gIBSMun?.vIBSMun, 0),
    v_ibs: num(g.vIBS, 0),
    v_is: vIS,
  };
  r.total_tributos = arred2(r.v_cbs + r.v_ibs + r.v_is);
  return r;
}

function lerItemSimples(obj) {
  const t = obj?.tribCalc || {};
  const r = {
    v_cbs: num(t.vCBSSN, 0),
    v_ibs_uf: 0,
    v_ibs_mun: 0,
    v_ibs: num(t.vIBSSN, 0),
    v_is: num(t.IS?.valor, 0),
  };
  r.total_tributos = arred2(num(t.totalItem, r.v_cbs + r.v_ibs + r.v_is));
  return r;
}

const ESTADOS_OK = ['CALCULADO', 'CALCULO_SIMULADO'];

/**
 * Envia a nota à calculadora oficial e combina a resposta com os itens.
 * Devolve { situacao, itens, totais, requisicao, resposta, versoes, avisos }.
 */
async function calcular(nota, id = crypto.randomUUID()) {
  const regular = nota.regime === 'regular';
  const requisicao = regular ? montarRequisicaoRegular(nota, id) : montarRequisicaoSimples(nota, id);
  const r = regular ? await oficiais.calcularRegimeRegular(requisicao) : await oficiais.calcularSimplesNacional(requisicao);

  const versoes = {
    calculadora: regular ? 'calculadora-rtc-regime-regular' : 'calculadora-rtc-simples-nacional',
    versaoApp: r.cabecalhos['x-calc-app-version'] || null,
    versaoDb: r.cabecalhos['x-calc-db-version'] || null,
  };
  const avisos = [];
  if (nota.aliquotas?.teste) {
    const [aa, mm, dd] = nota.aliquotas.dataCalculo.split('-');
    avisos.push(`Vigência de teste da decisão "${nota.aliquotas.decisao}": a nota usa as alíquotas dela e a calculadora oficial `
      + `calculou com a data ${dd}/${mm}/${aa} (em 2026 ela só aceita as alíquotas de teste 0,9% e 0,1%). O documento mantém a data da nota.`);
  } else if (r.cabecalhos['x-warning-dados-simulados']) {
    avisos.push(nota.aliquotas?.decisao
      ? `Cálculo com as alíquotas da decisão "${nota.aliquotas.decisao}" (CALCULO_SIMULADO): a calculadora oficial ainda não tem a tabela de referência dessa data.`
      : 'Cálculo com alíquotas informadas por você (CALCULO_SIMULADO): ainda não há alíquotas de referência oficiais para essa data.');
  }

  // Erro na operação inteira (ex.: HTTP 422 com "errors" no nível da operação)
  if (r.status >= 400 || !Array.isArray(r.corpo?.objetos)) {
    const errosOperacao = r.corpo?.errors || r.corpo?.erros || [{ detail: r.corpo?.detail || `HTTP ${r.status}` }];
    return {
      situacao: 'FALHA',
      itens: nota.itens.map((it) => comIcmsIss({ ...it, estado: 'NAO_CALCULADO', erros: errosOperacao, tributos: null, ...zeros() })),
      totais: { erros: errosOperacao, ...totaisIcmsIss(nota.itens) },
      requisicao,
      resposta: r.corpo,
      statusOficial: r.status,
      versoes,
      avisos,
    };
  }

  const porNumero = new Map(r.corpo.objetos.map((o) => [Number(o.nObj), o]));
  let comErro = 0;
  const itens = nota.itens.map((it) => {
    const obj = porNumero.get(it.numero);
    const estado = obj?.estadoItem || 'SEM_RESPOSTA';
    if (!ESTADOS_OK.includes(estado)) {
      comErro += 1;
      return comIcmsIss({ ...it, estado, erros: obj?.erros || [], tributos: obj?.tribCalc || null, ...zeros() });
    }
    const valores = regular ? lerItemRegular(obj) : lerItemSimples(obj);
    return comIcmsIss({ ...it, estado, erros: null, tributos: obj.tribCalc, ...valores });
  });

  const soma = (campo) => arred2(itens.reduce((acc, it) => acc + num(it[campo], 0), 0));
  const totais = {
    valorBruto: soma('valorBruto'),
    valorItens: soma('valorItem'),
    desconto: soma('desconto'),
    outros: soma('outros'),
    baseCalculo: soma('baseCalculo'),
    cbs: soma('v_cbs'),
    ibsUf: soma('v_ibs_uf'),
    ibsMun: soma('v_ibs_mun'),
    ibs: soma('v_ibs'),
    impostoSeletivo: soma('v_is'),
    tributos: soma('total_tributos'),
    itensCalculados: itens.length - comErro,
    itensComErro: comErro,
    oficial: r.corpo.total || null,
    ...totaisIcmsIss(itens),
  };
  // ICMS e ISS são "por dentro": já estão no valor dos itens, não somam no valor da nota.
  totais.valorNota = arred2(totais.valorItens + totais.impostoSeletivo);
  totais.cargaEfetiva = totais.baseCalculo > 0 ? arred2((totais.tributos / totais.baseCalculo) * 100) : 0;
  totais.tributosComIcmsIss = arred2(totais.tributos + totais.icms + totais.iss);
  totais.cargaTotal = totais.valorItens > 0 ? arred2((totais.tributosComIcmsIss / totais.valorItens) * 100) : 0;

  let situacao = 'CALCULADA';
  if (comErro === itens.length) situacao = 'FALHA';
  else if (comErro > 0) situacao = 'CALCULADA_COM_ERROS';

  return { situacao, itens, totais, requisicao, resposta: r.corpo, statusOficial: r.status, versoes, avisos };
}

function comIcmsIss(it) {
  return { ...it, total_com_icms_iss: arred2(num(it.total_tributos, 0) + num(it.v_icms, 0) + num(it.v_iss, 0)) };
}

function totaisIcmsIss(itens) {
  const soma = (campo) => arred2(itens.reduce((acc, it) => acc + num(it[campo], 0), 0));
  return { icms: soma('v_icms'), iss: soma('v_iss'), exclusoesBase: soma('exclusoesBase') };
}

function zeros() {
  return { v_cbs: 0, v_ibs_uf: 0, v_ibs_mun: 0, v_ibs: 0, v_is: 0, total_tributos: 0 };
}

module.exports = {
  ErroValidacao,
  normalizarNota,
  montarRequisicaoRegular,
  montarRequisicaoSimples,
  calcular,
  arred2,
  dinheiro,
};
