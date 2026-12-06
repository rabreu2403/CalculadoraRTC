-- Empresas parceiras: cadastro do administrador (nome, logo, ativo/inativo), nas duas versões do site.
-- As ativas aparecem no carrossel da página inicial da versão taxbraERP (Secret URL_OWNER).
-- Só acrescenta: tabela nova. Parceiro que sai do ar fica inativo, nunca é apagado.

CREATE TABLE IF NOT EXISTS parceiro (
  id            BIGSERIAL PRIMARY KEY,
  nome          TEXT NOT NULL,
  logo          BYTEA,
  logo_tipo     TEXT,
  ativo         BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS parceiro_ativo_idx ON parceiro (ativo, nome);
