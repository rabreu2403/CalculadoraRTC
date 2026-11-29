'use strict';

// Envio pelo Resend (https://resend.com): defina RESEND_API_KEY e EMAIL_REMETENTE nos Secrets.
// EMAIL_REMETENTE precisa ser de um domínio verificado no Resend (padrão: "Blend IT <nao-responda@blendit-usa.com>").
// Sem RESEND_API_KEY, fora de produção o código aparece no console (modo de desenvolvimento).

const env = process.env;

function provedor() {
  return env.RESEND_API_KEY ? 'resend' : null;
}

const remetente = () => env.EMAIL_REMETENTE || 'Blend IT <nao-responda@blendit-usa.com>';

async function enviarResend(msg) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: remetente(), to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`Resend respondeu ${r.status}: ${await r.text()}`);
}

/** Envia o código. Devolve { enviado: true } ou, em desenvolvimento sem provedor, { codigoDev }. */
async function enviarCodigo(para, nome, codigo) {
  const assunto = `${codigo} é o seu código de acesso ao Simulador de Nota Fiscal`;
  const texto = `Olá, ${nome}!\n\nSeu código de verificação é: ${codigo}\n\nEle vale por 15 minutos. `
    + 'Se você não pediu este código, ignore este email.\n\nBlend IT · Simulador de Nota Fiscal';
  const html = `<p>Olá, ${escapar(nome)}!</p><p>Seu código de verificação é:</p>`
    + `<p style="font-size:28px;font-weight:bold;letter-spacing:6px">${codigo}</p>`
    + '<p>Ele vale por 15 minutos. Se você não pediu este código, ignore este email.</p>'
    + '<p style="color:#777">Blend IT · Simulador de Nota Fiscal</p>';
  const msg = { to: para, subject: assunto, text: texto, html };
  const p = provedor();
  if (p === 'resend') { await enviarResend(msg); return { enviado: true }; }
  if (env.NODE_ENV === 'production') {
    const e = new Error('Envio de email não configurado. Defina RESEND_API_KEY e EMAIL_REMETENTE nos Secrets.');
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
      + 'Se não foi você, ignore este email: sua senha atual continua valendo.\n\nBlend IT · Simulador de Nota Fiscal',
    html: `<p>Olá, ${escapar(nome)}!</p><p>Recebemos um pedido para criar uma nova senha da sua conta no Simulador de Nota Fiscal.</p>`
      + `<p>O link abaixo vale por <strong>${validadeMin} minutos</strong> e só pode ser usado uma vez.</p>`
      + `<p><a href="${escapar(link)}" style="display:inline-block;background:#0b5cad;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Criar nova senha</a></p>`
      + '<p style="color:#777">Se não foi você, ignore este email: sua senha atual continua valendo.</p>'
      + '<p style="color:#777">Blend IT · Simulador de Nota Fiscal</p>',
  };
  if (provedor() === 'resend') return enviarResend(msg);
  if (env.NODE_ENV === 'production') throw new Error('Envio de email não configurado (RESEND_API_KEY).');
  console.log(`[email de desenvolvimento] para ${para}: link para nova senha ${link}`);
}

function escapar(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

module.exports = { enviarCodigo, enviarLinkSenha, provedor };
