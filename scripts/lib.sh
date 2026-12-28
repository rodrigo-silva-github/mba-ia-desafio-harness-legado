#!/usr/bin/env bash
# Helpers compartilhados pelos scripts de ambiente do Balcao (up/down).
#
# Portabilidade: roda em Linux e macOS. De proposito NAO usa `ss`, `lsof`,
# `readlink -f` nem `sed -i`, porque nao existem em todo lugar. A deteccao de
# porta livre usa o modulo `net` do Node (dependencia do proprio projeto) e a
# raiz do repositorio e resolvida com `cd ... && pwd -P`.

# --- caminhos -------------------------------------------------------------

# Pasta deste arquivo (scripts/), resolvida no momento em que ele e carregado.
# Serve para achar os scripts irmaos (ex.: servico.sh) sem depender do diretorio
# de trabalho de quem chamou.
BALCAO_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"

# Raiz do repositorio: uma pasta acima deste arquivo (scripts/).
repo_root() {
  local here
  here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
  (cd "$here/.." && pwd -P)
}

# Slug curto e estavel da copia: hash do caminho absoluto do topo do repositorio
# git. Duas worktrees tem caminhos diferentes e, portanto, slugs diferentes, o
# que isola portas, banco, anexos e o projeto do Docker entre as copias.
copy_slug() {
  local root="${1:-$(repo_root)}"
  local top
  top="$(git -C "$root" rev-parse --show-toplevel 2>/dev/null || true)"
  [ -n "$top" ] || top="$root"
  node -e 'const c=require("crypto");process.stdout.write(c.createHash("sha1").update(process.argv[1]).digest("hex").slice(0,8))' "$top"
}

# --- portas ---------------------------------------------------------------

# Imprime uma porta TCP livre, atribuida pelo SO (bind na porta 0).
free_port() {
  node -e '
    const net = require("net");
    const s = net.createServer();
    s.on("error", () => process.exit(1));
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => process.stdout.write(String(p)));
    });
  '
}

# 0 se a porta estiver livre, 1 caso contrario.
port_is_free() {
  local port="${1:-}"
  [ -n "$port" ] || return 1
  node -e '
    const net = require("net");
    const porta = Number(process.argv[1]);
    // As duas familias: a API sobe com `app.listen(porta)`, que faz bind em `::`
    // (todas as interfaces, IPv4 + IPv6). Um listener so em IPv6 (`::1`) ocupa a
    // porta do mesmo jeito — checar apenas 127.0.0.1 diria "livre" e faria o `up`
    // reaproveitar uma porta ocupada, com a API morrendo em EADDRINUSE.
    const familias = ["127.0.0.1", "::1"];
    const testar = (i) => {
      if (i >= familias.length) process.exit(0);
      const s = net.createServer();
      s.on("error", (err) => {
        if (err.code === "EADDRINUSE") process.exit(1);
        testar(i + 1); // familia indisponivel nesta maquina: segue para a proxima
      });
      s.listen(porta, familias[i], () => s.close(() => testar(i + 1)));
    };
    testar(0);
  ' "$port"
}

# Reserva uma porta livre que nao esteja na lista de excluidas (separadas por
# espaco). Uso: pick_free_port "<portas a evitar>"
pick_free_port() {
  local exclude="${1:-}" p
  while :; do
    p="$(free_port)" || return 1
    case " $exclude " in
      *" $p "*) continue ;;
    esac
    printf '%s' "$p"
    return 0
  done
}

# --- identidade de processo ----------------------------------------------
#
# Um PID sozinho nao identifica um processo: se o processo original morre, o
# sistema pode reutilizar o PID para outro processo (inclusive de outra copia do
# Balcao). Duas marcas juntas resolvem isso:
#
#   1. o marcador da copia (`BALCAO_COPIA=<slug>`), que a subida injeta na linha
#      de comando de cada servico — e o discriminante FORTE, porque o slug e
#      unico por copia e nao depende de relogio;
#   2. o inicio do processo, normalizado (`ps -o lstart=`) — conferencia extra.
#
# Por que nao bastava o inicio sozinho: o `lstart` tem resolucao de UM SEGUNDO
# (e o starttime de /proc, resolucao de tick). Dois processos diferentes
# iniciados no mesmo segundo — ou no mesmo tick — produzem a mesma marca. Sem o
# marcador, um PID reutilizado por outro processo iniciado nesse intervalo
# passaria pela checagem. Com o marcador, nao passa: um processo alheio nao tem
# o slug desta copia na linha de comando.

pid_alive() {
  [ -n "${1:-}" ] && kill -0 "$1" 2>/dev/null
}

# Marcador que identifica esta copia na linha de comando dos servicos.
# Uso: copy_marker <slug>
copy_marker() {
  printf 'BALCAO_COPIA=%s' "${1:-}"
}

