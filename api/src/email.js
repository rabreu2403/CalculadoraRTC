'use strict';

// Dois provedores, configurados nos Secrets:
// * SMTP (ex.: Gmail com senha de app): SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS. Tem prioridade.
// * Resend (https://resend.com): RESEND_API_KEY.
// O "De:" segue a marca do endereço acessado (ver src/marca.js):
// * Blend IT: EMAIL_REMETENTE (padrão: "Blend IT <nao-responda@blendit-usa.com>");
// * taxbraERP: EMAIL_REMETENTE_TAXBRAERP (padrão: "taxbraERP <nao-responda@taxbraerp.com.br>").
// No Resend, cada endereço precisa ser de um domínio verificado na mesma conta (RESEND_API_KEY).
// Sem nenhum provedor, fora de produção o código aparece no console (modo de desenvolvimento).

const env = process.env;
const { marca } = require('./marca'); // "Blend IT" ou "taxbraERP", conforme o endereço acessado
const assinatura = () => `${marca().nome} · Simulador de Nota Fiscal`;

function provedor() {
  if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) return 'smtp';
  if (env.RESEND_API_KEY) return 'resend';
  return null;
}

const REMETENTE = {
  blend: { secret: 'EMAIL_REMETENTE', padrao: 'Blend IT <nao-responda@blendit-usa.com>' },
  taxbraerp: { secret: 'EMAIL_REMETENTE_TAXBRAERP', padrao: 'taxbraERP <nao-responda@taxbraerp.com.br>' },
};

function remetente() {
  const { id, nome } = marca();
  const r = REMETENTE[id];
  if (env[r.secret]) return env[r.secret];
  if (provedor() === 'smtp' && env.SMTP_USER.includes('@')) return `${nome} <${env.SMTP_USER}>`;
  return r.padrao;
}

async function enviarResend(msg) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: remetente(), to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`Resend respondeu ${r.status}: ${await r.text()}`);
}

let transporte = null;
function transporteSmtp() {
  if (!transporte) {
    const porta = Number(env.SMTP_PORT) || 465;
    transporte = require('nodemailer').createTransport({
      host: env.SMTP_HOST,
      port: porta,
      secure: porta === 465, // 465 = TLS direto; 587 = STARTTLS
      auth: { user: env.SMTP_USER, pass: String(env.SMTP_PASS).replace(/\s+/g, '') }, // senha de app do Google vem com espaços
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000,
    });
  }
  return transporte;
}

async function enviarSmtp(msg) {
  try {
    await transporteSmtp().sendMail({ from: remetente(), to: msg.to, subject: msg.subject, text: msg.text, html: msg.html });
  } catch (e) {
    throw new Error(`SMTP (${env.SMTP_HOST}) falhou: ${e.message}`);
  }
}

/** Envia pelo provedor configurado. Devolve false se não houver provedor. */
async function enviar(msg) {
  const p = provedor();
  if (p === 'smtp') { await enviarSmtp(msg); return true; }
  if (p === 'resend') { await enviarResend(msg); return true; }
  return false;
}

const SEM_PROVEDOR = 'Envio de email não configurado. Defina SMTP_HOST, SMTP_USER e SMTP_PASS (ou RESEND_API_KEY) nos Secrets.';

/** Envia o código. Devolve { enviado: true } ou, em desenvolvimento sem provedor, { codigoDev }. */
async function enviarCodigo(para, nome, codigo) {
  const assunto = `${codigo} é o seu código de acesso ao Simulador de Nota Fiscal`;
  const texto = `Olá, ${nome}!\n\nSeu código de verificação é: ${codigo}\n\nEle vale por 15 minutos. `
    + 'Se você não pediu este código, ignore este email.\n\n' + assinatura();
  const html = `<p>Olá, ${escapar(nome)}!</p><p>Seu código de verificação é:</p>`
    + `<p style="font-size:28px;font-weight:bold;letter-spacing:6px">${codigo}</p>`
    + '<p>Ele vale por 15 minutos. Se você não pediu este código, ignore este email.</p>'
    + `<p style="color:#777">${assinatura()}</p>`;
  const msg = { to: para, subject: assunto, text: texto, html };
  if (await enviar(msg)) return { enviado: true };
  if (env.NODE_ENV === 'production') {
    const e = new Error(SEM_PROVEDOR);
    e.semProvedor = true;
    throw e;
  }
  console.log(`[email de desenvolvimento] para ${para}: código ${codigo}`);
  return { codigoDev: codigo };
}

