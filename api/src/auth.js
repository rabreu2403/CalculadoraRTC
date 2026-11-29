'use strict';

// Cadastro e acesso por usuário: nome, email e telefone; o email é confirmado com um código
// de 6 dígitos enviado por email. Depois disso a pessoa recebe uma sessão (cookie na web ou
// token "Authorization: Bearer" para quem usa a API) e só enxerga as próprias notas.

const crypto = require('node:crypto');
const express = require('express');
const { pool } = require('./repositorio');
const email = require('./email');

const COOKIE = 'sessao';
const VALIDADE_SESSAO_DIAS = 30;
const VALIDADE_CODIGO_MIN = 15;
const MAX_TENTATIVAS = 5;
const MAX_CODIGOS_POR_HORA = 5;
const INTERVALO_REENVIO_S = 60;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

class ErroAcesso extends Error {
  constructor(status, mensagem, extra) { super(mensagem); this.status = status; this.extra = extra; }
}

function validarCadastro(corpo) {
  const nome = String(corpo?.nome || '').trim();
  const mail = String(corpo?.email || '').trim().toLowerCase();
  const telefone = String(corpo?.telefone || '').trim();
  const erros = [];
  if (nome.length < 2 || nome.length > 120) erros.push('Informe o nome.');
  if (!EMAIL.test(mail) || mail.length > 200) erros.push('Informe um email válido.');
  const digitos = telefone.replace(/\D/g, '');
  if (digitos.length < 10 || digitos.length > 13) erros.push('Informe o telefone com DDD.');
  if (erros.length) throw new ErroAcesso(400, erros.join(' '), { erros });
  return { nome, email: mail, telefone };
}

async function buscarPorEmail(mail) {
  const { rows } = await pool.query('SELECT * FROM usuario WHERE lower(email)=lower($1)', [mail]);
  return rows[0] || null;
}

async function gerarEEnviarCodigo(usuario) {
  // A conta de teste usa um email fictício: nunca mandamos código para ele.
  if (usuario.email.toLowerCase() === USUARIO_TESTE.email) {
    throw new ErroAcesso(400, 'Este email é reservado para o usuário de teste.');
  }
  const { rows } = await pool.query(
    `SELECT count(*)::int AS hora,
            max(criado_em) AS ultimo
       FROM codigo_verificacao WHERE usuario_id=$1 AND criado_em > now() - interval '1 hour'`, [usuario.id]);
  const { hora, ultimo } = rows[0];
  if (ultimo && Date.now() - new Date(ultimo).getTime() < INTERVALO_REENVIO_S * 1000) {
    throw new ErroAcesso(429, 'Aguarde um minuto antes de pedir outro código.');
  }
  if (hora >= MAX_CODIGOS_POR_HORA) throw new ErroAcesso(429, 'Muitos códigos pedidos. Tente de novo em uma hora.');

  const codigo = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await pool.query(
    `INSERT INTO codigo_verificacao (usuario_id, codigo_hash, expira_em)
     VALUES ($1, $2, now() + make_interval(mins => $3))`, [usuario.id, sha256(`${usuario.id}:${codigo}`), VALIDADE_CODIGO_MIN]);
  try {
    return await email.enviarCodigo(usuario.email, usuario.nome, codigo);
  } catch (e) {
    console.error('Falha ao enviar email:', e.message);
    throw new ErroAcesso(e.semProvedor ? 503 : 502, e.semProvedor ? e.message : 'Não foi possível enviar o email agora. Tente novamente.');
  }
}

async function criarSessao(usuarioId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await pool.query(
    `INSERT INTO sessao (token_hash, usuario_id, expira_em) VALUES ($1, $2, now() + make_interval(days => $3))`,
    [sha256(token), usuarioId, VALIDADE_SESSAO_DIAS]);
  // limpeza oportunista
  pool.query('DELETE FROM sessao WHERE expira_em < now()').catch(() => {});
  return token;
}

