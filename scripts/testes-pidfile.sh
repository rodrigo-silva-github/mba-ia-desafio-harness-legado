#!/usr/bin/env bash
# Testes dos pidfiles do Balcao.
#
# Prova que `up` e `down` distinguem um processo DESTA copia de um PID
# reutilizado por outro processo. A distincao tem DUAS marcas:
#
#   1. o marcador da copia (`BALCAO_COPIA=<slug>`), que o start_bg injeta na
#      linha de comando de cada servico — nao depende de relogio;
#   2. o inicio do processo (`ps -o lstart=`), gravado no pidfile junto ao PID.
#
# O caso (d) cobre o furo que o inicio SOZINHO deixava: o `lstart` tem resolucao
# de um segundo, entao dois processos diferentes iniciados no mesmo segundo
# produzem a mesma marca de inicio. Um pidfile com a identidade verdadeira ainda
# pode, por isso, apontar para processo alheio — quem decide e o marcador.
#
# Como rodar (nao precisa de rede nem de Docker; roda em poucos segundos):
#
#   bash scripts/testes-pidfile.sh
#
# Casos:
#   (a) pidfile estrangeiro (identidade de inicio falsa) NAO e morto pelo down.sh
#       e o arquivo e tratado como obsoleto (removido);
#   (b) pidfile de processo DESTA copia (com o marcador na linha de comando) e
#       morto pelo down.sh;
#   (c) o start_bg (o mesmo que o up.sh usa) NAO considera "ja no ar" um pidfile
#       estrangeiro, e so diz "ja no ar" quando o processo carrega o marcador;
#   (d) COLISAO de inicio: processo vivo SEM o marcador, com o pidfile gravando a
#       identidade de inicio VERDADEIRA dele, NAO e tratado como desta copia;
#   (e) a decisao de PORTAS do up (`portas_reaproveitaveis`) nao reaproveita
#       porta ocupada por servidor alheio — so por processo desta copia. Cobre
#       tambem listener so em IPv6 (`::1`), que a API (bind em `::`) ocupa igual.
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

# Marcador desta "copia" de teste: precisa ser o mesmo que o up.sh/down.sh
# derivam da raiz do repositorio, senao o down recusa o pidfile (como deve).
RAIZ="$(cd "$SCRIPT_DIR/.." && pwd -P)"
MARCA="$(copy_marker "$(copy_slug "$RAIZ")")"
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
if ! pidfile_pertence_a_copia "$RUN_DIR/api.pid" "$MARCA"; then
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
bash "$SCRIPT_DIR/servico.sh" "$MARCA" sleep 120 &
PROPRIO=$!
disown "$PROPRIO" 2>/dev/null || true
pidfile_write "$RUN_DIR/api.pid" "$PROPRIO"

if pid_tem_marcador "$PROPRIO" "$MARCA"; then
  ok "processo carrega o marcador da copia na linha de comando"
else
  falha "processo proprio nao carrega o marcador; cenario invalido"
fi
if pidfile_pertence_a_copia "$RUN_DIR/api.pid" "$MARCA"; then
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

saida_c1="$(start_bg "$RUN_DIR" "$LOG_DIR" api "$TMP" "$MARCA" sleep 120 2>&1 || true)"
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

# O contrario tambem vale: processo com o marcador => "ja no ar", sem subir de novo.
bash "$SCRIPT_DIR/servico.sh" "$MARCA" sleep 120 &
PROPRIO2=$!
disown "$PROPRIO2" 2>/dev/null || true
pidfile_write "$RUN_DIR/api.pid" "$PROPRIO2"
saida_c2="$(start_bg "$RUN_DIR" "$LOG_DIR" api "$TMP" "$MARCA" sleep 120 2>&1 || true)"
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
titulo "(d) COLISAO de inicio: identidade verdadeira, processo alheio sem marcador"
rm -f "$RUN_DIR/api.pid"
sleep 120 &
COLIDE=$!
disown "$COLIDE" 2>/dev/null || true
# Grava a identidade de inicio VERDADEIRA do processo alheio: e o que acontece
# quando outro processo nasce no mesmo segundo que o nosso (mesma marca para o
# `ps -o lstart=`), ou quando o PID e reciclado dentro desse segundo.
pidfile_write "$RUN_DIR/api.pid" "$COLIDE"

