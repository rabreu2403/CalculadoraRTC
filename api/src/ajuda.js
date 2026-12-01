'use strict';

// Central de ajuda: o usuário abre um chamado (dúvida com os especialistas SAP, sugestão de
// melhoria ou reporte de erro) com texto e imagens (coladas com Ctrl+V ou anexadas), e a equipe de
// suporte responde pela própria ferramenta, na aba Ajuda. Quem tem mensagem nova vê um aviso.
//
// Equipe de suporte: os administradores (Secret ADMIN_EMAIL) e quem estiver no Secret opcional
// SUPORTE_EMAILS (um ou vários emails separados por vírgula). O usuário comum só vê os próprios chamados.
//
// Email de aviso (melhor esforço, só com SMTP ou Resend configurado): o suporte recebe quando chega
// chamado ou mensagem nova de usuário; o usuário recebe quando o suporte responde.

const crypto = require('node:crypto');
const express = require('express');
const { pool } = require('./repositorio');
const email = require('./email');
const { limitador } = require('./senha');

const TIPOS = {
  duvida: 'Dúvida com especialista SAP',
  sugestao: 'Sugestão de melhoria',
  erro: 'Reporte de erro',
  especialista: 'Solicitação de Contato de Especialista',
};
// Tipos que o usuário escolhe ao abrir um chamado na aba Ajuda. O pedido de contato de especialista
// chega só pelo formulário da página pública (/inicio), ver rotasPublicas abaixo.
const TIPOS_ABERTURA = ['duvida', 'sugestao', 'erro'];
const STATUS = { aberto: 'Aberto', em_andamento: 'Em andamento', resolvido: 'Resolvido' };

const MAX_IMAGENS = 3; // por mensagem
const MAX_IMAGEM = 2 * 1024 * 1024; // 2 MB cada (a tela reduz antes de enviar as maiores)
const MAX_TEXTO = 8000;
const MAX_ASSUNTO = 120;
const LIMITE_JSON = '12mb'; // 3 imagens de 2 MB em base64 + texto

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class ErroAjuda extends Error {
  constructor(status, mensagem) { super(mensagem); this.status = status; }
}

/** Emails extras da equipe de suporte (Secret SUPORTE_EMAILS). */
function emailsSuporte(valor = process.env.SUPORTE_EMAILS) {
  return String(valor || '').split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter((e) => EMAIL.test(e));
}

/** Suporte = administrador ou email listado em SUPORTE_EMAILS (com o email confirmado). */
function ehSuporte(u) {
  if (!u) return false;
  if (u.admin) return true;
  return Boolean(u.verificado_em) && emailsSuporte().includes(String(u.email).toLowerCase());
}

// ---------------------------------------------------------------- Imagens

