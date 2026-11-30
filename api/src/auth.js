'use strict';

// Cadastro e acesso por usuário: nome, email, telefone e senha; o email é confirmado com um
// código de 6 dígitos enviado por email. Depois a pessoa entra com email e senha e recebe uma
// sessão (cookie da tela; não há acesso externo por API nem chaves de API); só enxerga as próprias notas.
// "Esqueci minha senha" manda um link por email, como no licitaOK (ver src/senha.js).

const crypto = require('node:crypto');
const express = require('express');
const { pool } = require('./repositorio');
const email = require('./email');
const senhas = require('./senha');
const limpeza = require('./limpeza');
const uso = require('./uso');
const { empresaDoEmail, compararUsuarios } = require('./empresa');

// Termo de uso aceito no cadastro. O texto está em public/termo-de-uso.html (meta "termo-versao");
// ao mudar o texto, aumente a versão lá e aqui. O cadastro só passa com a versão atual.
const TERMO_VERSAO = '2.0';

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
  const senha = String(corpo?.senha || '');
  const erroSenha = senhas.erroSenha(senha, mail);
  if (erroSenha) erros.push(erroSenha);
  else if (corpo?.senha2 !== undefined && senha !== corpo.senha2) erros.push('As senhas não conferem.');
  if (corpo?.aceiteTermo !== true) erros.push('Para criar a conta, leia e aceite o termo de uso.');
  else if (corpo?.termoVersao !== TERMO_VERSAO) {
    erros.push('O termo de uso foi atualizado. Recarregue a página e leia a nova versão antes de aceitar.');
  }
  if (erros.length) throw new ErroAcesso(400, erros.join(' '), { erros });
  return { nome, email: mail, telefone, senha };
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

/** A sessão vem só do cookie da tela: não aceitamos mais Authorization: Bearer nem X-API-Key. */
function lerToken(req) {
  const cookies = req.headers.cookie || '';
  for (const parte of cookies.split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
}

// ---------------------------------------------------------------- Administrador

/**
 * Administradores: veem as notas de todos e o painel de usuários. Definidos no Secret ADMIN_EMAIL,
 * um ou vários emails separados por vírgula, ponto e vírgula ou espaço. Sem o Secret (ou vazio),
 * vale o padrão roberto.abreu@blendit.com, para nunca ficar sem administrador.
 * A conta precisa estar com o email confirmado.
 */
const ADMIN_PADRAO = 'roberto.abreu@blendit.com';
function emailsAdmin(valor = process.env.ADMIN_EMAIL) {
  const lista = String(valor || '').split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter((e) => EMAIL.test(e));
  return lista.length ? lista : [ADMIN_PADRAO];
}
const ehAdmin = (u) => Boolean(u?.verificado_em) && emailsAdmin().includes(String(u.email).toLowerCase());

/** Usuário da sessão da tela, com .admin. */
async function autenticar(token) {
  const u = await usuarioDaSessao(token);
  if (!u) return null;
  u.admin = ehAdmin(u);
  return u;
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

const publico = (u) => ({
  id: u.id, nome: u.nome, email: u.email, telefone: u.telefone, verificadoEm: u.verificado_em, admin: ehAdmin(u),
});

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

/** Cadastro: cria a conta (ou refaz o cadastro se o email ainda não foi confirmado) e envia o código. */
rotas.post('/cadastro', rota(async (req, res) => {
  const dados = validarCadastro(req.body);
  if (dados.email === USUARIO_TESTE.email) throw new ErroAcesso(400, 'Este email é reservado para o usuário de teste.');
  let u = await buscarPorEmail(dados.email);
  if (u?.verificado_em) {
    throw new ErroAcesso(409, 'Este email já tem conta. Entre com a sua senha ou use "Esqueci minha senha".', { entrar: true });
  }
  const hash = await senhas.gerarHash(dados.senha);
  if (!u) {
    const { rows } = await pool.query(
      `INSERT INTO usuario (id, nome, email, telefone, senha_hash, termo_aceito_em, termo_versao, termo_ip)
       VALUES ($1,$2,$3,$4,$5, now(), $6, $7)
       ON CONFLICT (lower(email)) DO NOTHING RETURNING *`,
      [crypto.randomUUID(), dados.nome, dados.email, dados.telefone, hash, TERMO_VERSAO, req.ip || null]);
    u = rows[0] || await buscarPorEmail(dados.email);
  } else {
    const { rows } = await pool.query(
      `UPDATE usuario SET nome=$2, telefone=$3, senha_hash=$4, termo_aceito_em=now(), termo_versao=$5, termo_ip=$6
        WHERE id=$1 RETURNING *`, [u.id, dados.nome, dados.telefone, hash, TERMO_VERSAO, req.ip || null]);
    u = rows[0];
  }
  const envio = await gerarEEnviarCodigo(u);
  res.status(202).json({ mensagem: `Enviamos um código para ${u.email}.`, email: u.email, ...envio });
}));

/** Reenvia o código de confirmação para quem ainda não confirmou o email. */
rotas.post('/entrar', rota(async (req, res) => {
  const mail = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL.test(mail)) throw new ErroAcesso(400, 'Informe um email válido.');
  const u = await buscarPorEmail(mail);
  if (!u) throw new ErroAcesso(404, 'Não encontramos esse email. Faça o cadastro primeiro.', { cadastrar: true });
  if (u.verificado_em) throw new ErroAcesso(400, 'Este email já foi confirmado. Entre com a sua senha.', { entrar: true });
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
    `UPDATE usuario SET verificado_em = coalesce(verificado_em, now()), ultimo_acesso=now(), ultima_atividade=now(),
            total_logins = total_logins + 1 WHERE id=$1 RETURNING *`, [u.id]);
  const token = await criarSessao(u.id);
  definirCookie(req, res, token);
  res.json({ usuario: publico(ativo), expiraEmDias: VALIDADE_SESSAO_DIAS });
}));

