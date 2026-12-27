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

echo "==> derrubando a copia $PROJECT"

# So mata o processo se a IDENTIDADE do pidfile (PID + inicio) casar com a do
# processo vivo — ou seja, se for mesmo desta copia. Um PID reutilizado por
# outro processo aparece como pidfile obsoleto/estrangeiro e e deixado em paz.
for name in web worker api; do
  pidfile="$RUN_DIR/$name.pid"
  if [ ! -f "$pidfile" ]; then
    echo "    $name: sem pidfile"
    continue
  fi
  pid="$(pidfile_read "$pidfile" || true)"
  if pidfile_pertence_a_copia "$pidfile"; then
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
