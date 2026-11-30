#!/usr/bin/env bash
# Compila tudo o que o simulador precisa para rodar no Replit, sem Docker:
#   - as duas calculadoras oficiais (Java 25 + banco SQLite oficial gerado com Flyway)
#   - o gerador oficial de DANFSe (Go)
#   - o gerador de DANFE de NF-e (PHP + biblioteca NFePHP sped-da, em api/danfe)
#   - as dependências da API (Node)
# É o "Build command" do deploy. Pode ser rodado de novo: o que já está pronto é pulado.
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
cd "$RAIZ"
set -a; source replit/versoes.env; set +a

FERR="$RAIZ/.ferramentas"
OFI="$RAIZ/.oficiais"
mkdir -p "$FERR" "$OFI"

baixar() { # url destino
  echo "Baixando $1"
  curl -fsSL --retry 3 -o "$2" "$1"
}

# ---------- Java 25 (Temurin), Maven e Go ----------
if [ ! -x "$FERR/jdk/bin/java" ]; then
  baixar "https://api.adoptium.net/v3/binary/latest/${JDK_VERSAO}/ga/linux/x64/jdk/hotspot/normal/eclipse" "$FERR/jdk.tgz"
  mkdir -p "$FERR/jdk" && tar -xzf "$FERR/jdk.tgz" -C "$FERR/jdk" --strip-components=1 && rm "$FERR/jdk.tgz"
fi
if [ ! -x "$FERR/maven/bin/mvn" ]; then
  baixar "https://archive.apache.org/dist/maven/maven-3/${MAVEN_VERSAO}/binaries/apache-maven-${MAVEN_VERSAO}-bin.tar.gz" "$FERR/maven.tgz"
  mkdir -p "$FERR/maven" && tar -xzf "$FERR/maven.tgz" -C "$FERR/maven" --strip-components=1 && rm "$FERR/maven.tgz"
fi
if [ ! -x "$FERR/go/bin/go" ]; then
  baixar "https://go.dev/dl/go${GO_VERSAO}.linux-amd64.tar.gz" "$FERR/go.tgz"
  tar -xzf "$FERR/go.tgz" -C "$FERR" && rm "$FERR/go.tgz"
fi
export JAVA_HOME="$FERR/jdk"
export PATH="$JAVA_HOME/bin:$FERR/maven/bin:$FERR/go/bin:$PATH"
export GOPATH="$FERR/gopath" GOTOOLCHAIN=local
export MAVEN_OPTS="-Dmaven.repo.local=$FERR/m2 ${MAVEN_OPTS:-}"

# ---------- código-fonte oficial na versão fixada ----------
fonte() { # repo ref destino
  local repo="$1" ref="$2" dest="$3"
  if [ ! -d "$dest/.git" ]; then
    git clone -q "https://github.com/ReceitaFederal/${repo}.git" "$dest"
  fi
  if [ "$(git -C "$dest" rev-parse HEAD)" != "$ref" ]; then
    git -C "$dest" fetch -q origin
    git -C "$dest" checkout -q --force "$ref"
    git -C "$dest" clean -qfdx
  fi
}

# ---------- calculadoras Java ----------
calculadora() { # nome repo ref jar
  local nome="$1" repo="$2" ref="$3" jar="$4"
  local saida="$OFI/$nome" marca="${repo}@${ref}+flyway@${RR_REF}"
  if [ -f "$saida/VERSAO" ] && [ "$(cat "$saida/VERSAO")" = "$marca" ]; then
    echo "$nome já compilada ($marca)"; return
  fi
  echo "Compilando $nome ($marca)..."
  local src="$OFI/src/$nome"
  fonte "$repo" "$ref" "$src"
  # o banco oficial dos dois é gerado com os scripts Flyway do regime regular
  fonte calculadora-rtc-regime-regular "$RR_REF" "$OFI/src/flyway"
  rm -rf "$src/flyway" && cp -r "$OFI/src/flyway/flyway" "$src/flyway"
  ( cd "$src"
    mkdir -p calculadora/db
    mvn -q flyway:migrate -Dflyway.configFiles=./flyway/flyway-pro.conf --batch-mode --errors
    mvn -q clean package -DskipTests --batch-mode )
  rm -rf "$saida" && mkdir -p "$saida/calculadora"
  cp "$src/target/${jar}.jar" "$saida/app.jar"
  cp -r "$src/calculadora/db" "$saida/calculadora/db"
  echo "$marca" > "$saida/VERSAO"
}
calculadora regime-regular  calculadora-rtc-regime-regular  "$RR_REF" api-regime-geral
calculadora simples-nacional calculadora-rtc-simples-nacional "$SN_REF" api-simples-nacional

