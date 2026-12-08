#!/usr/bin/env bash
# Atualiza o Replit com a versão mais nova do GitHub: npm run atualizar
# (no mesmo formato do "atualizar" do LicitaOK)
#
#   1. backup do banco        -> cópia de segurança em .backups/ (guarda as 10 mais novas)
#   2. git fetch              -> baixa as novidades do GitHub
#   3. git reset --hard       -> deixa o código igual à main do GitHub
#                                (o que estava aqui e não no GitHub fica guardado num branch antes-atualizar-<data>)
#   4. dependências e build   -> reinstala as dependências da API e recompila só o que mudou (replit/construir.sh)
#   5. banco                  -> prepara as tabelas (npm run db:migrar; só acrescenta, nunca apaga dados)
#
# Se um passo falhar, os seguintes não rodam. Diferente do LicitaOK, se o BACKUP falhar a atualização PARA
# (o banco não é tocado). Para seguir mesmo assim: PULAR_BACKUP=1 npm run atualizar
# Depois: pare e clique em Run de novo; se a app estiver publicada, clique em Redeploy.
set -euo pipefail
cd "$(dirname "$0")/.."
RAMO="${RAMO:-main}"
REMOTO="${REMOTO:-origin}"

# ---------- 1. backup do banco ----------
if [ -n "${DATABASE_URL:-}" ]; then
  echo "1/5 Backup do banco..."
  # o backup usa a biblioteca pg da API: na primeira vez ela pode ainda não estar instalada
  [ -d api/node_modules/pg ] || npm --prefix api ci --omit=dev --no-audit --no-fund
  if ! npm --prefix api run -s db:backup; then
    if [ "${PULAR_BACKUP:-}" = "1" ]; then
      echo "→ Backup falhou, mas PULAR_BACKUP=1: seguindo sem backup." >&2
    else
      echo "O backup do banco falhou, então NADA foi atualizado (código e dados estão como estavam)." >&2
      echo "Veja o erro acima. Para seguir mesmo sem backup: PULAR_BACKUP=1 npm run atualizar" >&2
      exit 1
    fi
  fi
else
  echo "1/5 DATABASE_URL não definida: sem banco, sem backup."
fi

# ---------- 2. git fetch ----------
echo "2/5 Buscando novidades em $REMOTO/$RAMO..."
git fetch -q "$REMOTO" "$RAMO"
novo="$(git rev-parse FETCH_HEAD)"
antes="$(git rev-parse HEAD)"

# ---------- 3. git reset --hard ----------
echo "3/5 Deixando o código igual ao do GitHub..."
# Antes de descartar, guarda num branch tudo o que só existe aqui: commits locais (ex.: "Published your App"
# do Replit) e arquivos alterados (ex.: o .replit que o Replit reescreve). Nada se perde.
local_alterado="$(git status --porcelain --untracked-files=no)"
if [ -n "$local_alterado" ] || ! git merge-base --is-ancestor HEAD "$novo"; then
  guarda="antes-atualizar-$(date +%Y%m%d-%H%M%S)"
  foto="$(git stash create "npm run atualizar: estado antes de $(date '+%d/%m/%Y %H:%M')" 2>/dev/null || true)"
  git branch -q "$guarda" "${foto:-HEAD}"
  echo "→ Alterações que estavam só aqui foram guardadas no branch $guarda:"
  [ -n "$local_alterado" ] && printf '%s\n' "$local_alterado" | sed 's/^/    /'
  git log --format='    %h %s' "$novo..HEAD" | head -10
  echo "  (para recuperar um arquivo: git checkout $guarda -- <arquivo>)"
fi
git checkout -q -f -B "$RAMO" "$novo"
git branch -q --set-upstream-to="$REMOTO/$RAMO" "$RAMO" 2>/dev/null || true

if [ "$antes" = "$novo" ]; then
  echo "→ Já estava na versão mais nova ($(git log -1 --format='%h %s'))."
else
  base="$(git merge-base "$antes" "$novo" 2>/dev/null || echo "$antes")"
  echo "→ Atualizado: $(git rev-list --count "$base..$novo") commit(s) novos."
  git log --format='    %h %s' "$base..$novo" | head -20
  mudou() { ! git diff --quiet "$base" "$novo" -- "$@"; }
  mudou replit/versoes.env && echo "→ replit/versoes.env mudou: o que tiver versão nova será recompilado (pode demorar alguns minutos)."
  if mudou .replit && ! command -v php >/dev/null 2>&1; then
    echo "→ o .replit agora pede o PHP (DANFE de NF-e). Ele é instalado quando você parar e clicar em Run de novo."
  fi
fi

# ---------- 4. dependências e build ----------
echo "4/5 Reinstalando dependências e recompilando o que mudou..."
# O construir.sh faz o npm ci da API e só recompila as calculadoras/DANFE cuja versão mudou.
bash replit/construir.sh

# ---------- 5. banco ----------
if [ -n "${DATABASE_URL:-}" ]; then
  echo "5/5 Preparando o banco (só acrescenta tabelas e colunas)..."
  npm --prefix api run -s db:migrar
else
  echo "5/5 DATABASE_URL não definida: pulei o preparo do banco (crie o PostgreSQL na ferramenta Database)."
fi

echo ""
echo "Pronto. Pare a aplicação e clique em Run de novo para usar a versão nova."
echo "Se ela estiver publicada, clique em Deploy → Redeploy para atualizar o endereço público."
