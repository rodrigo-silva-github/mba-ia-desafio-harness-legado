#!/usr/bin/env bash
# Sobe um comando como FILHO, sem `exec`, mantendo o marcador da copia visivel no
# proprio argv.
#
# Por que existe: o marcador da copia (`BALCAO_COPIA=<slug>`) e o que permite
# reconhecer os servicos desta copia depois, mesmo se o PID for reutilizado — ele
# precisa estar na linha de comando do processo, nao so no ambiente. Um
# `bash -c "BALCAO_COPIA=x npm run start"` NAO serve: o bash faz exec da ultima
# comando e o argv passa a ser o do npm, perdendo o marcador (em `dash` o mesmo
# `sh -c` mantem — ou seja, depender disso seria depender do shell do sistema).
# Este script nunca faz `exec`: ele cria o filho e espera, entao o argv dele
# segue sendo `<servico.sh> BALCAO_COPIA=<slug> <comando...>`.
#
# Uso: servico.sh <marcador> <comando...>
set -u

marca="${1:-}"
shift || true

if [ -z "$marca" ]; then
  echo "servico.sh: falta o marcador da copia (ex.: BALCAO_COPIA=balcao-abc123)" >&2
  exit 2
fi
if [ "$#" -eq 0 ]; then
  echo "servico.sh: falta o comando a executar" >&2
  exit 2
fi

# O filho tambem ve o marcador no ambiente, alem de ele estar no nosso argv.
export "$marca"

"$@" &
filho=$!

# Repassa o sinal de termino para o filho e espera por ele.
trap 'kill "$filho" 2>/dev/null' TERM INT

wait "$filho"
