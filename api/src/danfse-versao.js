'use strict';

// Versão do gerador oficial de DANFSe da Receita Federal (calculadora-rtc-gerador-danfse), lida em
// tempo de execução. O serviço não tem rota de versão, então lemos o que o replit/construir.sh grava
// ao compilar: VERSAO ("calculadora-rtc-gerador-danfse@<commit>[ +dependências atualizadas]") e
// VERSAO_RECEITA (o arquivo VERSION do repositório, ex.: "1.0.0").

const fs = require('node:fs');
const path = require('node:path');

const ler = (arquivo) => { try { return fs.readFileSync(arquivo, 'utf8').trim() || null; } catch { return null; } };

/**
 * @param {string} dir pasta do gerador compilado
 * @param {{ online?: boolean, refImplantada?: string|null }} extra
 *   online: o serviço respondeu ao health check; refImplantada: commit informado pelo agente de atualização (Docker)
 */
function versaoDanfse(dir, { online = false, refImplantada = null } = {}) {
  const marca = ler(path.join(dir, 'VERSAO'));
  const release = ler(path.join(dir, 'VERSAO_RECEITA'));
  const binario = fs.existsSync(path.join(dir, 'danfse-service'));
  let commit = refImplantada || null;
  let dependenciasAtualizadas = null;
  const m = marca && marca.match(/@([0-9a-f]{7,40})(?:\s*\+(.+))?$/i);
  if (m) {
    commit = m[1];
    dependenciasAtualizadas = m[2] ? m[2].trim() : null;
  }
  return {
    instalado: binario || online,
    online,
    versao: release,
    commit,
    dependenciasAtualizadas,
  };
}

module.exports = { versaoDanfse };
