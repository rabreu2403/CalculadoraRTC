'use strict';

// ICMS e ISS na transição da Reforma Tributária e a base de cálculo do IBS/CBS.
//
// - ICMS e ISS continuam existindo até 2032. Pela EC 132/2023 (ADCT, art. 128), as alíquotas fixadas na
//   legislação de cada estado/município são reduzidas em 10% em 2029, 20% em 2030, 30% em 2031 e 40% em 2032;
//   a partir de 2033 os dois deixam de existir.
// - De 2026 a 2032 o ICMS, o ISS e o PIS/Cofins NÃO integram a base de cálculo do IBS e da CBS
//   (LC 214/2025, art. 12, § 2º, V). Por isso, por padrão, a base do IBS/CBS = valor do item − ICMS − ISS.
//   O administrador muda esse padrão na aba Configuração e cada nota pode mudar o seu.
//
// Funções puras (sem banco): os padrões em uso ficam em memória e são trocados por config-tributos.js.

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE',
  'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

// Alíquota interna modal (padrão) de ICMS de cada UF em 2026, sem FCP/FECP. Editável na aba Configuração.
const ICMS_UF_2026 = {
  AC: 19, AL: 20.5, AM: 20, AP: 18, BA: 20.5, CE: 20, DF: 20, ES: 17, GO: 19, MA: 23, MG: 18, MS: 17, MT: 17,
  PA: 19, PB: 20, PE: 20.5, PI: 22.5, PR: 19.5, RJ: 20, RN: 20, RO: 19.5, RR: 20, RS: 17, SC: 17, SE: 19, SP: 18, TO: 20,
};

const PADROES_FABRICA = Object.freeze({
  baseIbsCbs: Object.freeze({ excluirIcms: true, excluirIss: true, outrasExclusoes: 0 }),
  issPadrao: 5,
  icmsPorUf: Object.freeze({ ...ICMS_UF_2026 }),
});

let padroesAtuais = PADROES_FABRICA;

/** Quanto das alíquotas de ICMS/ISS ainda vale no ano (1 = integral, 0 = extintos). */
function fatorTransicao(ano) {
  const a = Number(ano);
  if (!a || a <= 2028) return 1;
  if (a >= 2033) return 0;
  return { 2029: 0.9, 2030: 0.8, 2031: 0.7, 2032: 0.6 }[a];
}

const arred2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const numero = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};
const percentualValido = (v) => v !== null && !Number.isNaN(v) && v >= 0 && v <= 100;
const booleano = (v, padrao) => {
  if (v === undefined || v === null || v === '') return padrao;
  if (typeof v === 'boolean') return v;
  return ['true', '1', 'sim', 'on'].includes(String(v).toLowerCase());
};

/**
 * Regra da base do IBS/CBS de uma nota: o que vier na entrada vale; o resto vem do padrão.
 * Devolve { regra, erros }.
 */
function lerRegraBase(entrada, padrao = padroesAtuais.baseIbsCbs, campo = 'baseIbsCbs') {
  const e = entrada && typeof entrada === 'object' ? entrada : {};
  const erros = [];
  const outras = numero(e.outrasExclusoes);
  const regra = {
    excluirIcms: booleano(e.excluirIcms, padrao.excluirIcms),
    excluirIss: booleano(e.excluirIss, padrao.excluirIss),
    outrasExclusoes: outras === null ? padrao.outrasExclusoes : outras,
  };
  if (!percentualValido(regra.outrasExclusoes)) {
    erros.push({ campo: `${campo}.outrasExclusoes`, mensagem: 'Outras exclusões: informe um percentual entre 0 e 100.' });
  }
  return { regra, erros };
}

/** Alíquota padrão (nominal, em %) do ICMS ou do ISS de um item, conforme o tipo da nota, a UF e o regime. */
function aliquotaPadrao({ tipo, uf, regime }, padroes = padroesAtuais) {
  if (regime === 'simples') return 0; // no Simples, ICMS e ISS estão no DAS: informe a parcela se quiser simular
  if (tipo === 'servico') return padroes.issPadrao;
  return padroes.icmsPorUf[uf] ?? 0;
}

/**
 * Calcula ICMS (material) ou ISS (serviço) e a base do IBS/CBS de um item.
 * @param valorItem valor do item (quantidade × unitário + frete/outros − desconto), base do ICMS/ISS
 * @param aliquota alíquota nominal fixada pela UF/município (%), antes da redução da transição
 * @param baseInformada base do IBS/CBS digitada para o item (null = calcular pela regra)
 */
function calcularItem({ tipo, ano, valorItem, aliquota, regra, baseInformada = null }) {
  const fator = fatorTransicao(ano);
  const aliquotaEfetiva = Math.round(aliquota * fator * 10000) / 10000;
  const valor = arred2(valorItem * (aliquotaEfetiva / 100));
  const vIcms = tipo === 'servico' ? 0 : valor;
  const vIss = tipo === 'servico' ? valor : 0;
  const outras = arred2(valorItem * (regra.outrasExclusoes / 100));
  const exclusoes = arred2((regra.excluirIcms ? vIcms : 0) + (regra.excluirIss ? vIss : 0) + outras);
  const baseCalculada = Math.max(0, arred2(valorItem - exclusoes));
  return {
    fatorTransicao: fator,
    aliquotaEfetiva,
    v_icms: vIcms,
    v_iss: vIss,
    exclusoesBase: exclusoes,
    baseCalculada,
    baseCalculo: baseInformada === null ? baseCalculada : arred2(baseInformada),
  };
}