function lerToken(req) {
  const [tipo, valor] = (req.headers.authorization || '').split(' ');
  if (tipo === 'Bearer' && valor) return valor.trim();
  const cookies = req.headers.cookie || '';
  for (const parte of cookies.split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
}

async function usuarioDaSessao(token) {
  if (!token || token.length > 200) return null;
  if (!testeAtivo()) {
    // Com o usuário de teste desligado, sessões abertas por ele deixam de valer na hora.
    const { rows } = await pool.query(
      `SELECT u.* FROM sessao s JOIN usuario u ON u.id = s.usuario_id
        WHERE s.token_hash=$1 AND s.expira_em > now() AND u.verificado_em IS NOT NULL AND lower(u.email) <> $2`,
      [sha256(token), USUARIO_TESTE.email]);
    return rows[0] || null;
  }
  const { rows } = await pool.query(
    `SELECT u.* FROM sessao s JOIN usuario u ON u.id = s.usuario_id
      WHERE s.token_hash=$1 AND s.expira_em > now() AND u.verificado_em IS NOT NULL`, [sha256(token)]);
  return rows[0] || null;
}

const publico = (u) => ({ id: u.id, nome: u.nome, email: u.email, telefone: u.telefone, verificadoEm: u.verificado_em });

function definirCookie(req, res, token) {
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/', maxAge: VALIDADE_SESSAO_DIAS * 86400e3,
  });
}

// ---------------------------------------------------------------- Usuário de teste
// Conta fixa para demonstrações, que entra com email e senha, sem código por email.
// Só funciona com o Secret USUARIO_TESTE_ATIVO=true; desligado por padrão.
// Os dados dela ficam isolados como os de qualquer usuário (mas todos que souberem a senha veem as mesmas notas).
const USUARIO_TESTE = {
  nome: 'Roberto Teste',
  email: '123@abc.com',
  senha: '123abc',
  telefone: '21980355333',
};
const testeAtivo = () => process.env.USUARIO_TESTE_ATIVO === 'true';

function senhaConfere(recebida, esperada) {
  const a = Buffer.from(sha256(String(recebida || '')));
  const b = Buffer.from(sha256(esperada));
  return crypto.timingSafeEqual(a, b);
}

async function garantirUsuarioTeste() {
  const t = USUARIO_TESTE;
  const { rows } = await pool.query(
    `INSERT INTO usuario (id, nome, email, telefone, verificado_em) VALUES ($1,$2,$3,$4, now())
     ON CONFLICT (lower(email)) DO UPDATE SET nome=EXCLUDED.nome, telefone=EXCLUDED.telefone,
       verificado_em=coalesce(usuario.verificado_em, now())
     RETURNING *`, [crypto.randomUUID(), t.nome, t.email, t.telefone]);
  return rows[0];
}

// ---------------------------------------------------------------- Rotas

const rotas = express.Router();
const rota = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Cadastro: cria a conta (ou atualiza nome/telefone se o email ainda não foi confirmado) e envia o código. */
rotas.post('/cadastro', rota(async (req, res) => {
  const dados = validarCadastro(req.body);
  let u = await buscarPorEmail(dados.email);
  if (!u) {
    const { rows } = await pool.query(
      `INSERT INTO usuario (id, nome, email, telefone) VALUES ($1,$2,$3,$4)
       ON CONFLICT (lower(email)) DO NOTHING RETURNING *`, [crypto.randomUUID(), dados.nome, dados.email, dados.telefone]);
    u = rows[0] || await buscarPorEmail(dados.email);
  } else if (!u.verificado_em) {
    const { rows } = await pool.query('UPDATE usuario SET nome=$2, telefone=$3 WHERE id=$1 RETURNING *', [u.id, dados.nome, dados.telefone]);
    u = rows[0];
  }
  const envio = await gerarEEnviarCodigo(u);
  res.status(202).json({ mensagem: `Enviamos um código para ${u.email}.`, email: u.email, ...envio });
}));

/** Acesso de quem já tem conta: envia um novo código para o email. */
rotas.post('/entrar', rota(async (req, res) => {
  const mail = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL.test(mail)) throw new ErroAcesso(400, 'Informe um email válido.');
  const u = await buscarPorEmail(mail);
  if (!u) throw new ErroAcesso(404, 'Não encontramos esse email. Faça o cadastro primeiro.', { cadastrar: true });
  const envio = await gerarEEnviarCodigo(u);
  res.status(202).json({ mensagem: `Enviamos um código para ${u.email}.`, email: u.email, ...envio });
}));

