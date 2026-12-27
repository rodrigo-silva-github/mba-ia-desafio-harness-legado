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

RUN_DIR="$ROOT/.dev/run"
SLUG="$(copy_slug "$ROOT")"
PROJECT="balcao-$SLUG"

echo "==> derrubando a copia $PROJECT"

for name in web worker api; do
  pidfile="$RUN_DIR/$name.pid"
  if [ -f "$pidfile" ]; then
    pid="$(cat "$pidfile" 2>/dev/null || true)"
    if pid_alive "$pid"; then
      echo "    matando $name (pid $pid)"
      kill_tree "$pid"
    else
      echo "    $name ja estava parado"
    fi
    rm -f "$pidfile"
  else
    echo "    $name: sem pidfile"
  fi
done

echo "==> parando o Postgres do projeto ($PROJECT)"
docker compose -p "$PROJECT" down

echo "==> copia $PROJECT derrubada"
