#!/usr/bin/env bash
# Sobe UMA copia do Balcao a partir de um clone limpo, em um unico comando:
# instala dependencias, aloca portas, escreve os .env, sobe o Postgres, migra,
# carrega a seed e sobe API, worker e front em background.
#
# Idempotente: rodar de novo, sem derrubar antes, reusa as mesmas portas e os
# processos vivos, nao duplica a seed e nao deixa orfaos.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=scripts/lib.sh
. "$SCRIPT_DIR/lib.sh"

ROOT="$(repo_root)"
cd "$ROOT"

DEV_DIR="$ROOT/.dev"
RUN_DIR="${BALCAO_RUN_DIR:-$DEV_DIR/run}"
LOG_DIR="$DEV_DIR/logs"
UPLOAD_DIR="$DEV_DIR/uploads"
PORTS_FILE="$DEV_DIR/ports.env"
mkdir -p "$RUN_DIR" "$LOG_DIR" "$UPLOAD_DIR"

SLUG="$(copy_slug "$ROOT")"
PROJECT="balcao-$SLUG"
# Marcador que vai na linha de comando de cada servico desta copia: e o que
# permite reconhecer os processos como nossos depois (mesmo com PID reutilizado).
MARCA="$(copy_marker "$SLUG")"
DB_NAME="balcao"
DB_USER="balcao"
DB_PASS="balcao"

echo "==> copia $PROJECT (slug $SLUG)"

# Instala as dependencias respeitando o lockfile. Pula se ja instaladas, para
# nao apagar um node_modules em uso por uma copia ja no ar.
install_deps() {
  local dir="$1"
  if [ -d "$dir/node_modules" ] && [ -e "$dir/package-lock.json" ] \
     && [ "$dir/package-lock.json" -ot "$dir/node_modules" ]; then
    echo "    deps ja instaladas em $dir"
    return 0
  fi
  echo "    npm ci em $dir"
  ( cd "$dir" && npm ci --no-audit --no-fund )
}

# Sobe um processo em background com nohup, pidfile em .dev/run e log em
# .dev/logs. A decisao de "ja esta no ar" e por IDENTIDADE do processo (PID +
# inicio): o start_bg de lib.sh so considera no ar um pidfile desta copia e
# substitui pidfile obsoleto/estrangeiro. Ver scripts/lib.sh.

# --- 1. portas ------------------------------------------------------------
COPY_SLUG=""; API_PORT=""; WEB_PORT=""; POSTGRES_PORT=""
if [ -f "$PORTS_FILE" ]; then
  # shellcheck disable=SC1090
  . "$PORTS_FILE"
fi

reuse=1
[ "${COPY_SLUG:-}" = "$SLUG" ] || reuse=0
[ -n "${API_PORT:-}" ] || reuse=0
[ -n "${WEB_PORT:-}" ] || reuse=0
[ -n "${POSTGRES_PORT:-}" ] || reuse=0

if [ "$reuse" = 1 ]; then
  # Reusa só se a porta estiver livre ou ocupada por algo NOSSO: pidfile desta
  # copia (conferido por IDENTIDADE — marcador da copia + inicio do processo —
  # para nao confundir com PID reutilizado) ou o postgres do projeto docker.
  # Sem o marcador, um servidor alheio na porta faria o `up` anunciar sucesso e
  # deixar a API morrer com EADDRINUSE.
  portas_reaproveitaveis "$RUN_DIR" "$MARCA" "$PROJECT" "$API_PORT" "$WEB_PORT" "$POSTGRES_PORT" || reuse=0
fi

if [ "$reuse" = 1 ]; then
  echo "==> portas reaproveitadas de .dev/ports.env"
else
  API_PORT="$(pick_free_port "")"
  WEB_PORT="$(pick_free_port "$API_PORT")"
  POSTGRES_PORT="$(pick_free_port "$API_PORT $WEB_PORT")"
  echo "==> portas novas alocadas"
fi

write_env "$PORTS_FILE" \
  "COPY_SLUG=$SLUG" \
  "API_PORT=$API_PORT" \
  "WEB_PORT=$WEB_PORT" \
  "POSTGRES_PORT=$POSTGRES_PORT"

echo "    api=$API_PORT  web=$WEB_PORT  postgres=$POSTGRES_PORT"

# --- 2. dependencias ------------------------------------------------------
# A raiz tem as ferramentas dos gates (eslint, knip, dependency-cruiser): e o
# que o hook de pre-commit usa. Sem isso, um clone limpo nao consegue rodar
# `npm run gates` nem commitar.
echo "==> instalando dependencias"
install_deps "$ROOT"
install_deps "$ROOT/api"
install_deps "$ROOT/web"

echo "==> gerando o Prisma Client"
( cd "$ROOT/api" && npx prisma generate )

# --- 3. arquivos de ambiente ----------------------------------------------
echo "==> escrevendo api/.env e web/.env.local"
DATABASE_URL="postgresql://$DB_USER:$DB_PASS@localhost:$POSTGRES_PORT/$DB_NAME"
DATABASE_URL_TEST="postgresql://$DB_USER:$DB_PASS@localhost:$POSTGRES_PORT/${DB_NAME}_test"

