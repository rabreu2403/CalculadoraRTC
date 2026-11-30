-- O acesso por API com chave (API_KEY) foi retirado: o simulador é usado só pela tela, com login.
-- A tabela das chaves deixa de existir (guardava só o hash das chaves, que não valem mais).
DROP TABLE IF EXISTS chave_api;