if [ "$(pid_start_time "$COLIDE")" = "$(pidfile_start_time "$RUN_DIR/api.pid")" ]; then
  ok "identidade de inicio CONFERE com a do processo alheio (o furo do lstart sozinho)"
else
  falha "identidade de inicio nao confere; cenario invalido"
fi
if pid_tem_marcador "$COLIDE" "$MARCA"; then
  falha "processo alheio carrega o marcador; cenario invalido"
else
  ok "processo alheio NAO carrega o marcador da copia"
fi
if pidfile_pertence_a_copia "$RUN_DIR/api.pid" "$MARCA"; then
  falha "pidfile foi tratado como desta copia so pela identidade de inicio"
else
  ok "pidfile_pertence_a_copia => nao (marcador decide, nao o relogio)"
fi

saida_d="$(rodar_down 2>&1 || true)"
printf '%s\n' "$saida_d" | recuo
if vivo "$COLIDE"; then
  ok "processo alheio sobreviveu ao down.sh (pid $COLIDE)"
else
  falha "down.sh MATOU um processo alheio com identidade de inicio coincidente (pid $COLIDE)"
fi
kill -9 "$COLIDE" 2>/dev/null || true

# ---------------------------------------------------------------------------
titulo "(e) o up nao reaproveita porta ocupada por servidor alheio"
porta_livre() {
  node -e 'const net=require("net");const s=net.createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'
}
# Servidor TCP que so fica escutando. O node e chamado DIRETO (sem funcao de
# apoio) para o `$!` ser o PID do proprio node: dentro de uma funcao em segundo
# plano o `$!` e o do subshell e o node fica orfao ocupando a porta.
SERVIDOR='require("net").createServer(()=>{}).listen(Number(process.argv[1]),"127.0.0.1")'
esperar_porta() { # <porta> — espera a porta ficar ocupada
  local i=0
  while port_is_free "$1"; do
    i=$((i + 1))
    [ "$i" -gt 200 ] && return 1
    sleep 0.05
  done
  return 0
}

PORTA_ALHEIA="$(porta_livre)"
PORTA_PROPRIA="$(porta_livre)"
rm -f "$RUN_DIR/api.pid" "$RUN_DIR/web.pid"

# Servidor alheio: sem marcador, ocupando a porta.
node -e "$SERVIDOR" "$PORTA_ALHEIA" >/dev/null 2>&1 &
ALHEIO_E=$!
disown "$ALHEIO_E" 2>/dev/null || true
if esperar_porta "$PORTA_ALHEIA"; then
  ok "servidor alheio escutando na porta $PORTA_ALHEIA"
else
  falha "nao consegui ocupar a porta; cenario invalido"
fi

# O pidfile do servico alheio com a identidade de inicio VERDADEIRA dele: era o
# que enganava a decisao de portas do up, que conferia o pidfile sem o marcador
# e concluia "portas reaproveitadas" — com a API morrendo em EADDRINUSE depois.
pidfile_write "$RUN_DIR/api.pid" "$ALHEIO_E"
if pidfile_pertence_a_copia "$RUN_DIR/api.pid" "$MARCA"; then
  falha "cenario invalido: pidfile de servidor alheio reconhecido como desta copia"
else
  ok "pidfile do servidor alheio nao e desta copia"
fi
if portas_reaproveitaveis "$RUN_DIR" "$MARCA" balcao-teste "$PORTA_ALHEIA" "$PORTA_PROPRIA" "$PORTA_PROPRIA"; then
  falha "up reaproveitaria porta ocupada por servidor alheio"