/** O que a tela de acesso deve mostrar. */
rotas.get('/config', (req, res) => res.json({ usuarioTeste: testeAtivo() }));

// Limites (em memória, como no licitaOK)
const loginPorIp = senhas.limitador(30, 15 * 60e3);
const loginPorEmail = senhas.limitador(10, 15 * 60e3);
const esqueciPorIp = senhas.limitador(20, 60 * 60e3);
const esqueciPorEmail = senhas.limitador(3, 60 * 60e3);
const novaSenhaPorIp = senhas.limitador(30, 15 * 60e3);

/** Entrada com email e senha. */
async function entrarComSenha(req, res) {
  const mail = String(req.body?.email || '').trim().toLowerCase().slice(0, 200);
  const senha = String(req.body?.senha || '');
  if (!loginPorIp(req.ip) || !loginPorEmail(mail)) throw new ErroAcesso(429, 'Muitas tentativas. Aguarde 15 minutos.');
  let u;
  if (mail === USUARIO_TESTE.email) {
    if (!testeAtivo() || !senhaConfere(senha, USUARIO_TESTE.senha)) throw new ErroAcesso(401, 'Email ou senha inválidos.');
    u = await garantirUsuarioTeste();
  } else {
    u = EMAIL.test(mail) ? await buscarPorEmail(mail) : null;
    const ok = await senhas.confere(senha, u?.senha_hash);
    if (!u || !ok) throw new ErroAcesso(401, 'Email ou senha inválidos.');
    if (!u.verificado_em) {
      const envio = await gerarEEnviarCodigo(u).catch((e) => (e.status === 429 ? {} : Promise.reject(e)));
      throw new ErroAcesso(403, `Confirme o seu email: enviamos um código para ${u.email}.`, { verificar: true, email: u.email, ...envio });
    }
  }
  await pool.query('UPDATE usuario SET ultimo_acesso=now(), ultima_atividade=now(), total_logins = total_logins + 1 WHERE id=$1', [u.id]);
  const token = await criarSessao(u.id);
  definirCookie(req, res, token);
  res.json({ usuario: publico(u), expiraEmDias: VALIDADE_SESSAO_DIAS });
}
rotas.post('/login', rota(entrarComSenha));
rotas.post('/entrar-senha', rota(entrarComSenha)); // nome antigo, mantido para quem já usa

/** Endereço público do app para montar o link do email. */
function enderecoApp(req) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  const replit = String(process.env.REPLIT_DOMAINS || '').split(',')[0].trim();
  if (replit) return `https://${replit}`;
  return `${req.protocol}://${req.get('host')}`;
}

