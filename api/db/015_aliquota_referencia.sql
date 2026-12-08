-- Alíquotas de referência de CBS/IBS por decisão (ex.: TCU), cadastradas pelo administrador na aba Configuração.
-- A nota usa a decisão ativa de vigência mais recente que começou até a data do fato gerador (a partir de 2027).
-- Só acrescenta: tabela nova e um registro inicial, gravado uma única vez (o admin pode editar ou inativar; nada é apagado).

CREATE TABLE IF NOT EXISTS aliquota_referencia (
  id              UUID PRIMARY KEY,
  decisao         TEXT NOT NULL,
  data_decisao    DATE,
  vigencia_inicio DATE NOT NULL,
  vigencia_fim    DATE,
  cbs_referencia  NUMERIC(7,4),          -- alíquota de referência da CBS publicada na decisão (ex.: 11,3%)
  cbs             NUMERIC(7,4) NOT NULL, -- alíquota efetiva da CBS usada no cálculo (ex.: 11,2% em 2027-2028)
  ibs_uf          NUMERIC(7,4) NOT NULL,
  ibs_mun         NUMERIC(7,4) NOT NULL,
  observacao      TEXT,
  ativo           BOOLEAN NOT NULL DEFAULT true,
  criado_em       TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Decisão do TCU de 28/10/2026 (TC 006.529/2026-7): referência da CBS de 11,3% para 2027. Em 2027 e 2028 o IBS
-- é de teste (0,05% estadual + 0,05% municipal) e a CBS cai 0,1 ponto: 11,2% + 0,05% + 0,05% = 11,3%.
-- Gravado só na primeira vez: depois, o que o administrador mudar ou inativar prevalece (a linha nunca é apagada).
INSERT INTO aliquota_referencia (id, decisao, data_decisao, vigencia_inicio, cbs_referencia, cbs, ibs_uf, ibs_mun, observacao)
SELECT '6b1f2c4e-2027-4a11-9c3d-7c0000000001', 'TCU - TC 006.529/2026-7 (alíquota de referência 11,3%)', DATE '2026-10-28',
       DATE '2027-01-01', 11.3, 11.2, 0.05, 0.05,
       'CBS de referência 11,3% menos 0,1 ponto em 2027-2028; IBS de teste 0,05% + 0,05%.'
ON CONFLICT (id) DO NOTHING;
