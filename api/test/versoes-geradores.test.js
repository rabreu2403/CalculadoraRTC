'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { versaoDanfse } = require('../src/danfse-versao');
const danfe = require('../src/danfe');

const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'danfse-'));

test('DANFSe: lê a versão da Receita, o commit e a dependência atualizada', () => {
  const dir = pasta();
  fs.writeFileSync(path.join(dir, 'danfse-service'), '');
  fs.writeFileSync(path.join(dir, 'VERSAO'), 'calculadora-rtc-gerador-danfse@8d79e6b2f7fad6375340afcb51c85ed370c64a14 +github.com/labstack/echo/v5@v5.4.7\n');
  fs.writeFileSync(path.join(dir, 'VERSAO_RECEITA'), '1.0.0\n');
  const v = versaoDanfse(dir, { online: true });
  assert.deepStrictEqual(v, {
    instalado: true, online: true, versao: '1.0.0',
    commit: '8d79e6b2f7fad6375340afcb51c85ed370c64a14', dependenciasAtualizadas: 'github.com/labstack/echo/v5@v5.4.7',
  });
});

test('DANFSe: sem pasta e fora do ar é "não instalado"', () => {
  const v = versaoDanfse(path.join(os.tmpdir(), 'nao-existe-danfse'), { online: false });
  assert.strictEqual(v.instalado, false);
  assert.strictEqual(v.versao, null);
});

test('DANFSe no Docker: sem pasta local, usa o commit do agente e o health check', () => {
  const v = versaoDanfse(path.join(os.tmpdir(), 'nao-existe-danfse'), { online: true, refImplantada: 'abc1234' });
  assert.strictEqual(v.instalado, true);
  assert.strictEqual(v.commit, 'abc1234');
});

test('DANFE (sped-da): versão vem do installed.json do composer, ou null se não instalada', async () => {
  const v = await danfe.versao();
  const instalado = fs.existsSync(path.join(__dirname, '..', 'danfe', 'vendor', 'composer', 'installed.json'));
  if (instalado) assert.match(v.spedDa, /^\d+\.\d+\.\d+/);
  else assert.strictEqual(v.spedDa, null);
  assert.ok(v.php === null || /^\d+\.\d+/.test(v.php));
});
