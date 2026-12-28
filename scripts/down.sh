#!/usr/bin/env bash
# Derruba TUDO que a subida DESTA copia iniciou: os processos registrados em
# .dev/run/ e o Postgres do projeto docker desta copia. Nao toca em outras
# copias, porque cada uma tem o seu .dev/run e o seu projeto docker.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=scripts/lib.sh
. "$SCRIPT_DIR/lib.sh"

ROOT="$(repo_root)"
cd "$ROOT"

RUN_DIR="${BALCAO_RUN_DIR:-$ROOT/.dev/run}"
SLUG="$(copy_slug "$ROOT")"
PROJECT="balcao-$SLUG"
MARCA="$(copy_marker "$SLUG")"

echo "==> derrubando a copia $PROJECT"

# So mata o processo se o pidfile descrever um processo VIVO DESTA copia: ele
# tem de carregar o marcador da copia na linha de comando e ter o mesmo inicio
# gravado. PID reutilizado por outro processo (mesmo iniciado no mesmo segundo)
# nao tem o marcador, entao e deixado em paz.
for name in web worker api; do
  pidfile="$RUN_DIR/$name.pid"
  if [ ! -f "$pidfile" ]; then
    echo "    $name: sem pidfile"
    continue
  fi
  pid="$(pidfile_read "$pidfile" || true)"
  if pidfile_pertence_a_copia "$pidfile" "$MARCA"; then
    echo "    matando $name (pid $pid)"
    kill_tree "$pid"
  elif pid_alive "$pid"; then
    echo "    $name: pidfile nao e desta copia (pid $pid pertence a outro processo); nao vou matar"
  else
    echo "    $name: ja estava parado (pidfile obsoleto)"
  fi
  rm -f "$pidfile"
done

echo "==> parando o Postgres do projeto ($PROJECT)"
docker compose -p "$PROJECT" down

echo "==> copia $PROJECT derrubada"
