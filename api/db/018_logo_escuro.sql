-- Logo da versão escura (dark) de cada endereço, opcional. Sem ele, o logo normal vale para as duas versões.
-- Só acrescenta colunas.

ALTER TABLE marca_logo ADD COLUMN IF NOT EXISTS logo_escuro BYTEA;
ALTER TABLE marca_logo ADD COLUMN IF NOT EXISTS logo_escuro_tipo TEXT;
