-- Confirmação do email no "Falar com um especialista": o pedido fica aqui, pendente, até a pessoa
-- abrir o email recebido e clicar em "Confirmar email". Só então vira chamado (tipo 'especialista').
-- Do link guardamos só o SHA-256 do verificador, como no "Esqueci minha senha".
-- Só acrescenta: tabela e índice novos. Nenhum chamado existente muda.

CREATE TABLE IF NOT EXISTS contato_pendente (
    id             BIGSERIAL PRIMARY KEY,
    token_hash     TEXT NOT NULL,
    nome           TEXT NOT NULL,
    telefone       TEXT NOT NULL,
    email          TEXT NOT NULL,
    contexto       TEXT,
    pagina         TEXT,
    navegador      TEXT,
    ip             TEXT,
    expira_em      TIMESTAMPTZ NOT NULL,
    confirmado_em  TIMESTAMPTZ,
    chamado_id     UUID REFERENCES chamado(id) ON DELETE SET NULL,
    criado_em      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contato_pendente_email_idx ON contato_pendente (email) WHERE confirmado_em IS NULL;

