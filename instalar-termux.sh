#!/usr/bin/env bash
set -e

echo "=== ARMHash — Instalador Completo Termux ==="
case "$PWD" in
  /sdcard*|/storage/*|*/storage/downloads*|*/storage/shared*)
    echo "ERRO: Nao execute dentro de /sdcard ou Downloads (o Android bloqueia symlinks do npm)."
    echo "Copie para ~/armhash primeiro:"
    echo "  mkdir -p ~/armhash && cp -r ./* ~/armhash/ && cd ~/armhash && bash instalar-termux.sh"
    exit 1
    ;;
esac

echo "[1/5] Atualizando Termux e instalando dependencias do sistema..."
export DEBIAN_FRONTEND=noninteractive
pkg update -y || true
apt-get upgrade -y -o Dpkg::Options::="--force-confold" || true
pkg install -y nodejs-lts git curl unzip python clang make binutils pkg-config openssl-tool || \
  pkg install -y nodejs git curl unzip python clang make binutils pkg-config openssl-tool || {
    echo "ERRO: Falha ao instalar pacotes do Termux. Use o Termux do F-Droid ou GitHub (nao o da Play Store)."
    exit 1
  }
pkg install -y termux-api >/dev/null 2>&1 || true

NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)
if [ "$NODE_MAJOR" -lt 22 ]; then
  pkg install -y nodejs || true
fi

echo "[2/5] Configurando node-gyp para Android..."
mkdir -p "$HOME/.gyp"
printf '{"variables":{"android_ndk_path":""}}\n' > "$HOME/.gyp/include.gypi"

echo "[3/5] Instalando todas as dependencias Node.js (npm install)..."
npm install --legacy-peer-deps --no-audit --no-fund

echo "[4/5] Compilando app web (Vite + server.mjs)..."
if ! npm run build; then
  if [ -f "dist/index.html" ]; then
    echo "AVISO: Build local falhou neste aparelho, usando dist/ pre-compilado do ZIP."
  else
    echo "ERRO: Falha ao compilar dist/."
    exit 1
  fi
fi
npx esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=server.mjs >/dev/null 2>&1 || true

echo "[5/5] Criando comandos globais (armhash, armhash-bg, armhash-parar) e iniciando..."
mkdir -p "$PREFIX/bin"
cat << 'BIN' > "$PREFIX/bin/armhash"
#!/usr/bin/env bash
cd "$HOME/armhash" || exit 1
if command -v termux-wake-lock >/dev/null 2>&1; then
  timeout 3 termux-wake-lock >/dev/null 2>&1 || true
fi
if [ -f "server.mjs" ]; then
  NODE_ENV=production exec node --max-old-space-size=256 server.mjs
else
  NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)
  NODE_MINOR=$(node -p "process.versions.node.split('.')[1]" 2>/dev/null || echo 0)
  if [ "$NODE_MAJOR" -gt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -ge 18 ]; }; then
    NODE_ENV=production exec node --max-old-space-size=256 server.ts
  else
    NODE_ENV=production exec npx tsx server.ts
  fi
fi
BIN
cat << 'BGBIN' > "$PREFIX/bin/armhash-bg"
#!/usr/bin/env bash
APP_DIR="$HOME/armhash"
PID_FILE="$APP_DIR/armhash.pid"
LOG_FILE="$APP_DIR/armhash.log"
APP_PORT="${PORT:-3000}"
cd "$APP_DIR" || exit 1
if command -v termux-wake-lock >/dev/null 2>&1; then timeout 3 termux-wake-lock >/dev/null 2>&1 || true; fi
if [ -f "$PID_FILE" ]; then
  OLD_PID=$(cat "$PID_FILE" 2>/dev/null || true)
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    kill "$OLD_PID" 2>/dev/null || true
    for _ in 1 2 3 4 5; do kill -0 "$OLD_PID" 2>/dev/null || break; sleep 0.5; done
    kill -9 "$OLD_PID" 2>/dev/null || true
  fi
  rm -f "$PID_FILE"
fi
PORT_BUSY=$(node -e "const n=require('net'),s=n.connect(${APP_PORT},'127.0.0.1');s.on('connect',()=>{console.log('1');s.destroy()});s.on('error',()=>console.log('0'));" 2>/dev/null || echo 0)
if [ "$PORT_BUSY" = "1" ]; then
  echo "ERRO: A porta $APP_PORT ja esta ocupada por outro processo. Encerre-o antes de iniciar."
  exit 1
fi
if [ -f "$APP_DIR/server.mjs" ]; then
  CMD=(node --max-old-space-size=256 "$APP_DIR/server.mjs")
elif [ -f "$APP_DIR/server.ts" ]; then
  NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)
  NODE_MINOR=$(node -p "process.versions.node.split('.')[1]" 2>/dev/null || echo 0)
  if [ "$NODE_MAJOR" -gt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -ge 18 ]; }; then
    CMD=(node --max-old-space-size=256 "$APP_DIR/server.ts")
  else
    CMD=(npx tsx "$APP_DIR/server.ts")
  fi
else
  echo "ERRO: server.mjs ou server.ts nao encontrado."
  exit 1
fi
if command -v setsid >/dev/null 2>&1; then
  PORT="$APP_PORT" NODE_ENV=production setsid nohup "${CMD[@]}" > "$LOG_FILE" 2>&1 < /dev/null &
else
  PORT="$APP_PORT" NODE_ENV=production nohup "${CMD[@]}" > "$LOG_FILE" 2>&1 < /dev/null &
fi
NEW_PID=$!
echo "$NEW_PID" > "$PID_FILE"
READY=0
for _ in 1 2 3 4 5 6 7 8; do
  kill -0 "$NEW_PID" 2>/dev/null || break
  OK=$(node -e "const n=require('net'),s=n.connect(${APP_PORT},'127.0.0.1');s.on('connect',()=>{console.log('1');s.destroy()});s.on('error',()=>console.log('0'));" 2>/dev/null || echo 0)
  if [ "$OK" = "1" ]; then READY=1; break; fi
  sleep 0.5
done
if [ "$READY" = "1" ] && kill -0 "$NEW_PID" 2>/dev/null; then
  echo "ARMHash rodando em segundo plano (PID $NEW_PID)."
else
  echo "ERRO ao iniciar em segundo plano. Ultimas linhas de $LOG_FILE:"
  tail -n 20 "$LOG_FILE" 2>/dev/null || true
  rm -f "$PID_FILE"
  exit 1
fi
BGBIN
cat << 'STOPBIN' > "$PREFIX/bin/armhash-parar"
#!/usr/bin/env bash
PID_FILE="$HOME/armhash/armhash.pid"
if [ -f "$PID_FILE" ]; then
  PID=$(cat "$PID_FILE" 2>/dev/null || true)
  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
    for _ in 1 2 3 4 5; do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
    kill -9 "$PID" 2>/dev/null || true
  fi
  rm -f "$PID_FILE"
fi
if command -v termux-wake-unlock >/dev/null 2>&1; then timeout 3 termux-wake-unlock >/dev/null 2>&1 || true; fi
echo "ARMHash encerrado."
STOPBIN
chmod +x "$PREFIX/bin/armhash" "$PREFIX/bin/armhash-bg" "$PREFIX/bin/armhash-parar"

if [ -f "ssl/cert.pem" ] && [ -f "ssl/key.pem" ]; then
  echo "Pronto! Abra no Chrome: https://localhost:3000"
else
  echo "Pronto! Abra no Chrome: http://localhost:3000"
fi
echo "Para rodar em segundo plano: armhash-bg (parar: armhash-parar)"
bash "$PREFIX/bin/armhash-bg"
