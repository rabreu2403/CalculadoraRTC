#!/usr/bin/env bash
# Teste rápido depois do Run (no Shell do Replit): bash replit/testar.sh
# Confere a saúde, simula as notas de exemplo e gera um DANFSe.
set -euo pipefail
cd "$(dirname "$0")/.."
URL="${URL:-http://localhost:${PORTA:-5000}}"
AUTH=(); [ -n "${USUARIO_WEB:-}" ] && AUTH=(-u "$USUARIO_WEB:${SENHA_WEB:-}")
echo "Saúde: $(curl -s "$URL/api/saude")"
for f in nota-material nota-servico nota-simples; do
  r=$(curl -s "${AUTH[@]}" -X POST "$URL/api/simular" -H 'content-type: application/json' --data @"atualizador/amostras/$f.json")
  echo "$f: $(echo "$r" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.situacao||j.erro,"CBS",j.totais?.cbs,"IBS",j.totais?.ibs)})')"
done
id=$(curl -s "${AUTH[@]}" -X POST "$URL/api/notas" -H 'content-type: application/json' --data @atualizador/amostras/nota-servico.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).id))')
echo "DANFSe: $(curl -s "${AUTH[@]}" -o /dev/null -w '%{http_code} %{content_type}' "$URL/api/notas/$id/danfse")"
