'use strict';

// Senhas e links de "Esqueci minha senha" (mesmas regras do licitaOK).
// - Senha guardada com scrypt (sal aleatório), comparada em tempo constante.
// - Link = "<id>.<verificador>": 32 bytes aleatórios, só o SHA-256 vai para o banco;
//   vale 30 minutos e uma única vez, e pedir de novo invalida os links anteriores.

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const VALIDADE_LINK_MIN = 30;
const N = 16384;
const R = 8;
const P = 1;
const TAM = 64;

async function gerarHash(senha) {
  const sal = crypto.randomBytes(16);
  const h = await scrypt(String(senha), sal, TAM, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${sal.toString('base64')}$${h.toString('base64')}`;
}

// Hash usado quando o usuário não existe ou não tem senha, para o tempo de resposta não revelar isso.
let hashFicticio;
async function confere(senha, hashSalvo) {
  if (!hashFicticio) hashFicticio = await gerarHash(crypto.randomBytes(12).toString('hex'));
  const partes = String(hashSalvo || hashFicticio).split('$');
  if (partes.length !== 6 || partes[0] !== 'scrypt') return false;
  const [, n, r, p, sal, h] = partes;
  const esperado = Buffer.from(h, 'base64');
  const calc = await scrypt(String(senha || ''), Buffer.from(sal, 'base64'), esperado.length,
    { N: Number(n), r: Number(r), p: Number(p) });
  return Boolean(hashSalvo) && crypto.timingSafeEqual(calc, esperado);
}

/** Regras de senha forte. Devolve a mensagem de erro ou null. */
function erroSenha(senha, email = '') {
  const s = String(senha || '');
  if (s.length < 10) return 'A senha deve ter pelo menos 10 caracteres.';
  if (Buffer.byteLength(s) > 128) return 'A senha é longa demais (máximo de 128 bytes).';
  const tipos = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(s)).length;
  if (tipos < 3) return 'Use pelo menos 3 destes: letra minúscula, letra maiúscula, número e símbolo.';
  if (/^(.)\1+$/.test(s)) return 'A senha não pode ser um caractere repetido.';
  const local = String(email).split('@')[0].toLowerCase();
  if (local.length >= 4 && s.toLowerCase().includes(local)) return 'A senha não pode conter o seu email.';
  return null;
}

const hashVerificador = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

function novoVerificador() {
  const verificador = crypto.randomBytes(32).toString('base64url');
  return { verificador, hash: hashVerificador(verificador) };
}

/** "123.abc…" → { id: '123', verificador } ou null se o formato for inválido. */
function lerLink(t) {
  const m = /^(\d{1,15})\.([A-Za-z0-9_-]{43})$/.exec(String(t || ''));
  return m ? { id: m[1], verificador: m[2] } : null;
}

function verificadorConfere(verificador, hashSalvo) {
  const a = Buffer.from(hashVerificador(verificador), 'hex');
  const b = Buffer.from(String(hashSalvo || ''), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Limite de pedidos em memória, em janelas de tempo. Devolve true enquanto ainda é permitido. */
function limitador(max, janelaMs) {
  const mapa = new Map();
  return (chave) => {
    const agora = Date.now();
    if (mapa.size > 10000) {
      for (const [k, t] of mapa) if (agora - t.desde > janelaMs) mapa.delete(k);
    }
    const t = mapa.get(chave) || { n: 0, desde: agora };
    if (agora - t.desde > janelaMs) { t.n = 0; t.desde = agora; }
    t.n += 1;
    mapa.set(chave, t);
    return t.n <= max;
  };
}

module.exports = {
  VALIDADE_LINK_MIN, gerarHash, confere, erroSenha, novoVerificador, lerLink, verificadorConfere, limitador,
};
