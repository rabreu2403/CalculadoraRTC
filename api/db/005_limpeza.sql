-- Regras de cada usuário para apagar os próprios dados (notas e itens; a conta continua).
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS apagar_diariamente BOOLEAN NOT NULL DEFAULT false; -- todo dia às 23h59 (Brasília)
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS apagar_ao_sair BOOLEAN NOT NULL DEFAULT false;     -- ao clicar em Sair
ALTER TABLE usuario ADD COLUMN IF NOT EXISTS dados_apagados_em TIMESTAMPTZ;

-- Controle das tarefas agendadas que rodam dentro do próprio app (o Replit não tem cron).
CREATE TABLE IF NOT EXISTS tarefa_agendada (
    nome              TEXT PRIMARY KEY,
    ultima_execucao   DATE NOT NULL
);
