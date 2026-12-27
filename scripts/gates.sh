#!/usr/bin/env bash
# Comando único de gates do Balcão.
#
# Uso:
#   bash scripts/gates.sh            # todas as verificações (G1 a G13)
#   bash scripts/gates.sh --rapido   # só tipos (G1) e lint (G2) — usado pelo hook
#
# Roda todas as verificações sem parar na primeira falha e termina com a lista
# das violações, uma linha por violação (`G<id> <arquivo>`). Sai com código
# diferente de zero se qualquer regra falhar.
set -u

AQUI=$(cd "$(dirname "$0")" && pwd)
RAIZ=$(cd "$AQUI/.." && pwd)

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js não encontrado no PATH. Instale o Node.js LTS." >&2
  exit 1
fi

exec node "$AQUI/gates/run.mjs" "$@"
