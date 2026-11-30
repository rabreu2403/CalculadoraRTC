FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
# PHP + NFePHP sped-da para o DANFE de NF-e (não há gerador oficial da Receita para ele)
RUN apk add --no-cache php83 php83-dom php83-gd php83-mbstring php83-xml php83-simplexml php83-openssl \
      php83-phar php83-iconv php83-tokenizer php83-fileinfo php83-curl php83-ctype php83-zip \
    && ln -sf /usr/bin/php83 /usr/local/bin/php
COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
COPY danfe/composer.json danfe/composer.lock ./danfe/
RUN composer install --working-dir=danfe --no-dev --no-interaction --no-progress --optimize-autoloader \
      --ignore-platform-req=ext-soap && rm -rf /root/.composer /root/.cache
COPY danfe/gerar.php ./danfe/
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY db ./db
COPY public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://localhost:3000/api/saude >/dev/null || exit 1
CMD ["node", "src/server.js"]
