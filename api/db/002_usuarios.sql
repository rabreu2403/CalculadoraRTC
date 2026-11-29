-- Contas de usuário: cada pessoa se cadastra (nome, email, telefone), confirma o email
-- com um código e passa a ver somente as próprias notas.

CREATE TABLE IF NOT EXISTS usuario (
    id             UUID PRIMARY KEY,
    nome           TEXT NOT NULL,
    email          TEXT NOT NULL,
    telefone       TEXT NOT NULL,
    verificado_em  TIMESTAMPTZ,
    criado_em      TIMESTAMPTZ NOT NULL DEFAULT now(),
    ultimo_acesso  TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS usuario_email_idx ON usuario (lower(email));

-- Códigos de verificação enviados por email (guardamos só o hash)
CREATE TABLE IF NOT EXISTS codigo_verificacao (
    id          BIGSERIAL PRIMARY KEY,
    usuario_id  UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
    codigo_hash TEXT NOT NULL,
    tentativas  INTEGER NOT NULL DEFAULT 0,
    usado_em    TIMESTAMPTZ,
    expira_em   TIMESTAMPTZ NOT NULL,
    criado_em   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS codigo_usuario_idx ON codigo_verificacao (usuario_id, criado_em DESC);

-- Sessões (cookie da web ou "Authorization: Bearer" na API); guardamos só o hash do token
CREATE TABLE IF NOT EXISTS sessao (
    token_hash  TEXT PRIMARY KEY,
    usuario_id  UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
    criada_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
    expira_em   TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS sessao_usuario_idx ON sessao (usuario_id);

-- Cada nota pertence a um usuário. Notas antigas (sem dono) não aparecem para ninguém.
ALTER TABLE nota ADD COLUMN IF NOT EXISTS usuario_id UUID REFERENCES usuario(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS nota_usuario_idx ON nota (usuario_id, numero DESC);
