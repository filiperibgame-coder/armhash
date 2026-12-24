#!/usr/bin/env bash
set -euo pipefail

echo "=== Instalador ARMHash para VPS Linux (Locaweb Cloud / Ubuntu / Debian / AlmaLinux) ==="

APP_DIR="$(pwd)"
APP_PORT="${PORT:-3000}"

if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
  SUDO_E="sudo -E"
else
  SUDO=""
  SUDO_E=""
fi

PKG_UPDATED=0
ensure_base_tools() {
  local need_tools=0
  for bin in curl unzip git; do
    if ! command -v "$bin" >/dev/null 2>&1; then
      need_tools=1
      break
    fi
  done
  if [ "$need_tools" -eq 0 ]; then
    return 0
  fi

  echo "[0/6] Instalando ferramentas iniciais (curl, unzip, git, ca-certificates)..."
  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    $SUDO apt-get update -y >/dev/null 2>&1 || true
    PKG_UPDATED=1
    $SUDO apt-get install -y curl ca-certificates gnupg unzip git
  elif command -v dnf >/dev/null 2>&1; then
    $SUDO dnf install -y curl ca-certificates unzip git
  elif command -v yum >/dev/null 2>&1; then
    $SUDO yum install -y curl ca-certificates unzip git
  elif command -v apk >/dev/null 2>&1; then
    $SUDO apk add --no-cache bash curl ca-certificates unzip git
  fi
}

validate_zip_file() {
  local zfile="$1"
  if [ ! -s "$zfile" ]; then
    echo "ERRO: Arquivo ZIP vazio ou inexistente: $zfile"
    return 1
  fi
  local magic
  magic="$(head -c 2 "$zfile" 2>/dev/null || true)"
  if [ "$magic" != "PK" ]; then
    echo "ERRO: O arquivo '$zfile' nao e um ZIP valido (possivel pagina HTML 404 ou bloqueio de login)."
    return 1
  fi
  if ! unzip -tq "$zfile" >/dev/null 2>&1; then
    echo "ERRO: O arquivo ZIP '$zfile' esta corrompido ou incompleto."
    return 1
  fi
  return 0
}

ARG_SRC="${1:-}"

if [ -n "$ARG_SRC" ] && [ -f "$ARG_SRC" ]; then
  ensure_base_tools
  validate_zip_file "$ARG_SRC"
  echo "Extraindo pacote local $ARG_SRC para /opt/armhash..."
  mkdir -p /opt/armhash
  unzip -o "$ARG_SRC" -x "data/*" "ssl/*" -d /opt/armhash
  APP_DIR="/opt/armhash"
  cd "$APP_DIR"
