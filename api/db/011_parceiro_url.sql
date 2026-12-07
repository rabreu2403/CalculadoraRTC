-- Empresas parceiras: endereço do site (opcional). Se informado, o logo no carrossel vira link para ele.
-- Só acrescenta uma coluna; nenhum parceiro existente muda.

ALTER TABLE parceiro ADD COLUMN IF NOT EXISTS url TEXT;