# ---------- DANFSe (Go) ----------
SAIDA_D="$OFI/danfse"
MARCA_D="calculadora-rtc-gerador-danfse@$DANFSE_REF${DANFSE_ATUALIZAR:+ +$DANFSE_ATUALIZAR}"
if [ -f "$SAIDA_D/VERSAO" ] && [ "$(cat "$SAIDA_D/VERSAO")" = "$MARCA_D" ]; then
  echo "danfse já compilado"
else
  echo "Compilando danfse ($DANFSE_REF)..."
  SRC_D="$OFI/src/danfse"
  fonte calculadora-rtc-gerador-danfse "$DANFSE_REF" "$SRC_D"
  ( cd "$SRC_D"
    if [ -n "${DANFSE_ATUALIZAR:-}" ]; then
      echo "Atualizando dependências do DANFSe: $DANFSE_ATUALIZAR"
      go get $DANFSE_ATUALIZAR && go mod tidy
    fi
    go mod download
    go install github.com/swaggo/swag/cmd/swag@v1.16.6
    "$GOPATH/bin/swag" init -q -g cmd/danfse/main.go -o ./api/swagger
    CGO_ENABLED=0 go build -o danfse-service ./cmd/danfse )
  rm -rf "$SAIDA_D" && mkdir -p "$SAIDA_D"
  cp "$SRC_D/danfse-service" "$SAIDA_D/"
  [ -f "$SRC_D/VERSION" ] && cp "$SRC_D/VERSION" "$SAIDA_D/VERSAO_RECEITA"
  echo "$MARCA_D" > "$SAIDA_D/VERSAO"
fi
# Versão publicada pela Receita (arquivo VERSION do repositório), mostrada na tela Sistema.
# Compilações antigas não guardaram o arquivo: busca só ele, sem recompilar. Se falhar, a tela mostra o commit.
if [ ! -f "$SAIDA_D/VERSAO_RECEITA" ]; then
  curl -fsSL --retry 2 -o "$SAIDA_D/VERSAO_RECEITA" \
    "https://raw.githubusercontent.com/ReceitaFederal/calculadora-rtc-gerador-danfse/$DANFSE_REF/VERSION" \
    || rm -f "$SAIDA_D/VERSAO_RECEITA"
fi

# ---------- DANFE de NF-e (PHP + NFePHP sped-da) ----------
# Não há gerador oficial da Receita para o DANFE de NF-e; usamos a sped-da (padrão da comunidade).
# O PHP vem do .replit (pacotes nix php83 e php83Packages.composer).
DANFE_DIR="$RAIZ/api/danfe"
if command -v php >/dev/null 2>&1; then
  MARCA_P="$(sha256sum "$DANFE_DIR/composer.lock" | cut -c1-16)"
  if [ -f "$DANFE_DIR/vendor/autoload.php" ] && [ "$(cat "$DANFE_DIR/vendor/.versao" 2>/dev/null)" = "$MARCA_P" ]; then
    echo "DANFE (sped-da) já instalado"
  else
    echo "Instalando a biblioteca NFePHP sped-da (DANFE)..."
    if command -v composer >/dev/null 2>&1; then
      COMPOSER=(composer)
    else
      [ -f "$FERR/composer.phar" ] || baixar "https://getcomposer.org/download/latest-stable/composer.phar" "$FERR/composer.phar"
      COMPOSER=(php "$FERR/composer.phar")
    fi
    # ext-soap é exigida pela sped-common, mas não é usada para gerar o DANFE
    COMPOSER_HOME="$FERR/composer" "${COMPOSER[@]}" install --working-dir="$DANFE_DIR" --no-dev --no-interaction \
      --no-progress --optimize-autoloader --ignore-platform-req=ext-soap
    echo "$MARCA_P" > "$DANFE_DIR/vendor/.versao"
  fi
  php -r 'foreach (["dom","gd","mbstring"] as $e) if (!extension_loaded($e)) { fwrite(STDERR, "AVISO: extensão PHP $e ausente; o DANFE não vai funcionar.\n"); }'
else
  echo "AVISO: PHP não encontrado. O DANFE de NF-e (sped-da) fica desligado até o PHP estar disponível."
  echo "       No Replit, o .replit já pede o PHP: pare e clique em Run de novo (ou abra um Shell novo) e ele será instalado."
fi

# ---------- API Node ----------
( cd api && npm ci --omit=dev --no-audit --no-fund )

# Os fontes e o cache do Maven/Go não são necessários para rodar; apagá-los deixa o deploy menor.
if [ "${REPLIT_DEPLOYMENT:-}" = "1" ] || [ "${LIMPAR:-}" = "1" ]; then
  rm -rf "$OFI/src" "$FERR/m2" "$FERR/gopath" "$FERR/go" "$FERR/maven" "$FERR/composer"
fi
echo "Pronto. Rode replit/iniciar.sh (ou o botão Run)."
