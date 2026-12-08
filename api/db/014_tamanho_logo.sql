-- Tamanho do logo na página inicial de cada versão, em % do tamanho padrão (100 = como é hoje).
-- Só acrescenta uma coluna; vazio = 100%.

ALTER TABLE marca_logo ADD COLUMN IF NOT EXISTS logo_tamanho INTEGER;