/** Valida e completa os padrões enviados pelo administrador. Lança Error com a mensagem do problema. */
function normalizarPadroes(entrada) {
  const e = entrada && typeof entrada === 'object' ? entrada : {};
  const { regra, erros } = lerRegraBase(e.baseIbsCbs, PADROES_FABRICA.baseIbsCbs);
  if (erros.length) throw new Error(erros[0].mensagem);
  const iss = numero(e.issPadrao);
  const issPadrao = iss === null ? PADROES_FABRICA.issPadrao : iss;
  if (!percentualValido(issPadrao)) throw new Error('ISS padrão: informe um percentual entre 0 e 100.');
  const icmsPorUf = {};
  const icms = e.icmsPorUf && typeof e.icmsPorUf === 'object' ? e.icmsPorUf : {};
  for (const uf of UFS) {
    const v = numero(icms[uf]);
    icmsPorUf[uf] = v === null ? PADROES_FABRICA.icmsPorUf[uf] : v;
    if (!percentualValido(icmsPorUf[uf])) throw new Error(`ICMS de ${uf}: informe um percentual entre 0 e 100.`);
  }
  return { baseIbsCbs: regra, issPadrao, icmsPorUf };
}

// ---------------------------------------------------------------- Alíquotas de referência por decisão (TCU etc.)

let referencias = []; // só as ativas, como vêm de config-tributos.js

const dataIso = (v) => {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;
};

/** Valida o cadastro de uma decisão. Lança Error com a mensagem do problema. */
function normalizarReferencia(entrada) {
  const e = entrada && typeof entrada === 'object' ? entrada : {};
  const decisao = String(e.decisao || '').trim().slice(0, 200);
  if (!decisao) throw new Error('Informe a decisão (ex.: TCU - acórdão ou processo).');
  const dataDecisao = e.dataDecisao ? dataIso(e.dataDecisao) : null;
  if (e.dataDecisao && !dataDecisao) throw new Error('Data da decisão inválida.');
  const vigenciaInicio = dataIso(e.vigenciaInicio);
  if (!vigenciaInicio) throw new Error('Informe a partir de quando a alíquota vale (início da vigência).');
  const vigenciaFim = e.vigenciaFim ? dataIso(e.vigenciaFim) : null;
  if (e.vigenciaFim && !vigenciaFim) throw new Error('Fim da vigência inválido.');
  if (vigenciaFim && vigenciaFim < vigenciaInicio) throw new Error('O fim da vigência é antes do início.');
  const r = { decisao, dataDecisao, vigenciaInicio, vigenciaFim };
  for (const [campo, nome] of [['cbs', 'efetiva da CBS'], ['ibsUf', 'IBS estadual'], ['ibsMun', 'IBS municipal']]) {
    const v = numero(e[campo]);
    if (!percentualValido(v)) throw new Error(`Alíquota ${nome}: informe um percentual entre 0 e 100.`);
    r[campo] = v;
  }
  const ref = numero(e.cbsReferencia);
  if (ref !== null && !percentualValido(ref)) throw new Error('Alíquota de referência da CBS: informe um percentual entre 0 e 100.');
  r.cbsReferencia = ref;
  const testeInicio = e.testeInicio ? dataIso(e.testeInicio) : null;
  if (e.testeInicio && !testeInicio) throw new Error('Início do período de teste inválido.');
  const testeFim = e.testeFim ? dataIso(e.testeFim) : null;
  if (e.testeFim && !testeFim) throw new Error('Fim do período de teste inválido.');
  if (testeFim && !testeInicio) throw new Error('Informe o início do período de teste.');
  if (testeFim && testeFim < testeInicio) throw new Error('O fim do período de teste é antes do início.');
  if (testeInicio && testeInicio >= vigenciaInicio) {
    throw new Error('O período de teste é para datas antes da vigência (a partir dela a decisão já vale).');
  }
  Object.assign(r, { testeInicio, testeFim });
  r.observacao = e.observacao ? String(e.observacao).trim().slice(0, 500) : null;
  r.ativo = booleano(e.ativo, true);
  return r;
}

function referenciasAtivas() { return referencias; }
function definirReferencias(lista) { referencias = Array.isArray(lista) ? lista.filter((r) => r.ativo !== false) : []; }

/** Decisão ativa que vale na data (AAAA-MM-DD...): a de início de vigência mais recente; null se nenhuma. */
function referenciaPara(data, lista = referencias) {
  const d = dataIso(data);
  if (!d) return null;
  const maisRecente = (a, b) => (dataIso(b.vigenciaInicio).localeCompare(dataIso(a.vigenciaInicio)))
    || String(b.dataDecisao || '').localeCompare(String(a.dataDecisao || ''));
  const ativas = lista.filter((r) => r.ativo !== false);
  const vigente = ativas
    .filter((r) => dataIso(r.vigenciaInicio) <= d && (!r.vigenciaFim || dataIso(r.vigenciaFim) >= d))
    .sort(maisRecente)[0];
  if (vigente) return vigente;
  // Vigência de teste: a decisão já vale nas simulações desta calculadora nesse período de datas da nota.
  const teste = ativas
    .filter((r) => r.testeInicio && dataIso(r.testeInicio) <= d && (!r.testeFim || dataIso(r.testeFim) >= d))
    .sort(maisRecente)[0];
  return teste ? { ...teste, emTeste: true } : null;
}

function definirPadroes(p) { padroesAtuais = p ? normalizarPadroes(p) : PADROES_FABRICA; }
function padroes() { return padroesAtuais; }

module.exports = {
  UFS, ICMS_UF_2026, PADROES_FABRICA, fatorTransicao, lerRegraBase, aliquotaPadrao, calcularItem,
  normalizarPadroes, definirPadroes, padroes, normalizarReferencia, definirReferencias, referenciaPara, referenciasAtivas, dataIso,
};
