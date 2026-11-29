-- Esquema do simulador de notas fiscais.
-- As tabelas oficiais (NCM, NBS, cClassTrib, alíquotas) ficam no SQLite de cada
-- calculadora da Receita Federal; aqui guardamos só as notas simuladas.

CREATE TABLE IF NOT EXISTS nota (
    id                 UUID PRIMARY KEY,
    numero             BIGSERIAL UNIQUE,
    tipo               TEXT NOT NULL CHECK (tipo IN ('material', 'servico')),
    regime             TEXT NOT NULL CHECK (regime IN ('regular', 'simples')),
    data_fato_gerador  TIMESTAMPTZ NOT NULL,
    uf                 CHAR(2) NOT NULL,
    municipio          INTEGER NOT NULL,
    emitente           JSONB NOT NULL DEFAULT '{}'::jsonb,
    destinatario       JSONB NOT NULL DEFAULT '{}'::jsonb,
    parametros         JSONB NOT NULL DEFAULT '{}'::jsonb,  -- alíquotas informadas, cAtivSN, CRT...
    situacao           TEXT NOT NULL,                       -- CALCULADA | CALCULADA_COM_ERROS | FALHA
    total_itens        NUMERIC(15,2) NOT NULL DEFAULT 0,
    total_tributos     NUMERIC(15,2) NOT NULL DEFAULT 0,
    totais             JSONB NOT NULL DEFAULT '{}'::jsonb,
    requisicao_calculo JSONB,                               -- exatamente o que foi enviado à calculadora oficial
    resposta_calculo   JSONB,                               -- exatamente o que ela respondeu
    versoes            JSONB NOT NULL DEFAULT '{}'::jsonb,  -- versão da app e do banco da calculadora
    observacoes        TEXT,
    criada_em          TIMESTAMPTZ NOT NULL DEFAULT now(),
    atualizada_em      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS nota_item (
    nota_id         UUID NOT NULL REFERENCES nota(id) ON DELETE CASCADE,
    numero          INTEGER NOT NULL,
    descricao       TEXT NOT NULL,
    ncm             TEXT,
    nbs             TEXT,
    cst             TEXT,
    cclasstrib      TEXT NOT NULL,
    quantidade      NUMERIC(15,4) NOT NULL,
    unidade         TEXT,
    valor_unitario  NUMERIC(15,4) NOT NULL,
    desconto        NUMERIC(15,2) NOT NULL DEFAULT 0,
    outros          NUMERIC(15,2) NOT NULL DEFAULT 0,
    valor_is        NUMERIC(15,2) NOT NULL DEFAULT 0,
    base_calculo    NUMERIC(15,2) NOT NULL,
    estado          TEXT,          -- estadoItem devolvido pela calculadora
    v_cbs           NUMERIC(15,2) NOT NULL DEFAULT 0,
    v_ibs_uf        NUMERIC(15,2) NOT NULL DEFAULT 0,
    v_ibs_mun       NUMERIC(15,2) NOT NULL DEFAULT 0,
    v_ibs           NUMERIC(15,2) NOT NULL DEFAULT 0,
    v_is            NUMERIC(15,2) NOT NULL DEFAULT 0,
    total_tributos  NUMERIC(15,2) NOT NULL DEFAULT 0,
    tributos        JSONB,         -- grupo tribCalc completo do item
    erros           JSONB,
    PRIMARY KEY (nota_id, numero)
);

CREATE INDEX IF NOT EXISTS nota_criada_em_idx ON nota (criada_em DESC);