elif [ ! -f "$APP_DIR/package.json" ] || [ ! -f "$APP_DIR/server.ts" ] || [ ! -f "$APP_DIR/server-vps-miner.ts" ]; then
  if [ -f "/opt/armhash/package.json" ] && [ -f "/opt/armhash/server.ts" ] && [ -f "/opt/armhash/server-vps-miner.ts" ] && [ -z "$ARG_SRC" ]; then
    APP_DIR="/opt/armhash"
    cd "$APP_DIR"
  else
    ensure_base_tools
    ZIP_FOUND="$(find /root /home /opt /tmp . -maxdepth 3 -type f -name "armhash-projeto*.zip" 2>/dev/null | xargs -r ls -1t 2>/dev/null | head -n 1 || true)"
    if [ -n "$ZIP_FOUND" ] && [ -f "$ZIP_FOUND" ] && [ -z "$ARG_SRC" ]; then
      validate_zip_file "$ZIP_FOUND"
      echo "Encontrado pacote em $ZIP_FOUND. Extraindo para /opt/armhash..."
      mkdir -p /opt/armhash
      unzip -o "$ZIP_FOUND" -x "data/*" "ssl/*" -d /opt/armhash
      APP_DIR="/opt/armhash"
      cd "$APP_DIR"
    elif [ -n "$ARG_SRC" ]; then
      SRC_URL="${ARG_SRC%/}"
      echo "Baixando projeto ARMHash de $SRC_URL ..."
      if [[ "$SRC_URL" == *.git ]] || [[ "$SRC_URL" == *github.com/* && "$SRC_URL" != *.zip ]]; then
        TMP_CLONE="/tmp/armhash-clone-$$"
        rm -rf "$TMP_CLONE"
        git clone --depth 1 "$SRC_URL" "$TMP_CLONE"
        mkdir -p /opt/armhash
        cp -rn "$TMP_CLONE"/. /opt/armhash/ 2>/dev/null || cp -r "$TMP_CLONE"/. /opt/armhash/
        rm -rf "$TMP_CLONE"
        APP_DIR="/opt/armhash"
        cd "$APP_DIR"
      else
        mkdir -p /opt/armhash && cd /opt/armhash
        curl -fL "$SRC_URL" -o /opt/armhash/armhash-projeto.zip
        if ! validate_zip_file /opt/armhash/armhash-projeto.zip; then
          rm -f /opt/armhash/armhash-projeto.zip
          echo "DICA: URLs de preview do AI Studio exigem login no navegador e bloqueiam curl."
          echo "Baixe 'armhash-projeto.zip' pelo botao no painel do app, envie para /root/ na VPS e rode:"
          echo "  bash instalar-vps.sh /root/armhash-projeto.zip"
          exit 1
        fi
        unzip -o /opt/armhash/armhash-projeto.zip -x "data/*" "ssl/*" -d /opt/armhash
        APP_DIR="/opt/armhash"
      fi
    else
      echo "ERRO: O arquivo 'armhash-projeto.zip' nao foi encontrado em /root, /home, /tmp nem em /opt/armhash."
      echo ""
      echo "Como instalar na VPS (root):"
      echo "  1) No app ARMHash, clique em 'Baixar armhash-projeto.zip'."
      echo "  2) Envie o ZIP para /root/ na VPS (via scp, Termius, WinSCP ou FileZilla)."
      echo "  3) Execute na VPS:"
      echo "     mkdir -p /opt/armhash && cd /opt/armhash && unzip -o ~/armhash-projeto.zip -x \"data/*\" \"ssl/*\" && bash instalar-vps.sh"
      exit 1
    fi
  fi
fi

echo "[1/6] Verificando compilador C e ferramentas de build (gcc, make, curl, unzip, git, autotools)..."
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  if [ "$PKG_UPDATED" -eq 0 ]; then
    $SUDO apt-get update -y
  fi
  $SUDO apt-get install -y curl ca-certificates gnupg unzip git build-essential \
    autoconf automake libtool pkg-config libcurl4-openssl-dev libssl-dev libgmp-dev zlib1g-dev
elif command -v dnf >/dev/null 2>&1; then
  $SUDO dnf install -y curl ca-certificates unzip git gcc gcc-c++ make \
    autoconf automake libtool pkgconfig libcurl-devel openssl-devel gmp-devel zlib-devel
elif command -v yum >/dev/null 2>&1; then
  $SUDO yum install -y curl ca-certificates unzip git gcc gcc-c++ make \
    autoconf automake libtool pkgconfig libcurl-devel openssl-devel gmp-devel zlib-devel
fi

NODE_MAJOR=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
fi

if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "[2/6] Instalando Node.js 22 LTS..."
  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    $SUDO apt-get remove -y libnode-dev nodejs-doc >/dev/null 2>&1 || true
    curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO_E bash -
    if ! $SUDO apt-get install -y nodejs; then
      $SUDO apt-get -o Dpkg::Options::="--force-overwrite" install -y nodejs
    fi
  elif command -v dnf >/dev/null 2>&1; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | $SUDO_E bash -
    $SUDO dnf install -y nodejs
  elif command -v yum >/dev/null 2>&1; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | $SUDO_E bash -
    $SUDO yum install -y nodejs
  else
    echo "ERRO: Gerenciador de pacotes nao suportado. Instale Node.js 22+ manualmente."
    exit 1
  fi
  hash -r || true
  NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
  if [ "$NODE_MAJOR" -lt 22 ]; then
    echo "ERRO: Node.js 22+ nao ficou ativo apos instalacao (versao atual: $(node -v 2>/dev/null || echo 'nenhuma'))."
    exit 1
  fi
else
  echo "[2/6] Node.js $(node -v) ja instalado."
fi

TOTAL_MEM_MB="$(awk '/MemTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 2048)"
SWAP_MB="$(awk '/SwapTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"
if [ "$TOTAL_MEM_MB" -lt 1600 ] && [ "$SWAP_MB" -lt 512 ] && [ ! -f /swapfile ] && { [ "$(id -u)" -eq 0 ] || [ -n "$SUDO" ]; }; then
  echo "[2b/6] VPS com ${TOTAL_MEM_MB} MB RAM detectada. Criando swap de 1 GB para evitar erro de memoria..."
  if $SUDO fallocate -l 1G /swapfile 2>/dev/null || $SUDO dd if=/dev/zero of=/swapfile bs=1M count=1024 status=none; then
    $SUDO chmod 600 /swapfile
    $SUDO mkswap /swapfile >/dev/null 2>&1 || true
    $SUDO swapon /swapfile >/dev/null 2>&1 || true
    grep -q '/swapfile' /etc/fstab 2>/dev/null || echo '/swapfile none swap sw 0 0' | $SUDO tee -a /etc/fstab >/dev/null || true
  fi
fi

echo "[3/6] Instalando dependencias Node.js..."
if ! npm install --include=dev --legacy-peer-deps --no-audit --no-fund; then
  echo "AVISO: Primeira tentativa do npm install falhou; limpando cache e tentando novamente..."
  npm cache clean --force >/dev/null 2>&1 || true
  npm install --include=dev --legacy-peer-deps --no-audit --no-fund
fi

echo "[4/6] Compilando frontend e empacotando servidor..."
if ! NODE_OPTIONS="--max-old-space-size=1024" npm run build; then
  if [ -f "$APP_DIR/dist/index.html" ]; then
    echo "AVISO: Build local falhou neste servidor, mantendo dist/ pre-compilado."
  else
    echo "ERRO: Falha ao compilar dist/."
    exit 1
  fi
fi

SERVER_ENTRY="server.mjs"
if ! npx esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=server.mjs || [ ! -f "$APP_DIR/server.mjs" ]; then
  echo "AVISO: esbuild indisponivel, usando server.ts diretamente no Node 22+."
  SERVER_ENTRY="server.ts"
fi

mkdir -p "$APP_DIR/data/bin"
chmod 700 "$APP_DIR/data"

if [ "$TOTAL_MEM_MB" -ge 1536 ] && { [ "$(id -u)" -eq 0 ] || [ -n "$SUDO" ]; } && [ -w /proc/sys/vm/nr_hugepages ]; then
  CUR_HP="$(cat /proc/sys/vm/nr_hugepages 2>/dev/null || echo 0)"
  if [ "$CUR_HP" -lt 20 ]; then
    echo 20 | $SUDO tee /proc/sys/vm/nr_hugepages >/dev/null 2>&1 || true
  fi
fi

if [ -f "$APP_DIR/native/armhash_vps_miner.c" ] && command -v gcc >/dev/null 2>&1; then
  rm -f "$APP_DIR/data/bin/librandomx.a" "$APP_DIR/data/bin/.randomx-enabled"
  echo "[4b/6] Compilando minerador nativo C com PGO + LTO (-O3 -march=native -flto)..."
  PGO_DIR="/tmp/armhash-pgo-$$"
  rm -rf "$PGO_DIR"
  mkdir -p "$PGO_DIR"
  NATIVE_OUT="$APP_DIR/data/bin/armhash-native"
  BASE_FLAGS="-O3 -march=native -mtune=native -funroll-loops -fomit-frame-pointer -ftree-vectorize -DNDEBUG -pthread -Wall"
  if gcc $BASE_FLAGS -flto -fprofile-generate="$PGO_DIR" "$APP_DIR/native/armhash_vps_miner.c" -o "$NATIVE_OUT" 2>/dev/null && \
     "$NATIVE_OUT" --pgo-train >/dev/null 2>&1 && \
     gcc $BASE_FLAGS -flto -fprofile-use="$PGO_DIR" -fprofile-correction "$APP_DIR/native/armhash_vps_miner.c" -o "$NATIVE_OUT" 2>/dev/null; then
    echo "Minerador nativo compilado com PGO + LTO em $NATIVE_OUT"
  elif gcc $BASE_FLAGS -flto "$APP_DIR/native/armhash_vps_miner.c" -o "$NATIVE_OUT" 2>/dev/null || \
       gcc $BASE_FLAGS "$APP_DIR/native/armhash_vps_miner.c" -o "$NATIVE_OUT" 2>/dev/null || \
       gcc -O3 -DNDEBUG -pthread -Wall "$APP_DIR/native/armhash_vps_miner.c" -o "$NATIVE_OUT"; then
    echo "Minerador nativo compilado em $NATIVE_OUT (Yespower/SHA-256d)"
  else
    echo "AVISO: Falha ao compilar minerador nativo; o servidor usara WASM SIMD."
  fi
  rm -rf "$PGO_DIR"
  if [ -f "$NATIVE_OUT" ]; then
    chmod 700 "$NATIVE_OUT"
  fi
fi

ARCH_UNAME="$(uname -m)"
if [ "$ARCH_UNAME" = "x86_64" ] || [ "$ARCH_UNAME" = "amd64" ]; then
  echo "[4c/6] Instalando SRBMiner-MULTI 3.2.2 (Linux x86_64)..."
  SRB_TMP="/tmp/armhash-srb-$$"
  SRB_DIR="$APP_DIR/data/bin/srbminer"
  rm -rf "$SRB_TMP"
  mkdir -p "$SRB_TMP" "$SRB_DIR"
  if curl -fSL --connect-timeout 20 --max-time 180 \
    "https://github.com/doktor83/SRBMiner-Multi/releases/download/3.2.2/SRBMiner-Multi-3-2-2-Linux.tar.gz" \
    -o "$SRB_TMP/srb.tar.gz" && tar -xzf "$SRB_TMP/srb.tar.gz" -C "$SRB_TMP"; then
    SRB_BIN="$(find "$SRB_TMP" -type f -name "SRBMiner-MULTI" | head -n 1 || true)"
    if [ -n "$SRB_BIN" ]; then
      cp -f "$SRB_BIN" "$SRB_DIR/SRBMiner-MULTI"
      chmod 755 "$SRB_DIR/SRBMiner-MULTI"
      echo "SRBMiner-MULTI 3.2.2 instalado em $SRB_DIR/SRBMiner-MULTI"
    else
      echo "AVISO: Binario SRBMiner-MULTI nao encontrado no pacote baixado."
    fi
  else
    echo "AVISO: Falha ao baixar SRBMiner-MULTI 3.2.2 (voce pode instalar depois pelo Admin)."
  fi
  rm -rf "$SRB_TMP"
else
  echo "[4c/6] SRBMiner-MULTI ignorado (arquitetura $ARCH_UNAME; binario oficial requer x86_64)."
fi

echo "[4d/6] Compilando cpuminer-opt v26.1 (JayDDee) com -O3 -march=native..."
CPU_TMP="/tmp/armhash-cpuminer-$$"
CPU_DIR="$APP_DIR/data/bin/cpuminer-opt"
rm -rf "$CPU_TMP"
mkdir -p "$CPU_TMP" "$CPU_DIR"
if command -v autoconf >/dev/null 2>&1 && \
   curl -fSL --connect-timeout 20 --max-time 180 \
     "https://github.com/JayDDee/cpuminer-opt/archive/refs/tags/v26.1.tar.gz" \
     -o "$CPU_TMP/cpuminer-opt.tar.gz" && \
   tar -xzf "$CPU_TMP/cpuminer-opt.tar.gz" -C "$CPU_TMP"; then
  CPU_SRC="$(find "$CPU_TMP" -maxdepth 1 -mindepth 1 -type d -name "cpuminer-opt*" | head -n 1 || true)"
  if [ -n "$CPU_SRC" ]; then
    JOBS="$(nproc 2>/dev/null || echo 2)"
    if (cd "$CPU_SRC" && ./autogen.sh >/dev/null 2>&1 && \
        CFLAGS="-O3 -march=native -Wall" CXXFLAGS="-O3 -march=native -Wall" ./configure --with-curl >/dev/null 2>&1 && \
        make -j"$JOBS" >/dev/null 2>&1) || \
       (cd "$CPU_SRC" && make clean >/dev/null 2>&1 || true; \
        CFLAGS="-O3 -Wall" CXXFLAGS="-O3 -Wall" ./configure --with-curl >/dev/null 2>&1 && \
        make -j"$JOBS" >/dev/null 2>&1); then
      if [ -f "$CPU_SRC/cpuminer" ]; then
        cp -f "$CPU_SRC/cpuminer" "$CPU_DIR/cpuminer"
        chmod 755 "$CPU_DIR/cpuminer"
        echo "cpuminer-opt v26.1 compilado com sucesso em $CPU_DIR/cpuminer"
      fi
    else
      echo "AVISO: Falha ao compilar cpuminer-opt; os demais motores continuam disponiveis."
    fi
  fi
else
  echo "AVISO: Nao foi possivel baixar/compilar cpuminer-opt agora (voce pode compilar pelo painel Admin)."
fi
rm -rf "$CPU_TMP"

echo "[5/6] Configurando PM2 para manter app e minerador 24h..."
if ! command -v pm2 >/dev/null 2>&1; then
  $SUDO npm install -g pm2 --no-audit --no-fund
  hash -r || true
fi

cat <<EOF > "$APP_DIR/ecosystem.config.cjs"
module.exports = {
  apps: [
    {
      name: 'armhash',
      cwd: '$APP_DIR',
      script: '$SERVER_ENTRY',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1024M',
      env: {
        NODE_ENV: 'production',
        PORT: '$APP_PORT',
      },
    },
  ],
};
EOF

pm2 delete armhash >/dev/null 2>&1 || true

# Encerra eventuais processos manuais antigos do ARMHash na mesma porta para evitar EADDRINUSE
pkill -f "$APP_DIR/server\\.(ts|mjs)" >/dev/null 2>&1 || true
pkill -f "$APP_DIR/data/bin/armhash-native" >/dev/null 2>&1 || true
pkill -f "$APP_DIR/data/bin/srbminer/SRBMiner-MULTI" >/dev/null 2>&1 || true
pkill -f "$APP_DIR/data/bin/cpuminer-opt/cpuminer" >/dev/null 2>&1 || true
sleep 0.5

pm2 start "$APP_DIR/ecosystem.config.cjs" --update-env
pm2 save

if command -v systemctl >/dev/null 2>&1; then
  STARTUP_CMD="$(pm2 startup systemd -u "$(whoami)" --hp "$HOME" 2>/dev/null | grep -E 'sudo|systemctl|env ' | tail -n 1 || true)"
  if [ -n "$STARTUP_CMD" ]; then
    eval "$STARTUP_CMD" >/dev/null 2>&1 || true
  fi
fi

echo "[6/6] Liberando porta $APP_PORT no firewall (se ativo)..."
if command -v ufw >/dev/null 2>&1 && $SUDO ufw status 2>/dev/null | grep -qi "Status: active"; then
  $SUDO ufw allow "${APP_PORT}/tcp" >/dev/null 2>&1 || true
fi
if command -v firewall-cmd >/dev/null 2>&1 && systemctl is-active --quiet firewalld 2>/dev/null; then
  $SUDO firewall-cmd --permanent --add-port="${APP_PORT}/tcp" >/dev/null 2>&1 || true
  $SUDO firewall-cmd --reload >/dev/null 2>&1 || true
fi

READY=0
PROTO="http"
for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if curl -sf "http://127.0.0.1:${APP_PORT}/api/health" >/dev/null 2>&1; then
    READY=1
    PROTO="http"
    break
  elif curl -sfk "https://127.0.0.1:${APP_PORT}/api/health" >/dev/null 2>&1; then
    READY=1
    PROTO="https"
    break
  fi
  sleep 0.8
done

PUBLIC_IP="$(curl -4 -sf --max-time 3 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo 'SEU_IP_VPS')"

echo ""
if [ "$READY" -eq 1 ]; then
  echo "============================================================"
  echo "ARMHash instalado e rodando 24h na VPS com sucesso!"
  echo "Acesse no navegador: ${PROTO}://${PUBLIC_IP}:${APP_PORT}"
  echo "Abra a aba 'Admin VPS' para configurar senha e carteira."
  echo "Comandos uteis: pm2 status | pm2 logs armhash | pm2 restart armhash"
  echo "============================================================"
else
  echo "AVISO: PM2 iniciou, mas /api/health ainda nao respondeu. Logs recentes:"
  pm2 logs armhash --lines 30 --nostream 2>/dev/null || true
  echo ""
  echo "Verifique se outra aplicacao esta usando a porta $APP_PORT:"
  ss -tulnp 2>/dev/null | grep ":${APP_PORT} " || true
fi