/** Reconhece a imagem pelo conteúdo (não confia no nome nem no tipo informado). */
function tipoImagem(buf) {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 6 && /^GIF8[79]a$/.test(buf.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

const EXTENSAO = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

/** Lê as imagens enviadas como [{ nome, dados: "data:image/png;base64,..." }]. */
function lerImagens(lista) {
  if (lista == null) return [];
  if (!Array.isArray(lista)) throw new ErroAjuda(400, 'Imagens em formato inválido.');
  if (lista.length > MAX_IMAGENS) throw new ErroAjuda(400, `Envie no máximo ${MAX_IMAGENS} imagens por mensagem.`);
  return lista.map((img, i) => {
    const bruto = String(img?.dados || '');
    const base64 = bruto.replace(/^data:[^;,]*;base64,/, '');
    if (!base64 || !/^[A-Za-z0-9+/=\s]+$/.test(base64)) throw new ErroAjuda(400, `A imagem ${i + 1} não pôde ser lida.`);
    const buf = Buffer.from(base64, 'base64');
    if (buf.length > MAX_IMAGEM) {
      throw new ErroAjuda(413, `A imagem ${i + 1} tem ${(buf.length / 1048576).toFixed(1)} MB; o limite é ${MAX_IMAGEM / 1048576} MB.`);
    }
    const tipo = tipoImagem(buf);
    if (!tipo) throw new ErroAjuda(400, `A imagem ${i + 1} não é PNG, JPEG, GIF ou WebP.`);
    let nome = String(img?.nome || '').replace(/[^\w.\- ]/g, '').trim().slice(0, 100);
    if (!nome) nome = `imagem-${i + 1}.${EXTENSAO[tipo]}`;
    return { nome, tipo, dados: buf };
  });
}

function lerTexto(valor, obrigatorio, temImagem) {
  const texto = String(valor ?? '').replace(/\r\n/g, '\n').trim();
  if (texto.length > MAX_TEXTO) throw new ErroAjuda(400, `O texto passou de ${MAX_TEXTO} caracteres.`);
  if (obrigatorio && !texto && !temImagem) throw new ErroAjuda(400, 'Escreva a mensagem ou cole uma imagem.');
  return texto;
}

// ---------------------------------------------------------------- Consultas

/** Linha do chamado para a tela, do ponto de vista de quem pergunta. */
function chamadoParaApi(c, u) {
  const dono = c.usuario_id != null && c.usuario_id === u.id;
  const naoLidaUsuario = dono && c.ultima_msg_suporte_em && (!c.lido_usuario_em || c.ultima_msg_suporte_em > c.lido_usuario_em);
  const naoLidaSuporte = ehSuporte(u) && !dono && c.ultima_msg_usuario_em
    && (!c.lido_suporte_em || c.ultima_msg_usuario_em > c.lido_suporte_em);
  return {
    id: c.id,
    numero: Number(c.numero),
    tipo: c.tipo,
    tipoNome: TIPOS[c.tipo],
    assunto: c.assunto,
    status: c.status,
    statusNome: STATUS[c.status],
    criadoEm: c.criado_em,
    atualizadoEm: c.atualizado_em,
    meu: dono,
    naoLida: Boolean(naoLidaUsuario || naoLidaSuporte),
    mensagens: c.mensagens == null ? undefined : Number(c.mensagens),
    ultimaMensagem: c.ultima_texto == null ? undefined : { texto: c.ultima_texto.slice(0, 160), deSuporte: c.ultima_de_suporte },
    usuario: c.usuario_nome ? { nome: c.usuario_nome, email: c.usuario_email }
      : (c.contato_nome && ehSuporte(u) ? { nome: c.contato_nome, email: c.contato_email, visitante: true } : undefined),
    contato: c.contato_nome && ehSuporte(u)
      ? { nome: c.contato_nome, telefone: c.contato_telefone, email: c.contato_email } : undefined,
    pagina: ehSuporte(u) ? c.pagina : undefined,
    navegador: ehSuporte(u) ? c.navegador : undefined,
  };
}

/** Quantos chamados têm mensagem nova para este usuário (e, se for do suporte, para a equipe). */
async function contarNaoLidas(u) {
  const { rows: [r] } = await pool.query(
    `SELECT count(*) FILTER (WHERE usuario_id = $1 AND ultima_msg_suporte_em IS NOT NULL
                               AND (lido_usuario_em IS NULL OR ultima_msg_suporte_em > lido_usuario_em))::int AS minhas,
            count(*) FILTER (WHERE $2 AND usuario_id IS DISTINCT FROM $1 AND ultima_msg_usuario_em IS NOT NULL
                               AND (lido_suporte_em IS NULL OR ultima_msg_usuario_em > lido_suporte_em))::int AS suporte,
            count(*) FILTER (WHERE $2 AND usuario_id IS DISTINCT FROM $1 AND status = 'aberto')::int AS abertos
       FROM chamado`, [u.id, ehSuporte(u)]);
  return r;
}

/** Carrega o chamado se a pessoa pode vê-lo (dono ou suporte). */
async function carregar(u, id) {
  if (!UUID.test(String(id))) throw new ErroAjuda(404, 'Chamado não encontrado.');
  const { rows: [c] } = await pool.query(
    `SELECT c.*, u.nome AS usuario_nome, u.email AS usuario_email
       FROM chamado c LEFT JOIN usuario u ON u.id = c.usuario_id WHERE c.id = $1`, [id]);
  if (!c || ((c.usuario_id == null || c.usuario_id !== u.id) && !ehSuporte(u))) throw new ErroAjuda(404, 'Chamado não encontrado.');
  return c;
}

async function gravarMensagem(cliente, chamadoId, autor, deSuporte, texto, imagens) {
  const { rows: [m] } = await cliente.query(
    `INSERT INTO chamado_mensagem (chamado_id, autor_id, de_suporte, texto) VALUES ($1,$2,$3,$4) RETURNING id, criado_em`,
    [chamadoId, autor.id, deSuporte, texto]);
  for (const img of imagens) {
    await cliente.query(
      `INSERT INTO chamado_anexo (id, chamado_id, mensagem_id, nome, tipo, tamanho, dados) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [crypto.randomUUID(), chamadoId, m.id, img.nome, img.tipo, img.dados.length, img.dados]);
  }
  return m;
}

async function transacao(fn) {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    const r = await fn(cliente);
    await cliente.query('COMMIT');
    return r;
  } catch (e) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    cliente.release();
  }
}

// ---------------------------------------------------------------- Avisos por email

function enderecoApp(req) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  const replit = String(process.env.REPLIT_DOMAINS || '').split(',')[0].trim();
  if (replit) return `https://${replit}`;
  return `${req.protocol}://${req.get('host')}`;
}

/** Destinatários dos avisos da equipe: SUPORTE_EMAILS, ou os administradores se não houver. */
function destinatariosSuporte() {
  const extras = emailsSuporte();
  if (extras.length) return extras;
  const { emailsAdmin } = require('./auth');
  return emailsAdmin();
}

function avisar(lista, assunto, texto, link) {
  if (!email.provedor() || !lista.length) return;
  for (const para of lista) {
    email.enviarAviso(para, assunto, texto, link).catch((e) => console.error('[ajuda] aviso por email:', e.message));
  }
}

function avisarSuporte(req, c, autor, texto, novo) {
  const titulo = novo ? `Novo chamado #${c.numero}` : `Nova mensagem no chamado #${c.numero}`;
  avisar(destinatariosSuporte().filter((e) => e !== String(autor.email).toLowerCase()),
    `${titulo} (${TIPOS[c.tipo]}): ${c.assunto}`,
    `${autor.nome} (${autor.email}) escreveu:\n\n${texto || '(somente imagem)'}`,
    `${enderecoApp(req)}/#ajuda/${c.id}`);
}

function avisarUsuario(req, c) {
  avisar([c.usuario_email], `Resposta do suporte no chamado #${c.numero}: ${c.assunto}`,
    'A equipe de suporte do Simulador de Nota Fiscal respondeu o seu chamado. Abra a aba Ajuda para ler e continuar a conversa.',
    `${enderecoApp(req)}/#ajuda/${c.id}`);
}

// ---------------------------------------------------------------- Rotas

const rotas = express.Router();
const rota = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const novosPorUsuario = limitador(20, 60 * 60e3); // chamados novos por hora
const mensagensPorUsuario = limitador(120, 60 * 60e3);

rotas.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

/** Para o aviso de mensagem nova (consultado a cada minuto pela tela). */
rotas.get('/resumo', rota(async (req, res) => {
  const suporte = ehSuporte(req.usuario);
  const n = await contarNaoLidas(req.usuario);
  res.json({ suporte, naoLidas: n.minhas + n.suporte, minhasNaoLidas: n.minhas, suporteNaoLidas: n.suporte, abertos: n.abertos });
}));

/** Tipos e limites, para a tela. */
rotas.get('/config', (req, res) => res.json({ tipos: TIPOS, status: STATUS, maxImagens: MAX_IMAGENS, maxImagemBytes: MAX_IMAGEM, maxTexto: MAX_TEXTO }));

/** Lista: o usuário vê os seus; o suporte vê todos (ou só os seus com ?escopo=meus). */
rotas.get('/chamados', rota(async (req, res) => {
  const u = req.usuario;
  const todos = ehSuporte(u) && req.query.escopo !== 'meus';
  const filtros = [];
  const valores = [];
  if (!todos) { valores.push(u.id); filtros.push(`c.usuario_id = $${valores.length}`); }
  if (STATUS[req.query.status]) { valores.push(req.query.status); filtros.push(`c.status = $${valores.length}`); }
  if (TIPOS[req.query.tipo]) { valores.push(req.query.tipo); filtros.push(`c.tipo = $${valores.length}`); }
  const { rows } = await pool.query(
    `SELECT c.*, u.nome AS usuario_nome, u.email AS usuario_email,
            (SELECT count(*) FROM chamado_mensagem m WHERE m.chamado_id = c.id) AS mensagens,
            um.texto AS ultima_texto, um.de_suporte AS ultima_de_suporte
       FROM chamado c
       LEFT JOIN usuario u ON u.id = c.usuario_id
       LEFT JOIN LATERAL (SELECT texto, de_suporte FROM chamado_mensagem m
                           WHERE m.chamado_id = c.id ORDER BY m.id DESC LIMIT 1) um ON true
      ${filtros.length ? `WHERE ${filtros.join(' AND ')}` : ''}
      ORDER BY c.atualizado_em DESC
      LIMIT 500`, valores);
  res.json({ suporte: ehSuporte(u), chamados: rows.map((c) => chamadoParaApi(c, u)) });
}));

/** Abre um chamado: { tipo, assunto, texto, imagens: [{ nome, dados }], pagina }. */
rotas.post('/chamados', rota(async (req, res) => {
  const u = req.usuario;
  const b = req.body || {};
  if (!TIPOS_ABERTURA.includes(b.tipo)) throw new ErroAjuda(400, 'Escolha o tipo: dúvida, sugestão ou erro.');
  const imagens = lerImagens(b.imagens);
  const texto = lerTexto(b.texto, true, imagens.length > 0);
  let assunto = String(b.assunto || '').replace(/\s+/g, ' ').trim().slice(0, MAX_ASSUNTO);
  if (!assunto) assunto = (texto.split('\n')[0] || TIPOS[b.tipo]).slice(0, 80);
  if (!novosPorUsuario(u.id)) throw new ErroAjuda(429, 'Muitos chamados abertos em pouco tempo. Tente de novo mais tarde.');
  const pagina = String(b.pagina || '').slice(0, 300) || null;
  const navegador = String(req.get('user-agent') || '').slice(0, 300) || null;
  const id = crypto.randomUUID();
  const c = await transacao(async (cliente) => {
    const { rows: [novo] } = await cliente.query(
      `INSERT INTO chamado (id, usuario_id, tipo, assunto, pagina, navegador, ultima_msg_usuario_em, lido_usuario_em)
       VALUES ($1,$2,$3,$4,$5,$6, now(), now()) RETURNING *`, [id, u.id, b.tipo, assunto, pagina, navegador]);
    await gravarMensagem(cliente, id, u, false, texto, imagens);
    return novo;
  });
  avisarSuporte(req, c, u, texto, true);
  res.status(201).json(chamadoParaApi(c, u));
}));

/** Conversa do chamado. Abrir marca as mensagens como lidas para quem abriu. */
rotas.get('/chamados/:id', rota(async (req, res) => {
  const u = req.usuario;
  const c = await carregar(u, req.params.id);
  const [{ rows: mensagens }, { rows: anexos }] = await Promise.all([
    pool.query(
      `SELECT m.id, m.de_suporte, m.texto, m.criado_em, m.autor_id, a.nome AS autor_nome
         FROM chamado_mensagem m LEFT JOIN usuario a ON a.id = m.autor_id
        WHERE m.chamado_id = $1 ORDER BY m.id`, [c.id]),
    pool.query('SELECT id, mensagem_id, nome, tipo, tamanho FROM chamado_anexo WHERE chamado_id = $1 ORDER BY criado_em', [c.id]),
  ]);
  const resposta = chamadoParaApi(c, u);
  if (c.usuario_id != null && c.usuario_id === u.id) await pool.query('UPDATE chamado SET lido_usuario_em = now() WHERE id = $1', [c.id]);
  else if (ehSuporte(u)) await pool.query('UPDATE chamado SET lido_suporte_em = now() WHERE id = $1', [c.id]);
  resposta.naoLida = false;
  resposta.suporte = ehSuporte(u);
  resposta.mensagens = mensagens.map((m) => ({
    id: Number(m.id),
    deSuporte: m.de_suporte,
    minha: m.autor_id === u.id,
    // Para o usuário, quem responde é "Suporte Blend IT"; o suporte vê o nome de cada um.
    autor: m.de_suporte && !ehSuporte(u) ? `Suporte Blend IT${m.autor_nome ? ` · ${m.autor_nome}` : ''}`
      : (m.autor_nome || (!m.de_suporte && c.contato_nome ? `${c.contato_nome} (visitante)` : 'Usuário removido')),
    texto: m.texto,
    criadoEm: m.criado_em,
    anexos: anexos.filter((a) => Number(a.mensagem_id) === Number(m.id))
      .map((a) => ({ id: a.id, nome: a.nome, tipo: a.tipo, tamanho: a.tamanho, url: `/api/ajuda/anexos/${a.id}` })),
  }));
  res.json(resposta);
}));

/** Nova mensagem na conversa: { texto, imagens }. */
rotas.post('/chamados/:id/mensagens', rota(async (req, res) => {
  const u = req.usuario;
  const c = await carregar(u, req.params.id);
  const imagens = lerImagens(req.body?.imagens);
  const texto = lerTexto(req.body?.texto, true, imagens.length > 0);
  if (!mensagensPorUsuario(u.id)) throw new ErroAjuda(429, 'Muitas mensagens em pouco tempo. Aguarde um pouco.');
  const dono = c.usuario_id != null && c.usuario_id === u.id;
  const deSuporte = !dono && ehSuporte(u);
  const atualizado = await transacao(async (cliente) => {
    await gravarMensagem(cliente, c.id, u, deSuporte, texto, imagens);
    // Resposta do suporte põe o chamado "em andamento"; nova mensagem do usuário reabre um resolvido.
    const { rows: [novo] } = await cliente.query(
      deSuporte
        ? `UPDATE chamado SET atualizado_em = now(), ultima_msg_suporte_em = now(), lido_suporte_em = now(),
                  status = CASE WHEN status = 'aberto' THEN 'em_andamento' ELSE status END
            WHERE id = $1 RETURNING *`
        : `UPDATE chamado SET atualizado_em = now(), ultima_msg_usuario_em = now(), lido_usuario_em = now(),
                  status = CASE WHEN status = 'resolvido' THEN 'aberto' ELSE status END
            WHERE id = $1 RETURNING *`, [c.id]);
    return { ...novo, usuario_nome: c.usuario_nome, usuario_email: c.usuario_email };
  });
  if (deSuporte) { if (atualizado.usuario_email) avisarUsuario(req, atualizado); } // visitante: o especialista liga ou escreve direto
  else avisarSuporte(req, atualizado, u, texto, false);
  res.status(201).json(chamadoParaApi(atualizado, u));
}));

/** Muda o status. O suporte escolhe qualquer um; o dono pode marcar como resolvido ou reabrir. */
rotas.patch('/chamados/:id', rota(async (req, res) => {
  const u = req.usuario;
  const c = await carregar(u, req.params.id);
  const status = req.body?.status;
  if (!STATUS[status]) throw new ErroAjuda(400, 'Status inválido.');
  if (!ehSuporte(u) && !['resolvido', 'aberto'].includes(status)) throw new ErroAjuda(403, 'Somente o suporte muda para esse status.');
  const { rows: [novo] } = await pool.query(
    'UPDATE chamado SET status = $2, atualizado_em = now() WHERE id = $1 RETURNING *', [c.id, status]);
  res.json(chamadoParaApi({ ...novo, usuario_nome: c.usuario_nome, usuario_email: c.usuario_email }, u));
}));

/** Imagem anexada: só para o dono do chamado e para o suporte. */
rotas.get('/anexos/:id', rota(async (req, res) => {
  if (!UUID.test(req.params.id)) throw new ErroAjuda(404, 'Imagem não encontrada.');
  const { rows: [a] } = await pool.query(
    `SELECT a.nome, a.tipo, a.dados, c.usuario_id FROM chamado_anexo a JOIN chamado c ON c.id = a.chamado_id WHERE a.id = $1`,
    [req.params.id]);
  if (!a || ((a.usuario_id == null || a.usuario_id !== req.usuario.id) && !ehSuporte(req.usuario))) throw new ErroAjuda(404, 'Imagem não encontrada.');
  res.set({
    'Content-Type': a.tipo,
    'Content-Disposition': `inline; filename="${a.nome.replace(/"/g, '')}"`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    'Cache-Control': 'private, max-age=86400',
  });
  res.send(a.dados);
}));

rotas.use((err, req, res, next) => {
  if (err instanceof ErroAjuda) return res.status(err.status).json({ erro: err.message });
  if (err.type === 'entity.too.large') return res.status(413).json({ erro: `Mensagem grande demais. Envie até ${MAX_IMAGENS} imagens de até ${MAX_IMAGEM / 1048576} MB.` });
  return next(err);
});

// ---------------------------------------------------------------- Contato de especialista (público)
//
// Formulário do botão "Falar com um especialista" da página /inicio, aberto a visitantes sem conta.
// Pede nome, telefone e email corporativo. Emails pessoais ou gratuitos (Gmail, Hotmail, Outlook,
// Yahoo, iCloud, BOL, UOL...) são recusados, para o contato vir de empresas e não de consultores
// autônomos. O pedido vira um chamado do tipo 'especialista' na central de ajuda, sem dono, que o
// suporte vê e recebe por email como os demais.

// Provedores de email pessoal, gratuito ou temporário (domínio exato).
const DOMINIOS_PESSOAIS = new Set([
  'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.com.br', 'outlook.com', 'outlook.com.br', 'live.com',
  'live.com.br', 'msn.com', 'yahoo.com', 'yahoo.com.br', 'ymail.com', 'rocketmail.com', 'icloud.com', 'me.com',
  'mac.com', 'aol.com', 'bol.com.br', 'uol.com.br', 'terra.com.br', 'ig.com.br', 'globo.com', 'globomail.com',
  'r7.com', 'zipmail.com.br', 'oi.com.br', 'click21.com.br', 'superig.com.br', 'pop.com.br', 'protonmail.com',
  'protonmail.ch', 'proton.me', 'pm.me', 'tutanota.com', 'tuta.io', 'gmx.com', 'gmx.net', 'mail.com', 'zoho.com',
  'yandex.com', 'yandex.ru', 'hey.com', 'fastmail.com', 'inbox.com', 'mail.ru', 'qq.com', '163.com',
  'mailinator.com', 'guerrillamail.com', 'sharklasers.com', '10minutemail.com', 'temp-mail.org', 'tempmail.com',
  'yopmail.com', 'trashmail.com', 'getnada.com', 'maildrop.cc', 'dispostable.com',
]);
// Marcas de provedores gratuitos em qualquer terminação (hotmail.fr, yahoo.co.uk, outlook.pt...).
const MARCAS_PESSOAIS = new Set(['gmail', 'googlemail', 'hotmail', 'outlook', 'live', 'msn', 'yahoo', 'ymail',
  'icloud', 'aol', 'gmx', 'yandex', 'protonmail', 'proton', 'tutanota', 'zoho', 'mailinator', 'yopmail']);

/** true se o email é de empresa (não é de provedor pessoal, gratuito ou temporário). */
function emailCorporativo(endereco) {
  const mail = String(endereco || '').trim().toLowerCase();
  if (!EMAIL.test(mail)) return false;
  const dominio = mail.split('@').pop();
  if (DOMINIOS_PESSOAIS.has(dominio)) return false;
  return !MARCAS_PESSOAIS.has(dominio.split('.')[0]);
}

/** Confere o formulário; devolve { nome, telefone, email } ou lança ErroAjuda(400) com todos os problemas. */
function validarContato(corpo) {
  const nome = String(corpo?.nome || '').replace(/\s+/g, ' ').trim();
  const telefone = String(corpo?.telefone || '').replace(/\s+/g, ' ').trim();
  const mail = String(corpo?.email || '').trim().toLowerCase();
  const erros = [];
  if (nome.length < 2 || nome.length > 120) erros.push('Informe o seu nome.');
  const digitos = telefone.replace(/\D/g, '');
  if (digitos.length < 10 || digitos.length > 13 || telefone.length > 30) erros.push('Informe o telefone com DDD.');
  if (!EMAIL.test(mail) || mail.length > 200) erros.push('Informe um email válido.');
  else if (!emailCorporativo(mail)) {
    erros.push('Use o seu email corporativo (da empresa). Emails pessoais, como Gmail, Hotmail, Outlook, Yahoo, iCloud, BOL ou UOL, não são aceitos.');
  }
  if (erros.length) {
    const e = new ErroAjuda(400, erros.join(' '));
    e.erros = erros;
    throw e;
  }
  return { nome, telefone, email: mail };
}

const contatosPorIp = limitador(5, 60 * 60e3);
const contatosPorEmail = limitador(3, 24 * 60 * 60e3);

const rotasPublicas = express.Router();

/** Pedido de contato: { nome, telefone, email, pagina }. Campo "site" é armadilha para robôs (fica vazio). */
rotasPublicas.post('/contato-especialista', rota(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const b = req.body || {};
  if (b.site) return res.status(201).json({ ok: true }); // robô preencheu o campo escondido: ignora
  const contato = validarContato(b);
  if (!contatosPorIp(req.ip || 'sem-ip') || !contatosPorEmail(contato.email)) {
    throw new ErroAjuda(429, 'Recebemos vários pedidos seguidos. Se precisar, tente de novo mais tarde.');
  }
  const dominio = contato.email.split('@').pop();
  const assunto = `Contato de especialista: ${contato.nome} (${dominio})`.slice(0, MAX_ASSUNTO);
  const texto = [
    'Pedido de contato feito pelo botão "Falar com um especialista" da página inicial.',
    '',
    `Nome: ${contato.nome}`,
    `Telefone: ${contato.telefone}`,
    `Email corporativo: ${contato.email}`,
    `Empresa (domínio do email): ${dominio}`,
  ].join('\n');
  const pagina = String(b.pagina || '/inicio').slice(0, 300);
  const navegador = String(req.get('user-agent') || '').slice(0, 300) || null;
  const id = crypto.randomUUID();
  const c = await transacao(async (cliente) => {
    const { rows: [novo] } = await cliente.query(
      `INSERT INTO chamado (id, usuario_id, tipo, assunto, pagina, navegador, ultima_msg_usuario_em,
                            contato_nome, contato_telefone, contato_email)
       VALUES ($1, NULL, 'especialista', $2, $3, $4, now(), $5, $6, $7) RETURNING *`,
      [id, assunto, pagina, navegador, contato.nome, contato.telefone, contato.email]);
    await gravarMensagem(cliente, id, { id: null }, false, texto, []);
    return novo;
  });
  avisarSuporte(req, c, contato, texto, true);
  res.status(201).json({ ok: true, mensagem: 'Iremos entrar em contato em breve. Obrigado' });
}));

rotasPublicas.use((err, req, res, next) => {
  if (err instanceof ErroAjuda) return res.status(err.status).json({ erro: err.message, erros: err.erros });
  return next(err);
});

module.exports = { rotas, rotasPublicas, emailCorporativo, validarContato, TIPOS, ehSuporte, emailsSuporte, tipoImagem, lerImagens, ErroAjuda, LIMITE_JSON, MAX_IMAGEM, MAX_IMAGENS };
