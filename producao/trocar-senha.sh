#!/usr/bin/env bash
# Troca a senha de acesso ao simulador (login do navegador e da API).
#   bash simulador-nf/producao/trocar-senha.sh            # gera uma senha nova
#   bash simulador-nf/producao/trocar-senha.sh MinhaSenha # usa a senha que você escolher
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR"
SENHA="${1:-$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | head -c 16)}"
HASH="$(docker run --rm caddy:2.10.2-alpine caddy hash-password --plaintext "$SENHA")"
tmp="$(mktemp)"
awk -v l="SENHA_WEB_HASH='$HASH'" 'BEGIN{FS="="} $1=="SENHA_WEB_HASH" {print l; next} {print}' .env > "$tmp" && cat "$tmp" > .env && rm -f "$tmp"
docker compose up -d caddy >/dev/null
if grep -q "^Senha:" /root/simulador-acesso.txt 2>/dev/null; then sed -i "s|^Senha:.*|Senha:    $SENHA|" /root/simulador-acesso.txt; else printf "Senha:    %s\n" "$SENHA" >> /root/simulador-acesso.txt; chmod 600 /root/simulador-acesso.txt; fi
echo "Senha trocada. Usuário: $(grep -E '^USUARIO_WEB=' .env | cut -d= -f2- | tr -d "'")  Senha nova: $SENHA"
