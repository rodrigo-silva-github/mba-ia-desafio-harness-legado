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
`api/src/domain/impuro.ts` importando `../config/env`. A regra varre todas as
extensões de código; `gates/verificar-escopo.sh` cobre o mesmo desvio em `.tsx`
(`api/src/domain/auditoria-g12.tsx`).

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
planta `web/src/api/extra.ts` chamando `fetch(` fora do cliente. A regra varre
todas as extensões de código; `gates/verificar-escopo.sh` cobre o mesmo desvio em
`.js` (`web/src/auditoria-g13.js`).

```bash
bash gates/verificar-proprias.sh G13
```

## Escopo e extensões das verificações

Cada regra varre **todas** as extensões de código (`.ts`, `.tsx`, `.mts`, `.cts`,
`.js`, `.jsx`, `.mjs`, `.cjs`) nas pastas que descreve — trocar a extensão do arquivo não é um
jeito de escapar da verificação. Em especial:

- **G5** usa a árvore sintática do TypeScript (`typescript` de `api/node_modules`
  e `web/node_modules`), não regex: pega, na API, `process.env`, `process['env']`,
  `process?.['env']`, `process.env?.X`, `(process as any).env`,
  `const { env } = process`, `globalThis.process.env`, os **aliases** de `process`
  (`const runtime = process; runtime.env`), os **containers literais**
  (`const e = [process]; e[0].env`, `const o = { p: process }; o.p.env`, o aninhado
  `const w = { nested: [process] }; w.nested[0].env`, a propriedade abreviada
  `const w = { fonte }; w.fonte.env` e o spread
  `const w = { ...{ nested: [process] } }; w.nested[0].env`), as **funções que
  devolvem o alvo** (`const pega = () => process; pega().env`,
  `function pega() { return process }`), a **função que devolve um container do
  alvo** (`const criar = () => ({ nested: [process] }); criar().nested[0].env`) e o
  **parâmetro com valor padrão** (`function f(x = process) { return x.env.X }`) — todos com fecho transitivo
  **por escopo léxico** dentro do arquivo, repetido até parar de crescer; no
  front, `import.meta.env`, `import.meta['env']` e as combinações de optional
  chaining. O fecho guarda o **caminho** de cada alvo dentro do container
  (`.nested[0]`, `.fonte`), não só o nome da raiz: assim
  `{ fonte: process, config: { env: 'modo-local' } }` acusa `wrapped.fonte.env` e
  não acusa `wrapped.config.env`. Cada nome resolve no escopo mais interno que o
  declara (função, bloco, raiz), então um parâmetro `runtime` sombreia o alias de
  fora: `read(runtime: { env: string }) { return runtime.env }` não é acusado,
  e `var` pertence ao escopo de função. Os dois tetos da análise são derivados do
  próprio arquivo, não números fixos: o percurso do literal é estrutural (sem teto
  de profundidade, então aninhamento fundo cai) e a repetição do fecho para quando
  o resultado para de mudar, com teto de rodadas proporcional ao tamanho do
  arquivo — cadeia longa de ligações em ordem reversa cai, e o teto, se atingido,
  sai como AVISO, nunca em silêncio. Sem o pacote
  `typescript`, a G5 emite AVISO (o comando falha alto, nunca em silêncio).
  Fica **fora**, por limite declarado: fluxo entre funções (`f(process)`), chave
  dinâmica (`x[chave]`) e container que se refere a si mesmo além do teto de
  caminho derivado do arquivo — o conjunto de caminhos seria infinito, e o corte
  é avisado, nunca silencioso.
- **G8/G4/G6/G7/G9** (dependency-cruiser) varrem a raiz de `api/` e `web/`, não só
  `src/`: qualquer arquivo de `web/` que importe `api/` é barrado.
- **G10** (knip) cobre `api/src` e `web/src` inteiros, em todas as extensões.
- **G12** varre `api/src/domain/` e `web/src/domain/` em todas as extensões.
- **G13** varre `web/src/` em todas as extensões.

O `gates/verificar-escopo.sh` planta um exemplo versionado de cada um desses
escapes (arquivos `.modelo` em `gates/violacoes-escopo/`) e confere que os gates
barram **todos** os arquivos do caso. Cada caso pode trazer também um
**controle negativo** em `controle/`: um arquivo plantado junto que o gate não
pode acusar. Sem ele, uma regra larga demais passa no teste trocando falso
negativo por falso positivo (foi o caso do `.env` de propriedade irmã no G5,
`gates/violacoes-escopo/G5-container-irmao/`).

```bash
bash gates/verificar-escopo.sh        # todos os escopos
bash gates/verificar-escopo.sh G5     # só uma regra
```

## Como rodar todos os exemplos

```bash
bash gates/verificar-proprias.sh        # motivações das regras próprias (G11–G13)
bash gates/verificar-proprias.sh G11    # só uma regra
bash gates/verificar-escopo.sh          # escopo/extensões (G5, G8, G12, G13)
bash gates/verificar-escopo.sh G5       # só uma regra
```

Os dois scripts exigem `git status` limpo (como o `kit-gates/`), plantam cada
exemplo, rodam os gates e desfazem, deixando o repositório limpo. Terminam com
código 0 só quando todas as violações plantadas são barradas.
