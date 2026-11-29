-- Senha de acesso e "Esqueci minha senha" (mesmo fluxo do licitaOK).
-- A senha é guardada com scrypt; do link de redefinição guardamos só o SHA-256 do verificador.
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS senha_hash TEXT;

CREATE TABLE IF NOT EXISTS senha_reset (
    id          BIGSERIAL PRIMARY KEY,
    usuario_id  UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
    token_hash  TEXT NOT NULL,
    ip          TEXT,
    usado_em    TIMESTAMPTZ,
    expira_em   TIMESTAMPTZ NOT NULL,
    criado_em   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS senha_reset_usuario_idx ON senha_reset (usuario_id) WHERE usado_em IS NULL;
