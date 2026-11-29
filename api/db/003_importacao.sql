-- Documentos externos importados para comparar com o cálculo do simulador.
-- Ficam na própria nota (e por isso só o dono da nota os vê).
ALTER TABLE nota ADD COLUMN IF NOT EXISTS xml_origem          TEXT;   -- XML de NF-e/NFS-e importado, como veio
ALTER TABLE nota ADD COLUMN IF NOT EXISTS documento_origem    JSONB;  -- valores lidos desse XML (por tag)
ALTER TABLE nota ADD COLUMN IF NOT EXISTS danfe_pdf           BYTEA;  -- PDF do DANFE/DANFSe importado
ALTER TABLE nota ADD COLUMN IF NOT EXISTS danfe_nome_arquivo  TEXT;
ALTER TABLE nota ADD COLUMN IF NOT EXISTS danfe_dados         JSONB;  -- valores lidos do PDF (e correções feitas à mão)