/** "Esqueci minha senha": a resposta é sempre a mesma, exista ou não a conta. */
rotas.post('/esqueci', rota(async (req, res) => {
  const mail = String(req.body?.email || '').trim().toLowerCase().slice(0, 200);
  if (!esqueciPorIp(req.ip)) throw new ErroAcesso(429, 'Muitas solicitações deste computador. Tente de novo em uma hora.');
  if (EMAIL.test(mail) && esqueciPorEmail(mail)) {
    // O trabalho (banco + email) segue em segundo plano para o tempo de resposta não variar.
    pedirNovaSenha(mail, req.ip, enderecoApp(req)).catch((e) => console.error('[nova senha]', e.message));
  }
  res.status(202).json({ mensagem: 'Se o email estiver cadastrado, enviaremos em instantes um link para criar uma nova senha. Confira também a caixa de spam.' });
}));

async function pedirNovaSenha(mail, ip, base) {
  await pool.query("DELETE FROM senha_reset WHERE criado_em < now() - interval '2 days'");
  const u = await buscarPorEmail(mail);
  if (!u || mail === USUARIO_TESTE.email) return;
  const { verificador, hash } = senhas.novoVerificador();
  const cliente = await pool.connect();
  let id;
  try {
    await cliente.query('BEGIN');
    await cliente.query('UPDATE senha_reset SET usado_em=now() WHERE usuario_id=$1 AND usado_em IS NULL', [u.id]);
    const { rows: [r] } = await cliente.query(
      `INSERT INTO senha_reset (usuario_id, token_hash, expira_em, ip)
       VALUES ($1, $2, now() + make_interval(mins => $3), $4) RETURNING id`, [u.id, hash, senhas.VALIDADE_LINK_MIN, ip]);
    await cliente.query('COMMIT');
    id = r.id;
  } catch (e) {
    await cliente.query('ROLLBACK');
    throw e;
  } finally {
    cliente.release();
  }
  await email.enviarLinkSenha(u.email, u.nome, `${base}/nova-senha.html?t=${id}.${verificador}`, senhas.VALIDADE_LINK_MIN);
}

/** Confere o link: devolve a linha de senha_reset + email do usuário, ou null. */
async function buscarLink(t) {
  const l = senhas.lerLink(t);
  if (!l) return null;
  const { rows: [r] } = await pool.query(
    `SELECT r.id, r.usuario_id, r.token_hash, r.usado_em, r.expira_em > now() AS valido, u.email
       FROM senha_reset r JOIN usuario u ON u.id = r.usuario_id WHERE r.id = $1`, [l.id]);
  // Compara sempre (com um hash qualquer quando não existe) para o tempo não revelar se o id existe.
  const ok = senhas.verificadorConfere(l.verificador, r ? r.token_hash : '0'.repeat(64));
  if (!r || !ok || r.usado_em || !r.valido) return null;
  return r;
}

const LINK_INVALIDO = 'Este link é inválido, já foi usado ou expirou. Peça um novo em "Esqueci minha senha".';

rotas.get('/nova-senha', rota(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const r = await buscarLink(req.query.t);
  if (!r) throw new ErroAcesso(400, LINK_INVALIDO);
  res.json({ email: r.email });
}));

