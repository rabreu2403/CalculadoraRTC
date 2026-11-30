'use strict';

// Empresa do usuário a partir do domínio do email, para o painel do administrador.
// Emails de provedores pessoais (Gmail, Hotmail, Outlook...) viram "Pessoa Física".

const PESSOA_FISICA = 'Pessoa Física';

// Provedores de email pessoal (o domínio inteiro ou o nome antes do sufixo, como "yahoo" em yahoo.com.br).
const PROVEDORES_PESSOAIS = new Set([
  'gmail', 'googlemail', 'hotmail', 'outlook', 'live', 'msn', 'yahoo', 'ymail', 'rocketmail', 'icloud', 'me', 'mac',
  'aol', 'uol', 'bol', 'terra', 'ig', 'globo', 'globomail', 'oi', 'r7', 'zipmail', 'superig', 'pop', 'protonmail',
  'proton', 'pm', 'gmx', 'mail', 'yandex', 'zoho', 'tutanota', 'tuta', 'hey', 'fastmail', 'inbox', 'email',
  'outlook.com', 'yahoo.com', 'hotmail.com', 'bol.com', 'uol.com', 'terra.com', 'ig.com', 'live.com',
]);

// Sufixos que não fazem parte do nome da empresa (com.br, net.br, co.uk...).
const SUFIXOS_SEGUNDO_NIVEL = new Set([
  'com', 'net', 'org', 'gov', 'edu', 'ind', 'adv', 'art', 'eng', 'eti', 'inf', 'tec', 'srv', 'emp', 'coop', 'co', 'ac', 'mil',
]);

/** Nome do domínio que identifica a empresa: "contato@mail.blendit.com.br" → "blendit". */
function nucleoDoDominio(email) {
  const dominio = String(email || '').toLowerCase().trim().split('@')[1] || '';
  const partes = dominio.split('.').filter(Boolean);
  if (partes.length < 2) return dominio;
  partes.pop(); // TLD (.com, .br, .io...)
  if (partes.length >= 2 && SUFIXOS_SEGUNDO_NIVEL.has(partes[partes.length - 1])) partes.pop(); // com.br, co.uk
  return partes[partes.length - 1];
}

/** { nome: "Blendit" | "Pessoa Física", corporativo: boolean, dominio } */
function empresaDoEmail(email) {
  const dominio = String(email || '').toLowerCase().trim().split('@')[1] || '';
  const nucleo = nucleoDoDominio(email);
  if (!nucleo || PROVEDORES_PESSOAIS.has(nucleo) || PROVEDORES_PESSOAIS.has(dominio)) {
    return { nome: PESSOA_FISICA, corporativo: false, dominio };
  }
  const nome = nucleo.split('-').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');
  return { nome, corporativo: true, dominio };
}

/** Ordem do painel: corporativos primeiro (por empresa), depois Pessoa Física; dentro de cada um, mais novos primeiro. */
function compararUsuarios(a, b) {
  if (a.empresa.corporativo !== b.empresa.corporativo) return a.empresa.corporativo ? -1 : 1;
  const porEmpresa = a.empresa.nome.localeCompare(b.empresa.nome, 'pt-BR');
  if (porEmpresa) return porEmpresa;
  return new Date(b.criadoEm) - new Date(a.criadoEm);
}

module.exports = { empresaDoEmail, compararUsuarios, PESSOA_FISICA };
