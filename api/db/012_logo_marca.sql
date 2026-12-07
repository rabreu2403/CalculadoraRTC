-- Logo do site de cada versão (Blend IT e taxbraERP), enviado pelo administrador na aba Parceiros.
-- url: endereço principal aberto ao clicar no logo (opcional). Sem logo cadastrado, vale o arquivo padrão do repositório. Só acrescenta uma tabela nova.

CREATE TABLE IF NOT EXISTS marca_logo (
  marca         TEXT PRIMARY KEY,
  logo          BYTEA,
  logo_tipo     TEXT,
  url           TEXT,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