/** Confere o código, confirma o email e abre a sessão. */
rotas.post('/verificar', rota(async (req, res) => {
  const mail = String(req.body?.email || '').trim().toLowerCase();
  const codigo = String(req.body?.codigo || '').replace(/\D/g, '');
  const u = EMAIL.test(mail) ? await buscarPorEmail(mail) : null;
  if (!u || codigo.length !== 6) throw new ErroAcesso(400, 'Código inválido.');
  const { rows } = await pool.query(
    `SELECT * FROM codigo_verificacao WHERE usuario_id=$1 AND usado_em IS NULL AND expira_em > now()
      ORDER BY criado_em DESC LIMIT 1`, [u.id]);
  const c = rows[0];
  if (!c || c.tentativas >= MAX_TENTATIVAS) throw new ErroAcesso(400, 'Código expirado. Peça um novo.');
  const esperado = Buffer.from(c.codigo_hash);
  const recebido = Buffer.from(sha256(`${u.id}:${codigo}`));
  if (!crypto.timingSafeEqual(esperado, recebido)) {
    await pool.query('UPDATE codigo_verificacao SET tentativas = tentativas + 1 WHERE id=$1', [c.id]);
    const restam = MAX_TENTATIVAS - c.tentativas - 1;
    throw new ErroAcesso(400, restam > 0 ? `Código incorreto. Restam ${restam} tentativa(s).` : 'Código incorreto. Peça um novo.');
  }
  await pool.query('UPDATE codigo_verificacao SET usado_em=now() WHERE id=$1', [c.id]);
  const { rows: [ativo] } = await pool.query(
    'UPDATE usuario SET verificado_em = coalesce(verificado_em, now()), ultimo_acesso=now() WHERE id=$1 RETURNING *', [u.id]);
  const token = await criarSessao(u.id);
  definirCookie(req, res, token);
  res.json({ usuario: publico(ativo), token, expiraEmDias: VALIDADE_SESSAO_DIAS });
}));

/** O que a tela de acesso deve mostrar. */
rotas.get('/config', (req, res) => res.json({ usuarioTeste: testeAtivo() }));

/** Entrada com senha, aceita somente para o usuário de teste quando USUARIO_TESTE_ATIVO=true. */
rotas.post('/entrar-senha', rota(async (req, res) => {
  const mail = String(req.body?.email || '').trim().toLowerCase();
  const ok = testeAtivo() && mail === USUARIO_TESTE.email && senhaConfere(req.body?.senha, USUARIO_TESTE.senha);
  if (!ok) throw new ErroAcesso(401, testeAtivo() ? 'Email ou senha incorretos.' : 'Entrada com senha desativada. Use o código por email.');
  const u = await garantirUsuarioTeste();
  await pool.query('UPDATE usuario SET ultimo_acesso=now() WHERE id=$1', [u.id]);
  const token = await criarSessao(u.id);
  definirCookie(req, res, token);
  res.json({ usuario: publico(u), token, expiraEmDias: VALIDADE_SESSAO_DIAS });
}));

rotas.post('/sair', rota(async (req, res) => {
  const token = lerToken(req);
  if (token) await pool.query('DELETE FROM sessao WHERE token_hash=$1', [sha256(token)]);
  res.clearCookie(COOKIE, { path: '/' });
  res.status(204).end();
}));

rotas.get('/eu', rota(async (req, res) => {
  const u = await usuarioDaSessao(lerToken(req));
  if (!u) return res.status(401).json({ erro: 'Faça login para continuar.' });
  res.json(publico(u));
}));

// ---------------------------------------------------------------- Middleware

/** Exige sessão válida e coloca o usuário em req.usuario. */
function exigirLogin(req, res, next) {
  usuarioDaSessao(lerToken(req))
    .then((u) => {
      if (!u) return res.status(401).json({ erro: 'Faça login para continuar.' });
      req.usuario = u;
      next();
    })
    .catch(next);
}

module.exports = { rotas, exigirLogin, ErroAcesso };
