-- Central de ajuda: dúvidas com os especialistas SAP, sugestões e reporte de erros.
-- Cada pedido vira um chamado com uma conversa entre o usuário e a equipe de suporte.
-- A limpeza de dados do usuário (notas) não apaga os chamados; apagar a conta apaga tudo.

CREATE TABLE IF NOT EXISTS chamado (
    id                    UUID PRIMARY KEY,
    numero                BIGSERIAL UNIQUE,
    usuario_id            UUID NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
    tipo                  TEXT NOT NULL CHECK (tipo IN ('duvida', 'sugestao', 'erro')),
    assunto               TEXT NOT NULL,
    status                TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'em_andamento', 'resolvido')),
    pagina                TEXT,                 -- tela em que o usuário estava ao abrir o chamado
    navegador             TEXT,
    criado_em             TIMESTAMPTZ NOT NULL DEFAULT now(),
    atualizado_em         TIMESTAMPTZ NOT NULL DEFAULT now(),
    ultima_msg_usuario_em TIMESTAMPTZ,          -- para o aviso de "mensagem nova" do suporte
    ultima_msg_suporte_em TIMESTAMPTZ,          -- para o aviso de "mensagem nova" do usuário
    lido_usuario_em       TIMESTAMPTZ,
    lido_suporte_em       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS chamado_usuario_idx ON chamado (usuario_id, atualizado_em DESC);
CREATE INDEX IF NOT EXISTS chamado_atualizado_idx ON chamado (atualizado_em DESC);

CREATE TABLE IF NOT EXISTS chamado_mensagem (
    id          BIGSERIAL PRIMARY KEY,
    chamado_id  UUID NOT NULL REFERENCES chamado(id) ON DELETE CASCADE,
    autor_id    UUID REFERENCES usuario(id) ON DELETE SET NULL,
    de_suporte  BOOLEAN NOT NULL DEFAULT false,
    texto       TEXT NOT NULL DEFAULT '',
    criado_em   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chamado_mensagem_idx ON chamado_mensagem (chamado_id, id);

-- Imagens coladas (Ctrl+V) ou anexadas. Só PNG, JPEG, GIF e WebP, com limite de tamanho (src/ajuda.js).
CREATE TABLE IF NOT EXISTS chamado_anexo (
    id           UUID PRIMARY KEY,
    chamado_id   UUID NOT NULL REFERENCES chamado(id) ON DELETE CASCADE,
    mensagem_id  BIGINT NOT NULL REFERENCES chamado_mensagem(id) ON DELETE CASCADE,
    nome         TEXT NOT NULL,
    tipo         TEXT NOT NULL,
    tamanho      INTEGER NOT NULL,
    dados        BYTEA NOT NULL,
    criado_em    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chamado_anexo_msg_idx ON chamado_anexo (mensagem_id);