# api/.env alimenta exatamente os nomes lidos em api/src/config/env.ts.
write_env "$ROOT/api/.env" \
  "NODE_ENV=development" \
  "DATABASE_URL=$DATABASE_URL" \
  "DATABASE_URL_TEST=$DATABASE_URL_TEST" \
  "JWT_SECRET=dev-secret" \
  "AI_MODE=fake" \
  "OPENAI_API_KEY=" \
  "UPLOAD_DIR=$UPLOAD_DIR" \
  "PORT=$API_PORT" \
  "CORS_ORIGIN=http://localhost:$WEB_PORT" \
  "TRIAGE_INTERVAL_MS=2000"

# web/.env.local injeta o endereco da API desta copia (VITE_API_URL) e a porta
# do Vite (VITE_PORT). O .env.local ja esta no .gitignore.
write_env "$ROOT/web/.env.local" \
  "VITE_API_URL=http://localhost:$API_PORT" \
  "VITE_PORT=$WEB_PORT"

# --- 4. postgres ----------------------------------------------------------
export POSTGRES_PORT
echo "==> subindo o Postgres ($PROJECT na porta $POSTGRES_PORT)"
docker compose -p "$PROJECT" up -d

echo "==> aguardando o Postgres aceitar conexoes"
ok=0
for _ in $(seq 1 60); do
  if docker compose -p "$PROJECT" exec -T db pg_isready -U "$DB_USER" >/dev/null 2>&1; then
    ok=1
    break
  fi
  sleep 1
done
if [ "$ok" != 1 ]; then
  echo "ERRO: o Postgres nao ficou pronto" >&2
  exit 1
fi

# --- 5. migracoes e seed --------------------------------------------------
export DATABASE_URL
echo "==> aplicando as migracoes"
( cd "$ROOT/api" && npx prisma migrate deploy )

echo "==> carregando a seed (idempotente)"
( cd "$ROOT/api" && npm run seed )

# --- 6. servicos ----------------------------------------------------------
echo "==> subindo API, worker e front"
start_bg "$RUN_DIR" "$LOG_DIR" api    "$ROOT/api" "$MARCA" npm run start
start_bg "$RUN_DIR" "$LOG_DIR" worker "$ROOT/api" "$MARCA" npm run worker
start_bg "$RUN_DIR" "$LOG_DIR" web    "$ROOT/web" "$MARCA" npm run dev

# A API pode morrer logo depois de subir (porta ocupada, erro de config). Sem
# esta checagem, um servidor alheio respondendo o /api/health faria o `up` sair
# com sucesso mentindo — o pidfile diz se o processo vivo e mesmo desta copia.
if ! pidfile_pertence_a_copia "$RUN_DIR/api.pid" "$MARCA"; then
  echo "ERRO: a API nao subiu (o pidfile nao aponta para processo desta copia). Ultimas linhas do log:" >&2
  tail -n 40 "$LOG_DIR/api.log" >&2 || true
  exit 1
fi

echo "==> aguardando a API responder em http://localhost:$API_PORT/api/health"
if ! wait_for_http "$API_PORT" "/api/health" 120; then
  echo "ERRO: a API nao respondeu. Ultimas linhas do log:" >&2
  tail -n 40 "$LOG_DIR/api.log" >&2 || true
  exit 1
fi

# O health check sozinho nao prova quem respondeu: um servidor alheio na porta
# responde igual. Depois da espera, conferimos que o processo vivo da API ainda
# e' desta copia — se a nossa morreu no meio, o pidfile aponta para processo
# morto (ou alheio) e o `up` nao pode sair com sucesso.
if ! pidfile_pertence_a_copia "$RUN_DIR/api.pid" "$MARCA"; then
  echo "ERRO: a API respondeu, mas o pidfile nao aponta para processo desta copia — quem respondeu nao foi a nossa API." >&2
  tail -n 20 "$LOG_DIR/api.log" >&2 || true
  exit 1
fi

echo "==> aguardando o front responder em http://localhost:$WEB_PORT"
if ! wait_for_http "$WEB_PORT" "/" 120; then
  echo "ERRO: o front nao respondeu. Ultimas linhas do log:" >&2
  tail -n 40 "$LOG_DIR/web.log" >&2 || true
  exit 1
fi

if ! pidfile_pertence_a_copia "$RUN_DIR/worker.pid" "$MARCA"; then
  echo "ERRO: o worker nao subiu. Ultimas linhas do log:" >&2
  tail -n 40 "$LOG_DIR/worker.log" >&2 || true
  exit 1
fi

# --- 7. hook do git -------------------------------------------------------
if git -C "$ROOT" rev-parse --git-dir >/dev/null 2>&1; then
  git -C "$ROOT" config core.hooksPath .githooks || true
  if [ -d "$ROOT/.githooks" ]; then
    echo "==> hook do git ativado (core.hooksPath=.githooks)"
  else
    echo "==> core.hooksPath apontado para .githooks (pasta ainda ausente)"
  fi
fi

# --- 8. resumo ------------------------------------------------------------
cat <<EOF

============================================================
 Balcao no ar — copia $PROJECT
============================================================
 API:      http://localhost:$API_PORT
 Front:    http://localhost:$WEB_PORT
 Banco:    localhost:$POSTGRES_PORT/$DB_NAME  (usuario $DB_USER / senha $DB_PASS)
 Anexos:   $UPLOAD_DIR
 Worker:   ativo (pid $(pidfile_read "$RUN_DIR/worker.pid" 2>/dev/null || echo '?'))
------------------------------------------------------------
 Logs:     $LOG_DIR
 PIDs:     $RUN_DIR
 Derrubar: npm run down
============================================================
EOF
