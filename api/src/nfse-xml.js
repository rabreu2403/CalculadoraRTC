'use strict';

// Monta um XML de NFS-e (padrão nacional, elemento raiz <NFSe>) a partir de uma
// nota simulada de serviço, para gerar o DANFSe no gerador oficial da Receita.
//
// A NFS-e nacional descreve UM serviço por documento. Como o simulador aceita N
// itens, o XML usa o cNBS e a classificação do primeiro item, lista todos os itens
// em <infoCompl><gItemPed> e traz os totais de CBS/IBS de todos os itens.
// O documento sai como ambiente de homologação (tpAmb=2): não tem validade fiscal.

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const tag = (nome, valor) => (valor === undefined || valor === null || valor === '' ? '' : `<${nome}>${esc(valor)}</${nome}>`);
const d2 = (v) => Number(v || 0).toFixed(2);
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

function dataHoraBrasilia(valor) {
  const d = valor ? new Date(valor) : new Date();
  const local = new Date(d.getTime() - 3 * 3600 * 1000);
  return `${local.toISOString().slice(0, 19)}-03:00`;
}

function documento(prefixoTag, valor) {
  const dig = soDigitos(valor);
  if (dig.length === 14) return tag('CNPJ', dig);
  if (dig.length === 11) return tag('CPF', dig);
  return '';
}

