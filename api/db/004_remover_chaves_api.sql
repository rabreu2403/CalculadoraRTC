-- O acesso por API com chave (API_KEY) foi retirado: o simulador é usado só pela tela, com login.
-- Este script já apagou a tabela antiga das chaves (chave_api, que guardava só o hash de chaves
-- que não valem mais). Ele não faz mais nada: os scripts do banco rodam a cada atualização e
-- só podem acrescentar, nunca apagar (ver api/src/protecao-migracoes.js e CLAUDE.md).
-- O arquivo continua aqui só para manter a numeração.
SELECT 1;
