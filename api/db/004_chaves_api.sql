-- Chaves de API por usuário. Guardamos só o SHA-256 da chave; ela aparece uma única vez ao ser criada.
CREATE TABLE IF NOT EXISTS chave_api (
    id           UUID PRIMARY KEY,
    usuario_id   UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
    nome         TEXT NOT NULL,
    prefixo      TEXT NOT NULL,          -- início da chave, para a pessoa reconhecer qual é
    chave_hash   TEXT NOT NULL UNIQUE,
    criada_em    TIMESTAMPTZ NOT NULL DEFAULT now(),
    ultimo_uso   TIMESTAMPTZ,
    revogada_em  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS chave_api_usuario_idx ON chave_api (usuario_id);