/** Define a nova senha pelo link: uso único, encerra todas as sessões abertas do usuário. */
rotas.post('/nova-senha', rota(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!novaSenhaPorIp(req.ip)) throw new ErroAcesso(429, 'Muitas tentativas. Aguarde 15 minutos.');
  const r = await buscarLink(req.body?.t);
  if (!r) throw new ErroAcesso(400, LINK_INVALIDO);
  const nova = String(req.body?.nova || '');
  const erro = senhas.erroSenha(nova, r.email) || (nova !== req.body?.nova2 ? 'As senhas não conferem.' : null);
  if (erro) throw new ErroAcesso(400, erro);
  const hash = await senhas.gerarHash(nova);
  const cliente = await pool.connect();
  let usou = false;
  try {
    await cliente.query('BEGIN');
    // Uso único: só um pedido consegue marcar o link como usado.
    const { rowCount } = await cliente.query(
      'UPDATE senha_reset SET usado_em=now() WHERE id=$1 AND usado_em IS NULL AND expira_em > now()', [r.id]);
    if (rowCount) {
      await cliente.query('UPDATE senha_reset SET usado_em=now() WHERE usuario_id=$1 AND usado_em IS NULL', [r.usuario_id]);
      // Abrir o link do email também confirma o email.
      await cliente.query('UPDATE usuario SET senha_hash=$2, verificado_em=coalesce(verificado_em, now()) WHERE id=$1', [r.usuario_id, hash]);
      await cliente.query('DELETE FROM sessao WHERE usuario_id=$1', [r.usuario_id]);
      usou = true;
    }
    await cliente.query('COMMIT');
  } catch (e) {
    await cliente.query('ROLLBACK');
    throw e;
  } finally {
    cliente.release();
  }
  if (!usou) throw new ErroAcesso(400, LINK_INVALIDO);
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ mensagem: 'Senha criada. Entre com a nova senha. Por segurança, as sessões abertas em outros aparelhos foram encerradas.', email: r.email });
}));

rotas.post('/sair', rota(async (req, res) => {
  const token = lerToken(req);
  let apagadas = 0;
  if (token) {
    // Quem ligou "apagar ao sair" tem as notas apagadas aqui, antes de encerrar a sessão.
    const u = await usuarioDaSessao(token);
    if (u?.apagar_ao_sair) apagadas = await limpeza.apagarDadosDoUsuario(u.id);
    await pool.query('DELETE FROM sessao WHERE token_hash=$1', [sha256(token)]);
  }
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ notasApagadas: apagadas });
}));

rotas.get('/eu', rota(async (req, res) => {
  const u = await autenticar(lerToken(req));
  if (!u) return res.status(401).json({ erro: 'Faça login para continuar.' });
  res.json(publico(u));
}));

// ---------------------------------------------------------------- Middleware

/** Exige sessão válida e coloca o usuário em req.usuario. */
function exigirLogin(req, res, next) {
  autenticar(lerToken(req))
    .then((u) => {
      if (!u) return res.status(401).json({ erro: 'Faça login para continuar.' });
      req.usuario = u;
      uso.marcarAtividade(u.id);
      next();
    })
    .catch(next);
}

// ---------------------------------------------------------------- Regras para apagar os dados

const rotasConta = express.Router();
const regrasParaApi = (u) => ({
  diaria: Boolean(u.apagar_diariamente), horarioDiario: '23:59', fuso: 'America/Sao_Paulo',
  aoSair: Boolean(u.apagar_ao_sair), ultimaExclusao: u.dados_apagados_em,
});
const apagarPorIp = senhas.limitador(10, 15 * 60e3);

rotasConta.get('/limpeza', rota(async (req, res) => res.json(regrasParaApi(req.usuario))));

rotasConta.put('/limpeza', rota(async (req, res) => {
  const b = req.body || {};
  const { rows: [u] } = await pool.query(
    `UPDATE usuario SET apagar_diariamente = coalesce($2, apagar_diariamente), apagar_ao_sair = coalesce($3, apagar_ao_sair)
      WHERE id=$1 RETURNING *`,
    [req.usuario.id, typeof b.diaria === 'boolean' ? b.diaria : null, typeof b.aoSair === 'boolean' ? b.aoSair : null]);
  res.json(regrasParaApi(u));
}));

/** Apaga agora todas as notas do usuário, confirmando com a senha. */
rotasConta.post('/apagar-dados', rota(async (req, res) => {
  if (!apagarPorIp(req.ip)) throw new ErroAcesso(429, 'Muitas tentativas. Aguarde 15 minutos.');
  const senha = String(req.body?.senha || '');
  const u = req.usuario;
  const ok = u.email.toLowerCase() === USUARIO_TESTE.email
    ? senhaConfere(senha, USUARIO_TESTE.senha)
    : await senhas.confere(senha, u.senha_hash);
  if (!ok) throw new ErroAcesso(401, 'Senha incorreta. Nada foi apagado.');
  const apagadas = await limpeza.apagarDadosDoUsuario(u.id);
  res.json({ notasApagadas: apagadas });
}));

// ---------------------------------------------------------------- Administrador

