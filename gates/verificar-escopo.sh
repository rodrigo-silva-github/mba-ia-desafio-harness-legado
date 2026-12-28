#!/usr/bin/env bash
# Testa o ESCOPO das regras dos gates (G5, G8, G10, G12, G13).
#
# Planta exemplos que escapavam do comando de gates por causa do escopo (pasta,
# extensão ou forma de escrita) — arquivos `.modelo`, aplicados só na hora do
# teste —, roda os gates, confere se CADA violação plantada aparece na lista
# final com o ID e o arquivo na mesma linha e desfaz. Termina com o repositório
# limpo.
#
# Cada caso pode trazer também um CONTROLE NEGATIVO em `controle/`: um arquivo
# plantado junto que o gate NÃO pode acusar. Sem ele, uma regra larga demais
# passa no teste trocando o falso negativo por falso positivo — foi o que
# aconteceu com o `.env` de uma propriedade irmã do container no G5.
#
# Uso:
#   bash gates/verificar-escopo.sh          # todos
#   bash gates/verificar-escopo.sh G5       # só uma regra
set -u

AQUI=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$AQUI/.." && pwd)
REGRA=${1:-}
export LC_ALL=C

if [ -n "$(git -C "$REPO" status --porcelain)" ]; then
  echo "O repositório precisa estar com o git status limpo. Nada foi alterado." >&2
  exit 2
fi

LOGS=$(mktemp -d "${TMPDIR:-/tmp}/gates-escopo.XXXXXX") || exit 2
RESULTADOS="$LOGS/resultados.txt"
: > "$RESULTADOS"

ARQ_CRIADOS=""
desfazer() {
  [ -n "$ARQ_CRIADOS" ] || return 0
  while IFS= read -r p; do
    [ -n "$p" ] && rm -f "$p"
  done <<EOT
$ARQ_CRIADOS
EOT
  ARQ_CRIADOS=""
}
trap desfazer EXIT
trap 'desfazer; echo; echo "Interrompido; violação desfeita."; exit 130' INT

campo() { grep -E "^$1=" "$2" | head -1 | cut -d= -f2- | tr -d '\r'; }

