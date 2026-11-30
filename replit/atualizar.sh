#!/usr/bin/env bash
# Atualiza o Replit com a versão mais nova do GitHub: npm run atualizar
#   1. baixa a branch main do GitHub (só avança; nunca apaga alterações suas)
#   2. recompila o que mudou (calculadoras só se replit/versoes.env mudou; dependências da API se o lockfile mudou)
#   3. faz um backup do banco (.backups/, guarda os 10 mais novos) e só então prepara o banco (npm run db:migrar)
# Depois: pare e clique em Run de novo; se a app estiver publicada, clique em Redeploy.
set -euo pipefail
cd "$(dirname "$0")/.."
RAMO="${RAMO:-main}"
REMOTO="${REMOTO:-origin}"

ramo_atual="$(git rev-parse --abbrev-ref HEAD)"
if [ "$ramo_atual" != "$RAMO" ]; then
  echo "Você está na branch '$ramo_atual'. Volte para a '$RAMO' (painel Git do Replit ou: git checkout $RAMO) e rode de novo." >&2
  exit 1
fi

# O próprio Replit reescreve o .replit (e às vezes o replit.nix) sozinho. Esses arquivos não
# bloqueiam a atualização: a versão local é guardada e devolvida depois.
CONFIG_REPLIT=(.replit replit.nix)
alterados_config=()
for f in "${CONFIG_REPLIT[@]}"; do
  if git ls-files --error-unmatch "$f" >/dev/null 2>&1 && ! git diff --quiet HEAD -- "$f"; then
    alterados_config+=("$f")
  fi
