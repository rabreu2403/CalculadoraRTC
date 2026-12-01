-- Solicitação de Contato de Especialista: o botão "Falar com um especialista" da página pública
-- (/inicio) abre um formulário com nome, telefone e email corporativo. Cada pedido vira um chamado
-- na central de ajuda (tipo 'especialista'), visível ao suporte, como os demais.
-- Só acrescenta: colunas novas, usuario_id passa a aceitar vazio (visitante sem conta) e o tipo
-- novo entra na lista de tipos aceitos. Nenhum chamado existente muda.

ALTER TABLE chamado ADD COLUMN IF NOT EXISTS contato_nome     TEXT;
ALTER TABLE chamado ADD COLUMN IF NOT EXISTS contato_telefone TEXT;
ALTER TABLE chamado ADD COLUMN IF NOT EXISTS contato_email    TEXT;

-- Quem pede contato pela página pública não tem conta: o chamado fica sem dono (usuario_id vazio).
ALTER TABLE chamado ALTER COLUMN usuario_id DROP NOT NULL;

-- Amplia a lista de tipos (só troca a regra quando ela ainda não tem 'especialista').
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'chamado'::regclass AND conname = 'chamado_tipo_check'
                    AND pg_get_constraintdef(oid) LIKE '%especialista%') THEN
    ALTER TABLE chamado DROP CONSTRAINT IF EXISTS chamado_tipo_check;
    ALTER TABLE chamado ADD CONSTRAINT chamado_tipo_check
      CHECK (tipo IN ('duvida', 'sugestao', 'erro', 'especialista'));
  END IF;
END $$;
