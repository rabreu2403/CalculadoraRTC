-- Vigência de teste da alíquota de referência: período (datas do fato gerador) em que a decisão já vale nas
-- simulações desta calculadora, antes da vigência real (ex.: notas de dez/2026 com as alíquotas de 2027).
-- Só acrescenta colunas.

ALTER TABLE aliquota_referencia ADD COLUMN IF NOT EXISTS teste_inicio DATE;
ALTER TABLE aliquota_referencia ADD COLUMN IF NOT EXISTS teste_fim DATE;
