'use strict';

// Cliente HTTP dos serviços oficiais da Receita Federal.
const config = require('./config');

class ErroOficial extends Error {
  constructor(mensagem, status, corpo) {
    super(mensagem);
    this.status = status;
    this.corpo = corpo;
  }
}

async function chamar(url, { metodo = 'GET', json, xml, binario = false } = {}) {
  const opcoes = { method: metodo, headers: {}, signal: AbortSignal.timeout(config.timeoutMs) };
  if (json !== undefined) {
    opcoes.headers['Content-Type'] = 'application/json';
    opcoes.body = JSON.stringify(json);
  } else if (xml !== undefined) {
    opcoes.headers['Content-Type'] = 'application/xml';
    opcoes.body = xml;
  }
  let resp;
  try {
    resp = await fetch(url, opcoes);
  } catch (e) {
    throw new ErroOficial(`Serviço oficial indisponível (${new URL(url).host}): ${e.message}`, 503);
  }
  const cabecalhos = Object.fromEntries(resp.headers.entries());
  if (binario) {
    const buf = Buffer.from(await resp.arrayBuffer());
    if (!resp.ok) throw new ErroOficial(`Serviço oficial respondeu ${resp.status}`, resp.status, buf.toString('utf8'));
    return { status: resp.status, corpo: buf, cabecalhos };
  }
  const texto = await resp.text();
  let corpo = texto;
  try { corpo = JSON.parse(texto); } catch { /* XML ou texto */ }
  return { status: resp.status, corpo, cabecalhos };
}

const rr = (caminho) => `${config.calcRegimeRegular}${caminho}`;
const sn = (caminho) => `${config.calcSimplesNacional}${caminho}`;

module.exports = {
  ErroOficial,
  chamar,
  calcularRegimeRegular: (operacao) =>
    chamar(rr('/calculadora/observabilidade/regime-geral'), { metodo: 'POST', json: operacao }),
  calcularSimplesNacional: (operacao) =>
    chamar(sn('/calculadora/observabilidade/simples-nacional'), { metodo: 'POST', json: operacao }),
  gerarXmlNfe: (resultadoCalculo) =>
    chamar(rr('/calculadora/xml/generate?tipo=nfe'), { metodo: 'POST', json: resultadoCalculo }),
  gerarDanfse: (xml) => chamar(`${config.danfse}/api/danfse`, { metodo: 'POST', xml, binario: true }),
  dadosAbertos: (caminho) => chamar(rr(`/calculadora/dados-abertos${caminho}`)),
  atividadesSimples: (consulta) => chamar(sn(`/calculadora/simples-nacional/atividades${consulta}`)),
  versaoRegimeRegular: () => chamar(rr('/calculadora/dados-abertos/versao')),
  versaoSimplesNacional: () => chamar(sn('/versao')),
  saudeDanfse: () => chamar(`${config.danfse}/health/ready`),
};
