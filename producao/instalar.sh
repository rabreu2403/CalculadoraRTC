#!/usr/bin/env bash
# =============================================================================
# Instalador do Simulador de Nota Fiscal numa VPS (Ubuntu 22.04/24.04 ou Debian 12).
#
#   bash simulador-nf/producao/instalar.sh                 # endereço gratuito <ip>.sslip.io
#   bash simulador-nf/producao/instalar.sh meu.dominio.com # seu domínio (DNS já apontando)
#
# O que faz: instala o Docker, fecha o firewall (só SSH, 80 e 443), cria memória
# extra (swap), gera senhas fortes, sobe tudo com HTTPS automático e login,
# agenda backup diário do banco e mostra no final o endereço, o usuário e a senha.
# Pode ser rodado de novo sem perder dados nem senhas.
# =============================================================================
set -euo pipefail

verde() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
erro()  { printf '\n\033[1;31mERRO: %s\033[0m\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || erro "Rode como root (no Hetzner você já entra como root)."
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR"
[[ -f docker-compose.yml && -f docker-compose.producao.yml ]] || erro "Não achei os arquivos do simulador em $DIR."

# ---------------------------------------------------------------- 1. Pacotes e Docker
verde "1/7 Instalando pacotes e Docker (pode levar uns minutos)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl unzip ufw openssl cron >/dev/null
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh >/dev/null
fi
systemctl enable --now docker >/dev/null 2>&1 || true
docker compose version >/dev/null 2>&1 || erro "O Docker Compose não ficou disponível."

# ---------------------------------------------------------------- 2. Memória extra
verde "2/7 Conferindo memória"
if ! swapon --show | grep -q .; then
  fallocate -l 4G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=4096 status=none
  chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "Swap de 4 GB criado."
else
  echo "Swap já existe."
fi

# ---------------------------------------------------------------- 3. Firewall
verde "3/7 Fechando o firewall (fica aberto só SSH, 80 e 443)"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw allow 443/udp >/dev/null
ufw --force enable >/dev/null
ufw status | sed -n '1,12p'

# ---------------------------------------------------------------- 4. Endereço e senhas
verde "4/7 Endereço e senhas"
IP="$(curl -4 -fsS --max-time 10 https://api.ipify.org || hostname -I | awk '{print $1}')"
[[ -f .env ]] || cp .env.exemplo .env

ler()    { grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e "s/^'//" -e "s/'$//"; }
gravar() { # nome valor (valor gravado entre aspas simples, sem interpretação de $)
  local linha="$1='$2'"
  if grep -qE "^$1=" .env; then
    local tmp; tmp="$(mktemp)"
    awk -v n="$1" -v l="$linha" 'BEGIN{FS="="} $1==n {print l; next} {print}' .env > "$tmp" && cat "$tmp" > .env && rm -f "$tmp"
  else
    echo "$linha" >> .env
  fi
}

DOMINIO="${1:-$(ler DOMINIO)}"
[[ -n "$DOMINIO" ]] || DOMINIO="${IP//./-}.sslip.io"
gravar DOMINIO "$DOMINIO"
gravar PORTA_WEB "127.0.0.1:3000"   # a API só é acessível pelo HTTPS
gravar COMPOSE_FILE "docker-compose.yml:docker-compose.producao.yml"

SENHA_NOVA=""
if [[ -z "$(ler USUARIO_WEB)" ]]; then gravar USUARIO_WEB "admin"; fi
if [[ -z "$(ler SENHA_WEB_HASH)" ]]; then
  SENHA_NOVA="$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | head -c 16)"
  gravar SENHA_WEB_HASH "$(docker run --rm caddy:2.10.2-alpine caddy hash-password --plaintext "$SENHA_NOVA")"
  # Guarda já, para não perder a senha se algo der errado mais adiante.
  printf 'Usuário:  %s\nSenha:    %s\n' "$(ler USUARIO_WEB)" "$SENHA_NOVA" > /root/simulador-acesso.txt
  chmod 600 /root/simulador-acesso.txt
fi
# Senha do banco: só é trocada numa instalação nova (o banco guarda a senha com que foi criado).
if ! docker volume inspect simulador-nf_pgdados >/dev/null 2>&1; then
  if [[ "$(ler POSTGRES_SENHA)" == "simulador" || -z "$(ler POSTGRES_SENHA)" ]]; then
    gravar POSTGRES_SENHA "$(openssl rand -hex 24)"
  fi
fi
chmod 600 .env
echo "Endereço: https://$DOMINIO"

# ---------------------------------------------------------------- 5. Subir
verde "5/7 Compilando e subindo o simulador (a primeira vez leva de 10 a 20 minutos)"
docker compose up -d --build

# ---------------------------------------------------------------- 6. Backup diário
verde "6/7 Agendando backup diário do banco (guarda 14 dias em /root/backups)"
mkdir -p /root/backups
cat > /etc/cron.daily/simulador-backup <<EOF
#!/bin/sh
cd "$DIR" && docker compose exec -T postgres pg_dump -U simulador simulador | gzip > /root/backups/simulador-\$(date +%F).sql.gz
find /root/backups -name 'simulador-*.sql.gz' -mtime +14 -delete
EOF
chmod +x /etc/cron.daily/simulador-backup

# ---------------------------------------------------------------- 7. Conferir
verde "7/7 Esperando o sistema ficar pronto e o certificado HTTPS sair"
USUARIO="$(ler USUARIO_WEB)"
pronto=false
for _ in $(seq 1 120); do
  codigo="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "https://$DOMINIO/api/saude" || true)"
  # 401 = está no ar e pedindo login (o que queremos)
  if [[ "$codigo" == "401" ]]; then pronto=true; break; fi
  sleep 10
done

ARQ=/root/simulador-acesso.txt
SENHA_SALVA="$(grep -E '^Senha:' "$ARQ" 2>/dev/null | sed 's/^Senha: *//' || true)"
{
  echo "Simulador de Nota Fiscal"
  echo "Endereço: https://$DOMINIO"
  echo "Usuário:  $USUARIO"
  echo "Senha:    ${SENHA_SALVA:-(não encontrada; gere outra com: bash $DIR/producao/trocar-senha.sh)}"
} > "$ARQ"
chmod 600 "$ARQ"

echo
echo "=================================================================="
cat "$ARQ"
echo "=================================================================="
if $pronto; then
  echo "Tudo pronto! Abra o endereço acima no navegador."
else
  echo "O sistema ainda está subindo. Espere uns minutos e abra o endereço."
  echo "Para acompanhar: cd $DIR && docker compose ps"
fi
echo "Anote a senha. Ela também ficou guardada em $ARQ (só o root lê)."