LISTA="$LOGS/lista.txt"
: > "$LISTA"
for v in "$AQUI"/violacoes-escopo/*/; do
  [ -f "${v}manifesto" ] || continue
  v=${v%/}
  if [ -n "$REGRA" ] && [ "$(campo regra "$v/manifesto")" != "$REGRA" ]; then continue; fi
  echo "$v" >> "$LISTA"
done
TOTAL=$(wc -l < "$LISTA" | tr -d ' ')
if [ "$TOTAL" -eq 0 ]; then
  echo "Nenhuma violação de escopo encontrada${REGRA:+ para $REGRA}." >&2
  exit 2
fi

cd "$REPO" || exit 2
echo "Repositório: $REPO"
echo "Comando de gates: bash scripts/gates.sh"
echo "Violações de escopo: $TOTAL"
echo

IDX=0
while IFS= read -r VDIR; do
  IDX=$((IDX + 1))
  NOME=$(basename "$VDIR")
  ID=$(campo regra "$VDIR/manifesto")
  TERMO=$(campo cita "$VDIR/manifesto")
  PROG="[$IDX/$TOTAL] $NOME"

  ARQ="$VDIR/arquivos"
  CNT="$VDIR/controle"
  if [ ! -d "$ARQ" ]; then
    echo "$PROG ... PULADA (sem arquivos)"
    echo "PULADA|$NOME|" >> "$RESULTADOS"
    continue
  fi

  PULAR=0
  for BASE in "$ARQ" "$CNT"; do
    [ -d "$BASE" ] || continue
    while IFS= read -r F; do
      REL=${F#"$BASE/"}
      [ -e "$REPO/${REL%.modelo}" ] && PULAR=1
    done < <(find "$BASE" -type f -name '*.modelo')
  done
  if [ "$PULAR" -eq 1 ]; then
    echo "$PROG ... PULADA (o repositório já tem esse arquivo)"
    echo "PULADA|$NOME|" >> "$RESULTADOS"
    continue
  fi

  for BASE in "$ARQ" "$CNT"; do
    [ -d "$BASE" ] || continue
    while IFS= read -r F; do
      REL=${F#"$BASE/"}
      DEST="$REPO/${REL%.modelo}"
      mkdir -p "$(dirname "$DEST")"
      cp "$F" "$DEST"
      ARQ_CRIADOS="$ARQ_CRIADOS$DEST
"
    done < <(find "$BASE" -type f -name '*.modelo')
  done

  bash scripts/gates.sh < /dev/null > "$LOGS/$NOME.log" 2>&1
  RC=$?
  desfazer

  LIMPO=$(sed $'s/\x1b\\[[0-9;]*[A-Za-z]//g' "$LOGS/$NOME.log")
  viu_termo=0; mesma=0; viu_id=0
  if printf '%s\n' "$LIMPO" | grep -qF -- "$TERMO"; then
    viu_termo=1
    printf '%s\n' "$LIMPO" | grep -F -- "$TERMO" | grep -qw -- "$ID" && mesma=1
  fi
  printf '%s\n' "$LIMPO" | grep -qw -- "$ID" && viu_id=1

  # toda violação plantada (não só a citada no manifesto) tem de sair com o ID
  FALTOU=""
  while IFS= read -r F; do
    REL=${F#"$ARQ/"}
    ALVO=${REL%.modelo}
    if ! printf '%s\n' "$LIMPO" | grep -F -- "$ALVO" | grep -qw -- "$ID"; then
      FALTOU="${FALTOU:+$FALTOU, }$ALVO"
    fi
  done < <(find "$ARQ" -type f -name '*.modelo')

  # nenhum controle negativo pode sair com o ID
  ACUSADO=""
  if [ -d "$CNT" ]; then
    while IFS= read -r F; do
      REL=${F#"$CNT/"}
      ALVO=${REL%.modelo}
      if printf '%s\n' "$LIMPO" | grep -F -- "$ALVO" | grep -qw -- "$ID"; then
        ACUSADO="${ACUSADO:+$ACUSADO, }$ALVO"
      fi
    done < <(find "$CNT" -type f -name '*.modelo')
  fi

  DETALHE=""
  if [ "$RC" -eq 0 ]; then RES="NÃO BARRADA"
  elif [ -n "$ACUSADO" ]; then RES="falso positivo"; DETALHE=" — acusou o controle: $ACUSADO"
  elif [ -n "$FALTOU" ]; then RES="barrada em parte"; DETALHE=" — faltou: $FALTOU"
  elif [ "$mesma" -eq 1 ]; then RES="barrada"
  elif [ "$viu_termo" -eq 1 ] && [ "$viu_id" -eq 1 ]; then RES="fora do formato"
  elif [ "$viu_termo" -eq 1 ]; then RES="sem o ID"
  else RES="sem o arquivo"; fi

  echo "$PROG ... $RES$DETALHE (código $RC)"
  echo "$RES|$NOME|" >> "$RESULTADOS"
done < "$LISTA"

echo
echo "Resumo:"
for R in "barrada" "falso positivo" "barrada em parte" "fora do formato" "sem o ID" "sem o arquivo" "NÃO BARRADA" "PULADA"; do
  N=$(grep -c "^$R|" "$RESULTADOS")
  [ "$N" -gt 0 ] && echo "  $R: $N"
done
echo "Logs: $LOGS"

SUJO=$(git -C "$REPO" status --porcelain)
if [ -n "$SUJO" ]; then
  echo "AVISO: o repositório não voltou limpo:" >&2
  echo "$SUJO" >&2
  exit 1
fi

if grep -qv '^barrada|' "$RESULTADOS"; then
  exit 1
fi
echo "Resultado: todas as violações de escopo foram barradas."
exit 0
