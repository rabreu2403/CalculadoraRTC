-- Painel do administrador: aceite do termo de uso, logins e utilização de cada usuário.

-- Termo de uso aceito no cadastro (contas criadas antes desta versão ficam sem aceite registrado).
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS termo_aceito_em TIMESTAMPTZ;
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS termo_versao    TEXT;
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS termo_ip        TEXT;

-- O último login já era gravado em ultimo_acesso; agora contamos os logins e a última atividade.
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS total_logins     INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS ultima_atividade TIMESTAMPTZ;

-- Contadores de uso. Ficam na conta (não nas notas), então continuam valendo
-- mesmo depois que o usuário apaga as próprias notas.
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS uso_simulacoes    INTEGER NOT NULL DEFAULT 0; -- cálculos sem gravar
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS uso_notas_criadas INTEGER NOT NULL DEFAULT 0; -- notas gravadas (inclui criação em massa)
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS uso_recalculos    INTEGER NOT NULL DEFAULT 0; -- edições e recálculos de notas
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS uso_importacoes   INTEGER NOT NULL DEFAULT 0; -- XML/DANFE lidos e lotes em massa
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS uso_documentos    INTEGER NOT NULL DEFAULT 0; -- XML, DANFE e DANFSe gerados
