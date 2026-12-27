#!/usr/bin/env bash
# Testes dos pidfiles do Balcao.
#
# Prova que `up` e `down` distinguem um processo DESTA copia de um PID
# reutilizado por outro processo. A distincao vem da identidade de inicio do
# processo (`ps -o lstart=`), gravada no pidfile junto ao PID por lib.sh.
#
# Como rodar (nao precisa de rede nem de Docker; roda em poucos segundos):
#
#   bash scripts/testes-pidfile.sh
#
# Casos:
#   (a) pidfile estrangeiro (PID vivo de outro processo, identidade diferente)
#       NAO e morto pelo down.sh e o arquivo e tratado como obsoleto (removido);
#   (b) pidfile com a identidade correta de um processo vivo e morto pelo down.sh;
#   (c) o start_bg (o mesmo que o up.sh usa) NAO considera "ja no ar" um pidfile
#       estrangeiro, e so diz "ja no ar" quando a identidade confere.
#
# Sai com codigo != 0 se qualquer caso falhar.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=scripts/lib.sh
. "$SCRIPT_DIR/lib.sh"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/testes-pidfile.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

RUN_DIR="$TMP/run"
LOG_DIR="$TMP/logs"
mkdir -p "$RUN_DIR" "$LOG_DIR"

# O down.sh chama `docker compose ... down`; neutraliza o Docker com um shim no
# PATH, para o teste nao precisar de Docker nem de rede.
mkdir -p "$TMP/bin"
printf '#!/bin/sh\nexit 0\n' > "$TMP/bin/docker"
chmod +x "$TMP/bin/docker"

# Inicio "impossivel": finge um PID reutilizado por outro processo, cuja data de
# inicio nunca bate com a do processo vivo.
IDENTIDADE_FALSA='Thu Jan  1 00:00:00 1970'

falhas=0
titulo() { printf '\n== %s ==\n' "$1"; }
ok()     { printf '  [OK]    %s\n' "$1"; }
falha()  { printf '  [FALHA] %s\n' "$1"; falhas=$((falhas + 1)); }
vivo()   { kill -0 "${1:-}" 2>/dev/null; }
recuo()  { local l; while IFS= read -r l; do printf '    | %s\n' "$l"; done; }

rodar_down() {
  PATH="$TMP/bin:$PATH" BALCAO_RUN_DIR="$RUN_DIR" bash "$SCRIPT_DIR/down.sh"
}

# ---------------------------------------------------------------------------
titulo "(a) pidfile estrangeiro nao e morto pelo down.sh"
sleep 120 &
ESTRANHO=$!
disown "$ESTRANHO" 2>/dev/null || true
printf '%s\n%s\n' "$ESTRANHO" "$IDENTIDADE_FALSA" > "$RUN_DIR/api.pid"

if [ "$(pidfile_start_time "$RUN_DIR/api.pid")" != "$(pid_start_time "$ESTRANHO")" ]; then
  ok "identidade do pidfile difere da do processo vivo (simula PID reutilizado)"
else
  falha "identidade gravada igual a real; cenario invalido"
fi
if ! pidfile_pertence_a_copia "$RUN_DIR/api.pid"; then
  ok "pidfile_pertence_a_copia => nao (tratado como obsoleto/estrangeiro)"
else
  falha "pidfile estrangeiro foi reconhecido como desta copia"
fi

saida_a="$(rodar_down 2>&1 || true)"
printf '%s\n' "$saida_a" | recuo

if vivo "$ESTRANHO"; then
  ok "processo alheio sobreviveu ao down.sh (pid $ESTRANHO)"
else
  falha "down.sh MATOU um processo alheio (pid $ESTRANHO)"
fi
if [ ! -f "$RUN_DIR/api.pid" ]; then
  ok "pidfile estrangeiro removido (tratado como obsoleto)"
else
  falha "pidfile estrangeiro nao foi removido"
fi
kill -9 "$ESTRANHO" 2>/dev/null || true

# ---------------------------------------------------------------------------
titulo "(b) pidfile com identidade correta e morto pelo down.sh"
sleep 120 &
PROPRIO=$!
disown "$PROPRIO" 2>/dev/null || true
pidfile_write "$RUN_DIR/api.pid" "$PROPRIO"

if pidfile_pertence_a_copia "$RUN_DIR/api.pid"; then
  ok "pidfile reconhecido como desta copia"
else
  falha "pidfile com identidade correta NAO foi reconhecido"
fi

saida_b="$(rodar_down 2>&1 || true)"
printf '%s\n' "$saida_b" | recuo
sleep 0.3
if vivo "$PROPRIO"; then
  falha "down.sh NAO matou o processo proprio (pid $PROPRIO)"
  kill -9 "$PROPRIO" 2>/dev/null || true
else
  ok "down.sh matou o processo proprio (pid $PROPRIO)"
fi

# ---------------------------------------------------------------------------
titulo "(c) start_bg/up nao tratam pidfile estrangeiro como 'ja no ar'"
rm -f "$RUN_DIR/api.pid"
sleep 120 &
ESTRANHO2=$!
disown "$ESTRANHO2" 2>/dev/null || true
printf '%s\n%s\n' "$ESTRANHO2" "$IDENTIDADE_FALSA" > "$RUN_DIR/api.pid"

saida_c1="$(start_bg "$RUN_DIR" "$LOG_DIR" api "$TMP" sleep 120 2>&1 || true)"
printf '%s\n' "$saida_c1" | recuo
if printf '%s\n' "$saida_c1" | grep -q "iniciado"; then
  ok "start_bg subiu processo novo (nao tratou o pidfile estrangeiro como ja no ar)"
else
  falha "start_bg NAO subiu processo novo para o pidfile estrangeiro"
fi
if printf '%s\n' "$saida_c1" | grep -q "ja no ar"; then
  falha "start_bg disse 'ja no ar' para um pidfile estrangeiro"
else
  ok "start_bg nao disse 'ja no ar' para o pidfile estrangeiro"
fi
NOVO="$(pidfile_read "$RUN_DIR/api.pid" || true)"
if [ -n "$NOVO" ]; then kill -9 "$NOVO" 2>/dev/null || true; fi

# O contrario tambem vale: identidade correta => "ja no ar", sem subir de novo.
sleep 120 &
PROPRIO2=$!
disown "$PROPRIO2" 2>/dev/null || true
pidfile_write "$RUN_DIR/api.pid" "$PROPRIO2"
saida_c2="$(start_bg "$RUN_DIR" "$LOG_DIR" api "$TMP" sleep 120 2>&1 || true)"
printf '%s\n' "$saida_c2" | recuo
if printf '%s\n' "$saida_c2" | grep -q "ja no ar"; then
  ok "start_bg reconhece como 'ja no ar' um pidfile desta copia"
else
  falha "start_bg nao reconheceu um pidfile com identidade correta"
fi
if [ "$(pidfile_read "$RUN_DIR/api.pid" || true)" = "$PROPRIO2" ]; then
  ok "start_bg nao sobrescreveu o pidfile de um processo proprio"
else
  falha "start_bg sobrescreveu o pidfile de um processo proprio"
fi
kill -9 "$PROPRIO2" 2>/dev/null || true
kill -9 "$ESTRANHO2" 2>/dev/null || true

# ---------------------------------------------------------------------------
printf '\n========================================\n'
if [ "$falhas" -eq 0 ]; then
  printf 'RESULTADO: todos os casos passaram\n'
  exit 0
fi
printf 'RESULTADO: %d caso(s) falharam\n' "$falhas"
exit 1
