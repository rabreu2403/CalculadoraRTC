#!/usr/bin/env bash
# Sobe os serviços oficiais em segundo plano e a API/web em primeiro plano (porta 5000, que o Replit publica na 80).
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RAIZ"
OFI="$RAIZ/.oficiais"

# Fora do deploy, compila o que faltar (no deploy isso já foi feito no Build command)
danfe_pendente() { # PHP disponível, mas a sped-da ainda não foi instalada (ou o composer.lock mudou)
  command -v php >/dev/null 2>&1 || return 1
  [ ! -f api/danfe/vendor/autoload.php ] || [ "$(cat api/danfe/vendor/.versao 2>/dev/null)" != "$(sha256sum api/danfe/composer.lock | cut -c1-16)" ]
}
if [ ! -f "$OFI/regime-regular/app.jar" ] || [ ! -f "$OFI/simples-nacional/app.jar" ] || [ ! -x "$OFI/danfse/danfse-service" ] || danfe_pendente; then
  bash replit/construir.sh
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERRO: DATABASE_URL não definida. No Replit, abra a ferramenta 'Database' e crie o banco PostgreSQL." >&2
  exit 1
fi

JAVA="$RAIZ/.ferramentas/jdk/bin/java"
MEM_JAVA="${MEM_JAVA:--Xmx400m -Xss512k -XX:+UseSerialGC -XX:TieredStopAtLevel=1}"
pids=()
encerrar() { kill "${pids[@]}" 2>/dev/null || true; }
trap encerrar EXIT INT TERM

( cd "$OFI/regime-regular" && exec "$JAVA" $MEM_JAVA -Dserver.port=8080 -Dserver.address=127.0.0.1 \
    -Dspring.profiles.active=offline -jar app.jar ) > "$RAIZ/.oficiais/regime-regular.log" 2>&1 &
pids+=($!)
( cd "$OFI/simples-nacional" && exec "$JAVA" $MEM_JAVA -Dserver.port=8082 -Dserver.address=127.0.0.1 \
    -Dspring.profiles.active=offline -jar app.jar ) > "$RAIZ/.oficiais/simples-nacional.log" 2>&1 &
pids+=($!)
( cd "$OFI/danfse" && SERVER_PORT=8090 TZ=America/Sao_Paulo OTEL_SDK_DISABLED=true exec ./danfse-service ) \
    > "$RAIZ/.oficiais/danfse.log" 2>&1 &
pids+=($!)

export PORTA="${PORTA:-5000}"
export CALC_REGIME_REGULAR_URL=http://127.0.0.1:8080/api
export CALC_SIMPLES_NACIONAL_URL=http://127.0.0.1:8082/api
export DANFSE_URL=http://127.0.0.1:8090
export LOG_ATUALIZACOES="$RAIZ/.estado/atualizacoes.jsonl"
export VERSOES_ARQUIVO="$RAIZ/.estado/versoes.json"
export NODE_ENV=production
mkdir -p "$RAIZ/.estado"

echo "Calculadoras iniciando em segundo plano (logs em .oficiais/*.log). Web/API na porta $PORTA."
cd api
node src/server.js &
pids+=($!)
wait -n "${pids[@]}"
echo "Um dos serviços parou; encerrando." >&2
exit 1