# 0 se o processo <pid> carrega o marcador na linha de comando. E o que separa
# "processo desta copia" de "PID reutilizado por qualquer outro processo".
# Uso: pid_tem_marcador <pid> <marcador>
pid_tem_marcador() {
  local pid="${1:-}" marca="${2:-}" cmd
  [ -n "$pid" ] && [ -n "$marca" ] || return 1
  pid_alive "$pid" || return 1
  cmd="$(ps -o command= -p "$pid" 2>/dev/null || true)"
  [ -n "$cmd" ] || return 1
  case "$cmd" in
    *"$marca"*) return 0 ;;
  esac
  return 1
}

# Imprime a data/hora de inicio do processo, normalizada (espacos colapsados e
# sem quebra de linha). Portavel em Linux e macOS; NAO usa /proc. Imprime vazio e
# retorna 1 se o PID nao existir ou ja tiver morrido.
pid_start_time() {
  local pid="${1:-}" bruto norm
  [ -n "$pid" ] || return 1
  bruto="$(ps -o lstart= -p "$pid" 2>/dev/null || true)"
  [ -n "$bruto" ] || return 1
  norm="$(printf '%s' "$bruto" | tr -s '[:space:]' ' ')"
  # Apara espacos das bordas sem word splitting.
  norm="${norm#"${norm%%[![:space:]]*}"}"
  norm="${norm%"${norm##*[![:space:]]}"}"
  [ -n "$norm" ] || return 1
  printf '%s' "$norm"
}

# Grava o pidfile com duas linhas: o PID e, na linha seguinte, a impressao
# digital de inicio do processo. Uso: pidfile_write <arquivo> <pid>
pidfile_write() {
  local file="${1:-}" pid="${2:-}" inicio
  [ -n "$file" ] && [ -n "$pid" ] || return 1
  inicio="$(pid_start_time "$pid" || true)"
  mkdir -p "$(dirname "$file")"
  printf '%s\n%s\n' "$pid" "$inicio" > "$file"
}

# Imprime o PID gravado no pidfile (primeira linha). Vazio/1 se nao houver.
pidfile_read() {
  local file="${1:-}" pid=""
  [ -n "$file" ] && [ -f "$file" ] || return 1
  IFS= read -r pid < "$file" || true
  [ -n "$pid" ] || return 1
  printf '%s' "$pid"
}

# Imprime a impressao digital de inicio gravada no pidfile (segunda linha).
pidfile_start_time() {
  local file="${1:-}" inicio=""
  [ -n "$file" ] && [ -f "$file" ] || return 1
  { IFS= read -r _ || true; IFS= read -r inicio || true; } < "$file"
  [ -n "$inicio" ] || return 1
  printf '%s' "$inicio"
}

# 0 somente se o pidfile aponta para um processo VIVO desta copia: o processo
# tem de carregar o marcador da copia na linha de comando (quando o marcador e
# dado) E ter o mesmo inicio gravado no pidfile. Compara com [ "$a" = "$b" ]
# (sem word splitting, porque o inicio tem espacos).
# Uso: pidfile_pertence_a_copia <arquivo> [marcador]
pidfile_pertence_a_copia() {
  local file="${1:-}" marca="${2:-}" pid gravado atual
  pid="$(pidfile_read "$file" || true)"
  [ -n "$pid" ] || return 1
  pid_alive "$pid" || return 1
  if [ -n "$marca" ]; then
    pid_tem_marcador "$pid" "$marca" || return 1
  fi
  gravado="$(pidfile_start_time "$file" || true)"
  [ -n "$gravado" ] || return 1
  atual="$(pid_start_time "$pid" || true)"
  [ "$gravado" = "$atual" ]
}

# Sobe um processo em background com nohup, gravando o pidfile (PID + inicio) e o
# log, com o marcador da copia injetado na linha de comando. Idempotente por
# IDENTIDADE: so considera no ar um processo vivo que carregue o marcador desta
# copia E cujo inicio bata com o gravado; pidfile obsoleto/estrangeiro (PID
# reutilizado) avisa e e substituido. Uso:
#   start_bg <run_dir> <log_dir> <nome> <workdir> <marcador> <cmd...>
#
# O processo lancado e o scripts/servico.sh com o marcador na frente do comando:
# o marcador fica visivel no `ps -o command=` do processo, que e o que permite
# reconhece-lo depois mesmo se o PID for reutilizado por outro processo. O
# wrapper NAO faz exec de proposito — com exec, o argv passaria a ser o do
# comando e o marcador se perderia.
start_bg() {
  local run_dir="${1:-}" log_dir="${2:-}" name="${3:-}" workdir="${4:-}" marca="${5:-}"; shift 5
  local pidfile="$run_dir/$name.pid" logfile="$log_dir/$name.log" pid
  local wrapper="$BALCAO_LIB_DIR/servico.sh"
  if pidfile_pertence_a_copia "$pidfile" "$marca"; then
    echo "    $name: ja no ar (pid $(pidfile_read "$pidfile"))"
    return 0
  fi
  if [ -f "$pidfile" ]; then
    echo "    $name: pidfile obsoleto/estrangeiro (pid $(pidfile_read "$pidfile" || echo '?')), substituindo"
  fi
  mkdir -p "$run_dir" "$log_dir"
  ( cd "$workdir" || exit 1; nohup bash "$wrapper" "$marca" "$@" >"$logfile" 2>&1 & echo $! >"$pidfile" )
  pid="$(cat "$pidfile")"
  pidfile_write "$pidfile" "$pid"
  echo "    $name: iniciado (pid $pid)"
}

# Mata um PID com verificacao: confere que existe, pede TERM, espera ate 5s e
# escala para KILL se preciso. Silencioso se o PID ja morreu.
kill_pid_verified() {
  local pid="${1:-}"
  [ -n "$pid" ] || return 0
  pid_alive "$pid" || return 0
  kill "$pid" 2>/dev/null || true
  local i=0
  while pid_alive "$pid" && [ "$i" -lt 50 ]; do
    sleep 0.1
    i=$((i + 1))
  done
  if pid_alive "$pid"; then
    kill -9 "$pid" 2>/dev/null || true
  fi
  return 0
}

# Mata a arvore de processos (PID + descendentes), de forma portavel.
# Gara os processos que o npm/tsx/vite criam como filhos.
kill_tree() {
  local pid="${1:-}" child
  [ -n "$pid" ] || return 0
  for child in $(pgrep -P "$pid" 2>/dev/null || true); do
    kill_tree "$child"
  done
  kill_pid_verified "$pid"
}

# Decide se as portas gravadas no arquivo de portas ainda podem ser
# reaproveitadas por ESTA copia. Porta ocupada só conta como nossa se o pidfile
# do servico apontar para processo desta copia (mesmo marcador) — um servidor
# alheio na porta nos faz alocar portas novas, em vez de anunciar sucesso e
# deixar a API morrer com EADDRINUSE.
# Uso: portas_reaproveitaveis <run_dir> <marcador> <projeto_docker> <api> <web> <postgres>
#   0 = pode reaproveitar; 1 = precisa de portas novas
portas_reaproveitaveis() {
  local run_dir="${1:-}" marca="${2:-}" projeto="${3:-}" api="${4:-}" web="${5:-}" pg="${6:-}"
  if ! port_is_free "$api"; then
    pidfile_pertence_a_copia "$run_dir/api.pid" "$marca" || return 1
  fi
  if ! port_is_free "$web"; then
    pidfile_pertence_a_copia "$run_dir/web.pid" "$marca" || return 1
  fi
  if ! port_is_free "$pg"; then
    docker ps --filter "label=com.docker.compose.project=$projeto" --format '{{.Names}}' 2>/dev/null \
      | grep -q . || return 1
  fi
  return 0
}

# --- espera ---------------------------------------------------------------

# Espera uma porta TCP aceitar conexao, testando IPv4 e IPv6 de loopback.
# Uso: wait_for_port <porta> [tentativas]
wait_for_port() {
  local port="$1" tries="${2:-60}" i=0 host
  while [ "$i" -lt "$tries" ]; do
    for host in 127.0.0.1 ::1; do
      if node -e '
        const net = require("net");
        const s = net.connect(Number(process.argv[2]), process.argv[1]);
        s.on("connect", () => { s.end(); process.exit(0); });
        s.on("error", () => process.exit(1));
        s.setTimeout(1000, () => { s.destroy(); process.exit(1); });
      ' "$host" "$port"; then
        return 0
      fi
    done
    sleep 0.5
    i=$((i + 1))
  done
  return 1
}

# Espera uma URL HTTP responder 2xx/3xx, testando IPv4 e IPv6 de loopback (o Vite
# costuma escutar so em ::1). Uso: wait_for_http <porta> <caminho> [tentativas]
wait_for_http() {
  local port="$1" path="${2:-/}" tries="${3:-60}" i=0 host
  while [ "$i" -lt "$tries" ]; do
    for host in 127.0.0.1 ::1; do
      if node -e '
        const http = require("http");
        const req = http.get({ host: process.argv[1], port: Number(process.argv[2]), path: process.argv[3] }, (res) => {
          res.resume();
          process.exit(res.statusCode >= 200 && res.statusCode < 400 ? 0 : 1);
        });
        req.on("error", () => process.exit(1));
        req.setTimeout(1500, () => { req.destroy(); process.exit(1); });
      ' "$host" "$port" "$path"; then
        return 0
      fi
    done
    sleep 0.5
    i=$((i + 1))
  done
  return 1
}

# --- env ------------------------------------------------------------------

# Escreve um arquivo de ambiente a partir de pares "CHAVE=VALOR" passados como
# argumentos (um por argumento). Cria as pastas necessarias e sobrescreve.
write_env() {
  local file="$1"; shift
  mkdir -p "$(dirname "$file")"
  : > "$file"
  local line
  for line in "$@"; do
    printf '%s\n' "$line" >> "$file"
  done
}
