-- Tema (claro, escuro ou automático) de cada versão, escolhido pelo administrador na aba Configuração.
-- Só acrescenta uma coluna; vazio = automático (segue o aparelho do usuário).

ALTER TABLE marca_logo ADD COLUMN IF NOT EXISTS tema TEXT;