const rotasAdmin = express.Router();
rotasAdmin.use((req, res, next) => (req.usuario.admin ? next() : res.status(403).json({ erro: 'Somente o administrador.' })));
// A conta fixa de teste (123@abc.com) não aparece no painel: nem na lista, nem nos contadores, nem no CSV.
rotasAdmin.get('/usuarios', rota(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { rows } = await pool.query(
    `SELECT u.*, coalesce(n.notas, 0)::int AS notas, n.ultima_nota
       FROM usuario u
       LEFT JOIN (SELECT usuario_id, count(*) AS notas, max(atualizada_em) AS ultima_nota FROM nota GROUP BY usuario_id) n
         ON n.usuario_id = u.id
      WHERE lower(u.email) <> $1
      ORDER BY u.criado_em DESC`, [USUARIO_TESTE.email]);
  res.json(rows.map((u) => ({
    id: u.id,
    empresa: empresaDoEmail(u.email),
    nome: u.nome,
    email: u.email,
    telefone: u.telefone,
    criadoEm: u.criado_em,
    verificadoEm: u.verificado_em,
    admin: ehAdmin(u),
    ultimoLogin: u.ultimo_acesso,
    totalLogins: u.total_logins,
    // A última atividade é a mais recente entre o login, o uso da tela e a última nota alterada.
    ultimaAtividade: [u.ultima_atividade, u.ultimo_acesso, u.ultima_nota].filter(Boolean)
      .map((d) => new Date(d)).sort((a, b) => b - a)[0] || null,
    termo: u.termo_aceito_em ? { aceitoEm: u.termo_aceito_em, versao: u.termo_versao, ip: u.termo_ip } : null,
    uso: {
      notasAtuais: u.notas,
      notasCriadas: u.uso_notas_criadas,
      simulacoes: u.uso_simulacoes,
      recalculos: u.uso_recalculos,
      importacoes: u.uso_importacoes,
      documentos: u.uso_documentos,
    },
    limpeza: { diaria: Boolean(u.apagar_diariamente), aoSair: Boolean(u.apagar_ao_sair), ultimaExclusao: u.dados_apagados_em },
  })).sort(compararUsuarios));
}));

/**
 * Exclui uma conta e tudo dela (notas, itens, sessões, códigos e links de senha, por ON DELETE CASCADE).
 * O administrador confirma com a própria senha; não pode excluir a si mesmo nem outro administrador.
 */
const excluirPorIp = senhas.limitador(10, 15 * 60e3);
rotasAdmin.post('/usuarios/:id/excluir', rota(async (req, res) => {
  if (!excluirPorIp(req.ip)) throw new ErroAcesso(429, 'Muitas tentativas. Aguarde 15 minutos.');
  const id = String(req.params.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ErroAcesso(404, 'Usuário não encontrado.');
  if (id === req.usuario.id) throw new ErroAcesso(400, 'Você não pode excluir a sua própria conta.');
  const ok = await senhas.confere(String(req.body?.senha || ''), req.usuario.senha_hash);
  if (!ok) throw new ErroAcesso(401, 'Senha incorreta. Nada foi excluído.');
  const { rows: [alvo] } = await pool.query('SELECT * FROM usuario WHERE id=$1', [id]);
  if (!alvo) throw new ErroAcesso(404, 'Usuário não encontrado.');
  if (String(alvo.email).toLowerCase() === USUARIO_TESTE.email) throw new ErroAcesso(400, 'A conta de teste não pode ser excluída por aqui.');
  if (ehAdmin(alvo)) throw new ErroAcesso(400, 'Este usuário é administrador. Tire o email dele do Secret ADMIN_EMAIL antes de excluir.');
  const { rows: [{ notas }] } = await pool.query('SELECT count(*)::int AS notas FROM nota WHERE usuario_id=$1', [id]);
  await pool.query('DELETE FROM usuario WHERE id=$1', [id]);
  console.log(`[admin] ${req.usuario.email} excluiu a conta ${alvo.email} (${notas} nota(s)).`);
  res.json({ excluido: alvo.email, notasApagadas: notas });
}));

module.exports = { rotas, rotasConta, rotasAdmin, exigirLogin, ErroAcesso, validarCadastro, TERMO_VERSAO, emailsAdmin, ehAdmin };