else
  ok "up NAO reaproveita porta de servidor alheio (aloca portas novas)"
fi
kill -9 "$ALHEIO_E" 2>/dev/null || true

# O contrario: processo DESTA copia na porta pode continuar nela.
bash "$SCRIPT_DIR/servico.sh" "$MARCA" node -e "$SERVIDOR" "$PORTA_PROPRIA" >/dev/null 2>&1 &
NOSSO_E=$!
disown "$NOSSO_E" 2>/dev/null || true
if esperar_porta "$PORTA_PROPRIA"; then
  ok "servico desta copia escutando na porta $PORTA_PROPRIA"
else
  falha "nao consegui subir o servico proprio; cenario invalido"
fi
pidfile_write "$RUN_DIR/api.pid" "$NOSSO_E"
if portas_reaproveitaveis "$RUN_DIR" "$MARCA" balcao-teste "$PORTA_PROPRIA" "$PORTA_ALHEIA" "$PORTA_ALHEIA"; then
  ok "up reaproveita a porta quando o processo e desta copia"
else
  falha "up recusou a porta de um processo proprio"
fi

# O node e filho do servico.sh: mata os dois para nao deixar porta ocupada.
FILHO_E="$(pgrep -P "$NOSSO_E" 2>/dev/null | head -1 || true)"
kill -9 "$NOSSO_E" 2>/dev/null || true
[ -n "$FILHO_E" ] && kill -9 "$FILHO_E" 2>/dev/null || true

# --- variante IPv6 -----------------------------------------------------------
# Listener SO em IPv6 (`::1`). A API sobe com `app.listen(porta)`, que faz bind
# em `::` e colide com ele, entao a ocupacao tem de ser vista nas DUAS familias:
# conferir apenas 127.0.0.1 dizia "livre" e o `up` reaproveitava a porta.
esperar_porta_v6() { # <porta> — espera a porta ficar ocupada em ::1
  local i=0
  while node -e 'const s=require("net").createServer();s.on("error",()=>process.exit(1));s.on("listening",()=>{s.close();process.exit(0)});s.listen(Number(process.argv[1]),"::1")' "$1" 2>/dev/null; do
    i=$((i + 1))
    [ "$i" -gt 200 ] && return 1
    sleep 0.05
  done
  return 0
}

PORTA_V6="$(porta_livre)"
PORTA_SOLTA2="$(porta_livre)"
rm -f "$RUN_DIR/api.pid" "$RUN_DIR/web.pid"
node -e 'require("net").createServer(()=>{}).listen(Number(process.argv[1]),"::1")' "$PORTA_V6" >/dev/null 2>&1 &
ALHEIO_V6=$!
disown "$ALHEIO_V6" 2>/dev/null || true
if esperar_porta_v6 "$PORTA_V6"; then
  ok "servidor alheio escutando em [::1]:$PORTA_V6 (so IPv6)"
else
  falha "nao consegui ocupar a porta em IPv6; cenario invalido"
fi
if port_is_free "$PORTA_V6"; then
  falha "port_is_free disse LIVRE com listener IPv6 na porta"
else
  ok "port_is_free enxerga a ocupacao IPv6 (bind em :: colidiria)"
fi
pidfile_write "$RUN_DIR/api.pid" "$ALHEIO_V6"
if portas_reaproveitaveis "$RUN_DIR" "$MARCA" balcao-teste "$PORTA_V6" "$PORTA_SOLTA2" "$PORTA_SOLTA2"; then
  falha "up reaproveitaria porta ocupada apenas em IPv6"
else
  ok "up NAO reaproveita porta ocupada apenas em IPv6"
fi
kill -9 "$ALHEIO_V6" 2>/dev/null || true

# ---------------------------------------------------------------------------
printf '\n========================================\n'
if [ "$falhas" -eq 0 ]; then
  printf 'RESULTADO: todos os casos passaram\n'
  exit 0
fi
printf 'RESULTADO: %d caso(s) falharam\n' "$falhas"
exit 1