done
if [ -n "$(git status --porcelain --untracked-files=no -- . "${CONFIG_REPLIT[@]/#/:!}")" ]; then
  echo "Há arquivos alterados aqui no Replit que ainda não estão no GitHub:" >&2
  git status --short --untracked-files=no -- . "${CONFIG_REPLIT[@]/#/:!}" >&2
  echo "" >&2
  echo "Para não perder nada, nada foi atualizado. Escolha uma opção:" >&2
  echo "  - mandar essas mudanças para o GitHub (painel Git: commit e push, ou abrir um pull request), ou" >&2
  echo "  - descartá-las:  git checkout -- .   (cuidado: apaga as alterações acima)" >&2
  exit 1
fi

antes="$(git rev-parse HEAD)"
echo "Buscando novidades em $REMOTO/$RAMO..."
git fetch -q "$REMOTO" "$RAMO"

base="$(git merge-base HEAD FETCH_HEAD)"

# Commits que só existem aqui. Ao publicar, o Replit cria commits "Published your App" que mexem
# no máximo no .replit/replit.nix; esses podem ser deixados de lado com segurança (ficam num branch de backup).
so_publicacoes=0
locais="$(git rev-list FETCH_HEAD..HEAD)"
if [ -n "$locais" ]; then
  outros=""
  for c in $locais; do
    assunto="$(git log -1 --format=%s "$c")"
    arquivos="$(git diff-tree --no-commit-id --name-only -r "$c" -- . "${CONFIG_REPLIT[@]/#/:!}")"
    if [[ "$assunto" != "Published your App"* ]] || [ -n "$arquivos" ]; then
      outros+="  $(git log -1 --format='%h %s' "$c")"$'\n'
    fi
  done
  if [ -n "$outros" ]; then
    echo "A '$RAMO' daqui tem commits que não estão no GitHub, então não dá para só avançar:" >&2
    printf '%s' "$outros" >&2
    echo "Mande esses commits para o GitHub (push) ou peça ajuda para juntar as duas versões." >&2
    exit 1
  fi
  so_publicacoes=1
fi

# Guarda a configuração local do Replit (alterada à mão ou pelos commits de publicação)
# e deixa os arquivos como no Git para poder avançar
GUARDA="$(mktemp -d)"
if [ "$so_publicacoes" = 1 ]; then
  for f in "${CONFIG_REPLIT[@]}"; do
    if [ -f "$f" ] && ! git diff --quiet FETCH_HEAD -- "$f" && [[ " ${alterados_config[*]-} " != *" $f "* ]]; then
      alterados_config+=("$f")
    fi
  done
fi
for f in "${alterados_config[@]}"; do
  cp "$f" "$GUARDA/$f"
  git checkout -q -- "$f" 2>/dev/null || true
done
devolver_config() {
  for f in "${alterados_config[@]}"; do
    if [ "$(git rev-parse HEAD)" != "$antes" ] && ! git diff --quiet "$base" HEAD -- "$f"; then
      # o GitHub trouxe uma versão nova do arquivo: ela vale; a local fica guardada ao lado
      cp "$GUARDA/$f" "$f.antes-atualizar"
      echo "→ $f veio atualizado do GitHub. Sua versão anterior ficou em $f.antes-atualizar."
    else
      cp "$GUARDA/$f" "$f"
    fi
  done
  rm -rf "$GUARDA"
}

if [ "$so_publicacoes" = 1 ]; then
  backup="replit-publicacoes-$(date +%Y%m%d-%H%M%S)"
  git branch -q "$backup" HEAD
  git reset -q --hard FETCH_HEAD
  echo "→ $(echo "$locais" | wc -l | tr -d ' ') commit(s) \"Published your App\" do Replit foram deixados de lado (cópia no branch $backup)."
elif ! git merge -q --ff-only FETCH_HEAD 2>/dev/null; then
  devolver_config
  echo "A '$RAMO' daqui não conseguiu avançar até a do GitHub." >&2
  echo "Mande seus commits para o GitHub (push) ou peça ajuda para juntar as duas versões." >&2
  exit 1
fi
depois="$(git rev-parse HEAD)"
devolver_config

if [ "$base" = "$depois" ]; then
  echo "Já estava na versão mais nova ($(git log -1 --format='%h %s'))."
else
  echo "Atualizado: $(git rev-list --count "$base..$depois") commit(s) novos."
  git log --format='  %h %s' "$base..$depois" | head -20
  mudou() { ! git diff --quiet "$base" "$depois" -- "$@"; }
  mudou replit/versoes.env && echo "→ replit/versoes.env mudou: o que tiver versão nova será recompilado (pode demorar alguns minutos)."
  mudou api/package.json api/package-lock.json && echo "→ dependências da API mudaram: serão reinstaladas."
  mudou api/danfe/composer.lock && echo "→ biblioteca do DANFE (NFePHP sped-da) mudou: será reinstalada."
  if mudou .replit && ! command -v php >/dev/null 2>&1; then
    echo "→ o .replit agora pede o PHP (DANFE de NF-e). Ele é instalado quando você parar e clicar em Run de novo."
  fi
fi

# O construir.sh só recompila o que mudou (cada calculadora guarda a versão com que foi compilada).
bash replit/construir.sh

if [ -n "${DATABASE_URL:-}" ]; then
  # Backup antes de mexer no banco. Se ele falhar, o banco não é tocado (PULAR_BACKUP=1 força seguir sem ele).
  if ! npm --prefix api run -s db:backup; then
    if [ "${PULAR_BACKUP:-}" = "1" ]; then
      echo "→ Backup falhou, mas PULAR_BACKUP=1: seguindo sem backup." >&2
    else
      echo "O backup do banco falhou, então o banco NÃO foi atualizado (seus dados estão como estavam)." >&2
      echo "Veja o erro acima. Para seguir mesmo sem backup: PULAR_BACKUP=1 npm run atualizar" >&2
      exit 1
    fi
  fi
  npm --prefix api run -s db:migrar
else
  echo "DATABASE_URL não definida: pulei o preparo do banco (crie o PostgreSQL na ferramenta Database)."
fi

echo ""
echo "Pronto. Pare a aplicação e clique em Run de novo para usar a versão nova."
echo "Se ela estiver publicada, clique em Deploy → Redeploy para atualizar o endereço público."
