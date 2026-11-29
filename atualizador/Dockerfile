# Agente de atualização automática: acompanha os repositórios da Receita Federal,
# compila a versão nova, testa e só então implanta (com reversão se falhar).
FROM docker:29-cli AS docker
FROM node:22-alpine
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker /usr/local/libexec/docker/cli-plugins/ /usr/local/libexec/docker/cli-plugins/
ENV TZ=America/Sao_Paulo
WORKDIR /projeto
COPY atualizador.mjs /app/atualizador.mjs
COPY amostras/ /amostras/
ENTRYPOINT ["node", "/app/atualizador.mjs"]
CMD ["--laco"]
