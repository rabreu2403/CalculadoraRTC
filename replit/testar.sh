#!/usr/bin/env bash
# Teste rápido depois do Run (no Shell do Replit): bash replit/testar.sh
# Confere a saúde, simula as notas de exemplo e gera um DANFSe e um DANFE.
set -euo pipefail
cd "$(dirname "$0")/.."
URL="${URL:-http://localhost:${PORTA:-5000}}"
# As notas pertencem a um usuário: use TOKEN=... ou entre agora com email e senha.
if [ -z "${TOKEN:-}" ]; then
  read -rp "Email da sua conta no simulador: " EMAIL
  read -rsp "Senha: " SENHA; echo
  TOKEN=$(EMAIL="$EMAIL" SENHA="$SENHA" node -e 'console.log(JSON.stringify({email:process.env.EMAIL,senha:process.env.SENHA}))' \
    | curl -s -X POST "$URL/api/auth/login" -H 'content-type: application/json' --data @- \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);if(!j.token)console.error(j.erro);console.log(j.token||"")})')
  [ -n "$TOKEN" ] || exit 1
fi
AUTH=(-H "Authorization: Bearer $TOKEN")
echo "Saúde: $(curl -s "$URL/api/saude")"
for f in nota-material nota-servico nota-simples; do
  r=$(curl -s "${AUTH[@]}" -X POST "$URL/api/simular" -H 'content-type: application/json' --data @"atualizador/amostras/$f.json")
  echo "$f: $(echo "$r" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.situacao||j.erro,"CBS",j.totais?.cbs,"IBS",j.totais?.ibs)})')"
done
id=$(curl -s "${AUTH[@]}" -X POST "$URL/api/notas" -H 'content-type: application/json' --data @atualizador/amostras/nota-servico.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).id))')
echo "DANFSe: $(curl -s "${AUTH[@]}" -o /dev/null -w '%{http_code} %{content_type}' "$URL/api/notas/$id/danfse")"
id=$(curl -s "${AUTH[@]}" -X POST "$URL/api/notas" -H 'content-type: application/json' --data @atualizador/amostras/nota-material.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).id))')
echo "DANFE (NFePHP sped-da): $(curl -s "${AUTH[@]}" -o /dev/null -w '%{http_code} %{content_type}' "$URL/api/notas/$id/danfe")"
