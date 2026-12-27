# Regras próprias dos gates do Balcão

Além das dez invariantes do enunciado (G1 a G10), o harness trava três desvios
que apareceram de verdade no Balcão. Cada regra traz a motivação e um exemplo de
violação versionado em `gates/violacoes-proprias/` — um arquivo `.modelo` que,
plantado pelo script `gates/verificar-proprias.sh`, faz os gates falharem com a
linha certa e depois é desfeito.

## G11 — Nenhum endereço fixo

**Invariante.** `http://localhost:<porta>`, `127.0.0.1:<porta>`, `0.0.0.0:<porta>`
e as portas literais `4000`, `5173` e `5432` não podem aparecer em `api/src`,
`api/prisma`, `web/src` nem `scripts/`. A exceção são `api/src/config/` e
`web/src/config/`, que definem a própria regra (é de lá que o resto do código
deve tirar porta, host e URL).

**Motivação.** Foi o endereço fixo que impediu duas cópias do Balcão de rodarem
juntas. O CORS estava preso em `http://localhost:5173`, o front chamava
`http://localhost:4000`, a API subia sempre na `4000` e o Postgres era sempre a
`5432`. Subir a segunda cópia virava conflito de porta ou, pior, as duas cópias
conversando com o banco uma da outra. Com o endereço vindo só da configuração
(por variável de ambiente), cada worktree sobe nas suas portas e aponta para o
seu banco.

**Ferramenta.** Script próprio (`gates/rules/regras-proprias.mjs`, função
`regraG11`).

**Exemplo de violação.** `gates/violacoes-proprias/G11-endereco-fixo/` planta
`api/src/services/endereco-fixo.ts` com `http://localhost:4000`.

```bash
bash gates/verificar-proprias.sh G11
```

## G12 — Domínio puro

**Invariante.** `api/src/domain/` não importa nada de fora de `api/src/domain/`
(nem caminho relativo, nem pacote externo). `web/src/domain/` não importa nada
de `api/`.

**Motivação.** Os tipos do domínio vazaram para o front por
`../../../api/src/domain/ticket`. O front passou a depender do código interno da
API — qualquer mudança na forma do domínio quebrava as duas pontas, e o front
não conseguia mais ser publicado sozinho. O domínio é a parte mais estável do
sistema: se ele fica puro, dá para compartilhar ou duplicar os tipos sem arrastar
repositório, HTTP ou Prisma junto.

**Ferramenta.** Script próprio (`gates/rules/regras-proprias.mjs`, função
`regraG12`).

**Exemplo de violação.** `gates/violacoes-proprias/G12-dominio-impuro/` planta
`api/src/domain/impuro.ts` importando `../config/env`.

```bash
bash gates/verificar-proprias.sh G12
```

## G13 — O front só chama `fetch(` em `web/src/api/client.ts`

**Invariante.** Em `web/src`, a chamada `fetch(` só aparece em
`web/src/api/client.ts`.

**Motivação.** A URL da API e o cabeçalho de token estavam duplicados em três
lugares diferentes do front, cada um montando a chamada por conta própria. Isso
já rendeu um `Authorization` esquecido e uma URL com barra a mais. Centralizar
o `fetch` em um cliente único deixa a regra de autenticação e o endereço da API
num só ponto.

**Ferramenta.** Script próprio (`gates/rules/regras-proprias.mjs`, função
`regraG13`).

**Exemplo de violação.** `gates/violacoes-proprias/G13-fetch-fora-do-client/`
planta `web/src/api/extra.ts` chamando `fetch(` fora do cliente.

```bash
bash gates/verificar-proprias.sh G13
```

## Como rodar todos os exemplos

```bash
bash gates/verificar-proprias.sh        # todas as regras próprias
bash gates/verificar-proprias.sh G11    # só uma regra
```

O script exige `git status` limpo (como o `kit-gates/`), planta cada exemplo,
roda os gates e desfaz. Termina com código 0 só quando todas as violações
plantadas são barradas.
