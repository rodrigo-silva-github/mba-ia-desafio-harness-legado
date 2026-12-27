#!/usr/bin/env bash
# Helpers compartilhados pelos scripts de ambiente do Balcao (up/down).
#
# Portabilidade: roda em Linux e macOS. De proposito NAO usa `ss`, `lsof`,
# `readlink -f` nem `sed -i`, porque nao existem em todo lugar. A deteccao de
# porta livre usa o modulo `net` do Node (dependencia do proprio projeto) e a
# raiz do repositorio e resolvida com `cd ... && pwd -P`.

# --- caminhos -------------------------------------------------------------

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
    const s = net.createServer();
    s.on("error", () => process.exit(1));
    s.listen(Number(process.argv[1]), "127.0.0.1", () => s.close(() => process.exit(0)));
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

# --- processos ------------------------------------------------------------

pid_alive() {
  [ -n "${1:-}" ] && kill -0 "$1" 2>/dev/null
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
