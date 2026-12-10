#!/data/data/com.termux/files/usr/bin/sh
# Metro persistente con auto-reinicio para DSicario.
# Problema que resuelve: `expo start` moría al vencer el límite de
# 2 h de la sesión que lo lanzaba, y web + teléfono (Expo Go) caían
# a la vez ("tengo que cargar el host"). Este watchdog vive en
# segundo plano (nohup, fuera de la sesión), LOGGEA cada arranque/
# caída a metro-watchdog.log y relanza Metro en 8081 hasta que el
# puerto responda 200. La pantalla/pestaña de Termux cerrada NO lo
# mata si el proceso sigue en background; solo Android puede
# reciclarlo por batería/memoria (ver termux-wake-lock).
set -u

ROOT="$HOME/Dsicario1"
LOG="$HOME/.local/share/dsicario/metro-watchdog.log"
PORT=8081

mkdir -p "$(dirname "$LOG")"
cd "$ROOT" || exit 1

log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >>"$LOG"; }

metro_vivo() {
  curl -s -o /dev/null --max-time 4 "http://localhost:$PORT" 2>/dev/null
}

log "watchdog arranca (vigila $PORT; relanza solo si cae)"
sleep 5

while true; do
  if metro_vivo; then
    sleep 30
    continue
  fi

  log "Metro caido en $PORT; relanzando..."
  EXPO_NO_TELEMETRY=1 CI=1 npx expo start --port "$PORT" --offline >>"$LOG" 2>&1 &
  MPID=$!
  log "metro PID=$MPID"

  # Esperar hasta 3 min a que responda; si no, matar y reintentar.
  ok=0
  for _ in $(seq 1 36); do
    sleep 5
    if metro_vivo; then ok=1; break; fi
    if ! kill -0 "$MPID" 2>/dev/null; then break; fi
  done

  if [ "$ok" = 1 ]; then
    log "Metro arriba en $PORT (PID $MPID)"
    wait "$MPID" 2>/dev/null
    log "Metro termino (PID $MPID); reintentando en 10s"
  else
    log "Metro no respondio en 3 min; matando PID $MPID y reintentando"
    kill "$MPID" 2>/dev/null
    sleep 2
    kill -9 "$MPID" 2>/dev/null
  fi
  sleep 10
done