function gerarXmlNfse(nota, nomeMunicipio = '') {
  const t = nota.totais || {};
  const primeiro = nota.itens[0] || {};
  const emit = nota.emitente || {};
  const dest = nota.destinatario || {};
  const numero = String(nota.numero || 1);
  const cMun = String(nota.municipio);
  const dhEmi = dataHoraBrasilia(nota.dataFatoGerador);
  const dCompet = dhEmi.slice(0, 10);
  const idDps = `DPS${cMun}2${soDigitos(emit.cnpj || emit.cpf || '').padStart(14, '0')}${'00900'}${numero.padStart(15, '0')}`;
  const idNfse = `NFS${cMun}${cMun}2${soDigitos(emit.cnpj || emit.cpf || '').padStart(14, '0')}${numero.padStart(13, '0')}${dCompet.replace(/-/g, '').slice(2, 6)}${'0'.repeat(9)}`;
  const simples = nota.regime === 'simples';

  const descricao = nota.itens.length === 1
    ? primeiro.descricao
    : `Serviços conforme ${nota.itens.length} itens discriminados abaixo`;
  const itensPed = nota.itens.map((it) =>
    `<gItemPed>${tag('xItemPed', `${it.numero}) ${it.descricao} | NBS ${it.nbs || '-'} | cClassTrib ${it.cClassTrib} | `
      + `${it.quantidade} x ${d2(it.valorUnitario)} = ${d2(it.valorItem ?? it.baseCalculo)} | Base IBS/CBS ${d2(it.baseCalculo)} | `
      + `CBS ${d2(it.tributos?.cbs)} IBS ${d2(it.tributos?.ibs)}${Number(it.tributos?.iss) > 0 ? ` ISS ${d2(it.tributos.iss)}` : ''}`)}</gItemPed>`).join('');

  const pCbs = primeiro.grupoOficial?.IBSCBS?.gIBSCBS?.gCBS?.pCBS ?? nota.aliquotas?.cbs ?? null;
  const pIbsUf = primeiro.grupoOficial?.IBSCBS?.gIBSCBS?.gIBSUF?.pIBSUF ?? nota.aliquotas?.ibsUf ?? null;
  const pIbsMun = primeiro.grupoOficial?.IBSCBS?.gIBSCBS?.gIBSMun?.pIBSMun ?? nota.aliquotas?.ibsMun ?? null;

  const vServ = t.valorBruto ?? t.baseCalculo;
  const valorLiquido = Number(t.valorItens ?? t.baseCalculo ?? 0); // ISS "por dentro" e não retido
  const vTotNF = d2(valorLiquido);
  const vIss = Number(t.iss || 0);
  // Alíquota do ISS: a do primeiro item com ISS (a NFS-e nacional tem uma só); a reduzida pela transição.
  const comIss = nota.itens.find((it) => Number(it.tributos?.iss || 0) > 0);
  const pIss = comIss ? Number(comIss.aliquotaEfetiva ?? comIss.aliquotaIss ?? 0).toFixed(2) : null;

  return `<?xml version="1.0" encoding="UTF-8"?>
<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">
<infNFSe Id="${esc(idNfse)}">
${tag('xLocEmi', nomeMunicipio)}
${tag('xLocPrestacao', nomeMunicipio)}
${tag('nNFSe', numero)}
${tag('cLocIncid', cMun)}
${tag('xLocIncid', nomeMunicipio)}
${tag('xTribNac', 'Simulação - Reforma Tributária (CBS/IBS)')}
${tag('verAplic', 'simulador-nf 1.0')}
${tag('ambGer', '2')}
${tag('tpEmis', '1')}
${tag('procEmi', '1')}
${tag('cStat', '100')}
${tag('dhProc', dataHoraBrasilia(nota.criadaEm))}
${tag('nDFSe', numero)}
<emit>
${documento('emit', emit.cnpj || emit.cpf)}
${tag('IM', emit.im)}
${tag('xNome', emit.nome || 'EMITENTE NÃO INFORMADO (SIMULAÇÃO)')}
${tag('xFant', emit.fantasia)}
<enderNac>
${tag('xLgr', emit.logradouro || 'Não informado')}
${tag('nro', emit.numero || 'S/N')}
${tag('xBairro', emit.bairro || 'Não informado')}
${tag('cMun', cMun)}
${tag('xMun', nomeMunicipio)}
${tag('UF', nota.uf)}
${tag('CEP', soDigitos(emit.cep) || '00000000')}
</enderNac>
${tag('fone', soDigitos(emit.fone))}
${tag('email', emit.email)}
</emit>
<valores>
${tag('vBC', d2(valorLiquido))}
${vIss > 0 ? tag('pAliqAplic', pIss) : ''}
${vIss > 0 ? tag('vISSQN', d2(vIss)) : ''}
${tag('vLiq', d2(valorLiquido))}
</valores>
<IBSCBS>
${tag('cLocalidadeIncid', cMun)}
${tag('xLocalidadeIncid', nomeMunicipio)}
${tag('uf', nota.uf)}
<valores>
${tag('vBC', d2(t.baseCalculo))}
<uf>${tag('pIBSUF', pIbsUf)}</uf>
<mun>${tag('pIBSMun', pIbsMun)}</mun>
<fed>${tag('pCBS', pCbs)}</fed>
</valores>
<totCIBS>
${tag('vTotNF', vTotNF)}
<gIBS>
${tag('vIBSTot', d2(t.ibs))}
<gIBSUFTot>${tag('vIBSUF', d2(t.ibsUf))}</gIBSUFTot>
<gIBSMunTot>${tag('vIBSMun', d2(t.ibsMun))}</gIBSMunTot>
</gIBS>
<gCBS>${tag('vCBS', d2(t.cbs))}</gCBS>
</totCIBS>
</IBSCBS>
<DPS versao="1.01">
<infDPS Id="${esc(idDps)}">
${tag('tpAmb', '2')}
${tag('dhEmi', dhEmi)}
${tag('verAplic', 'simulador-nf 1.0')}
${tag('serie', '900')}
${tag('nDPS', numero)}
${tag('dCompet', dCompet)}
${tag('tpEmit', '1')}
${tag('cLocEmi', cMun)}
<prest>
${documento('prest', emit.cnpj || emit.cpf)}
<regTrib>
${tag('opSimpNac', simples ? '3' : '1')}
${simples ? tag('regApTribSN', '1') : ''}
${tag('regEspTrib', '0')}
</regTrib>
</prest>
${dest.nome || dest.cpfCnpj ? `<toma>
${documento('toma', dest.cpfCnpj)}
${tag('xNome', dest.nome || 'Não informado')}
${tag('email', dest.email)}
</toma>` : ''}
<serv>
<locPrest>${tag('cLocPrestacao', cMun)}</locPrest>
<cServ>
${tag('cTribNac', primeiro.cTribNac || '000000')}
${tag('xDescServ', descricao)}
${tag('cNBS', primeiro.nbs)}
</cServ>
<infoCompl>
${tag('xInfComp', [nota.observacoes, 'Documento gerado por simulador, sem validade fiscal.'].filter(Boolean).join(' '))}
${itensPed}
</infoCompl>
</serv>
<valores>
<vServPrest>${tag('vServ', d2(vServ))}</vServPrest>
${Number(t.desconto) > 0 ? `<vDescCondIncond>${tag('vDescIncond', d2(t.desconto))}</vDescCondIncond>` : ''}
<trib>
<tribMun>${tag('tribISSQN', '1')}${vIss > 0 ? tag('pAliq', pIss) : ''}${tag('tpRetISSQN', '1')}</tribMun>
<totTrib><vTotTrib>${tag('vTotTribFed', d2(t.cbs))}${tag('vTotTribEst', d2(t.ibsUf))}${tag('vTotTribMun', d2(Number(t.ibsMun || 0) + vIss))}</vTotTrib></totTrib>
</trib>
</valores>
<IBSCBS>
${tag('finNFSe', '0')}
${tag('cIndOp', primeiro.cIndOp || '')}
<valores><trib><gIBSCBS>
${tag('CST', primeiro.cst || String(primeiro.cClassTrib || '').slice(0, 3))}
${tag('cClassTrib', primeiro.cClassTrib)}
</gIBSCBS></trib></valores>
</IBSCBS>
</infDPS>
</DPS>
</infNFSe>
</NFSe>
`.replace(/\n\n+/g, '\n');
}

module.exports = { gerarXmlNfse };
