-- Base do IBS/CBS e cálculo de ICMS/ISS na transição (até 2032). Só acrescenta: tabela nova e colunas novas.
-- configuracao_tributaria: padrões definidos pelo administrador na aba Configuração (chave 'padroes').
-- Colunas do item: valor do item (base do ICMS/ISS), alíquota informada, alíquota já reduzida pela transição,
-- valores de ICMS/ISS e a base do IBS/CBS digitada à mão (quando houver). A regra da base da nota fica em nota.parametros.

CREATE TABLE IF NOT EXISTS configuracao_tributaria (
  chave         TEXT PRIMARY KEY,
  valor         JSONB NOT NULL,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_por UUID
);

ALTER TABLE nota_item ADD COLUMN IF NOT EXISTS valor_item NUMERIC(15,2);
ALTER TABLE nota_item ADD COLUMN IF NOT EXISTS aliquota_icms NUMERIC(7,4);
ALTER TABLE nota_item ADD COLUMN IF NOT EXISTS aliquota_iss NUMERIC(7,4);
ALTER TABLE nota_item ADD COLUMN IF NOT EXISTS aliquota_efetiva NUMERIC(7,4);
ALTER TABLE nota_item ADD COLUMN IF NOT EXISTS v_icms NUMERIC(15,2) NOT NULL DEFAULT 0;
ALTER TABLE nota_item ADD COLUMN IF NOT EXISTS v_iss NUMERIC(15,2) NOT NULL DEFAULT 0;
ALTER TABLE nota_item ADD COLUMN IF NOT EXISTS base_ibs_cbs_informada NUMERIC(15,2);