/** Envia o link de "Esqueci minha senha". Em desenvolvimento sem provedor, o link sai no console. */
async function enviarLinkSenha(para, nome, link, validadeMin) {
  const msg = {
    to: para,
    subject: 'Simulador de Nota Fiscal: criar uma nova senha',
    text: `Olá, ${nome}!\n\nRecebemos um pedido para criar uma nova senha da sua conta no Simulador de Nota Fiscal.\n`
      + `Abra este link (vale ${validadeMin} minutos e uma única vez):\n${link}\n\n`
      + 'Se não foi você, ignore este email: sua senha atual continua valendo.\n\n' + assinatura(),
    html: `<p>Olá, ${escapar(nome)}!</p><p>Recebemos um pedido para criar uma nova senha da sua conta no Simulador de Nota Fiscal.</p>`
      + `<p>O link abaixo vale por <strong>${validadeMin} minutos</strong> e só pode ser usado uma vez.</p>`
      + `<p><a href="${escapar(link)}" style="display:inline-block;background:#0b5cad;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Criar nova senha</a></p>`
      + '<p style="color:#777">Se não foi você, ignore este email: sua senha atual continua valendo.</p>'
      + `<p style="color:#777">${assinatura()}</p>`,
  };
  if (await enviar(msg)) return;
  if (env.NODE_ENV === 'production') throw new Error(SEM_PROVEDOR);
  console.log(`[email de desenvolvimento] para ${para}: link para nova senha ${link}`);
}

/** "Falar com um especialista": link para confirmar o email corporativo. Em desenvolvimento sem provedor, o link sai no console. */
async function enviarConfirmacaoContato(para, nome, link, validadeHoras) {
  const msg = {
    to: para,
    subject: `Confirme seu email para falar com um ${marca().especialistaCurto}`,
    text: `Olá, ${nome}!\n\nRecebemos seu pedido de contato com um ${marca().especialista}.\n`
      + `Para concluir, confirme que este é o seu email corporativo abrindo o link abaixo (vale ${validadeHoras} horas):\n${link}\n\n`
      + 'O pedido só é registrado depois da confirmação. Se não foi você, ignore este email.\n\n' + assinatura(),
    html: `<p>Olá, ${escapar(nome)}!</p><p>Recebemos seu pedido de contato com um ${marca().especialista}.</p>`
      + '<p>Para concluir, confirme que este é o seu email corporativo:</p>'
      + `<p><a href="${escapar(link)}" style="display:inline-block;background:#0b5cad;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Confirmar email</a></p>`
      + `<p style="color:#777">O link vale por ${validadeHoras} horas. O pedido só é registrado depois da confirmação. Se não foi você, ignore este email.</p>`
      + `<p style="color:#777">${assinatura()}</p>`,
  };
  if (await enviar(msg)) return;
  if (env.NODE_ENV === 'production') throw new Error(SEM_PROVEDOR);
  console.log(`[email de desenvolvimento] para ${para}: confirmar contato ${link}`);
}

/** Aviso da central de ajuda (chamado novo, resposta). Devolve false se não houver provedor. */
async function enviarAviso(para, assunto, texto, link) {
  const msg = {
    to: para,
    subject: assunto,
    text: `${texto}\n\nAbrir: ${link}\n\n${assinatura()}`,
    html: `<p style="white-space:pre-wrap">${escapar(texto)}</p>`
      + `<p><a href="${escapar(link)}" style="display:inline-block;background:#0b5cad;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Abrir na aba Ajuda</a></p>`
      + `<p style="color:#777">${assinatura()}</p>`,
  };
  return enviar(msg);
}

function escapar(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

module.exports = { enviarCodigo, enviarLinkSenha, enviarConfirmacaoContato, enviarAviso, provedor, remetente };
