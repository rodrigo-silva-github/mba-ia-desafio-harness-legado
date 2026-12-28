# Balcão

Central de chamados. Clientes abrem chamados, uma IA faz a triagem (categoria e prioridade) em
segundo plano, atendentes assumem, respondem e resolvem, e o admin acompanha as estatísticas.

- `api/`: API em Express + Prisma e o worker de triagem.
- `web/`: front em React + Vite.
- `blackbox/`: testes caixa-preta da API (precisam da API e do worker no ar).
- `scripts/`, `gates/`: o harness — subir, derrubar e verificar.

## Como rodar

**Pré-requisitos:** Node.js 22 ou superior, Docker com `docker compose` e Git. Nada além disso: as
ferramentas de desenvolvimento (lint, gates) são instaladas pelo próprio comando de subida.

```bash
npm run up      # sobe TUDO a partir de um clone limpo; nenhum outro passo
npm run down    # derruba tudo que esta cópia iniciou
npm run gates   # roda todas as verificações (G1 a G13)
```

`npm run up` faz, nesta ordem: instala as dependências (raiz, `api/` e `web/`, respeitando os
lockfiles), gera o Prisma Client, aloca portas livres, escreve os arquivos de ambiente, sobe o
Postgres, aplica as migrations, carrega a seed e sobe API, worker e front em segundo plano.

Ao terminar, ele informa:

```
 API:      http://localhost:<porta>     Front:  http://localhost:<porta>
 Banco:    localhost:<porta>/balcao     (usuario balcao / senha balcao)
 Anexos:   <copia>/.dev/uploads
```

Rodar `npm run up` de novo, sem derrubar antes, é seguro: as portas são reaproveitadas, a seed não
duplica e nenhum processo sobe duas vezes. Tudo que a cópia gera fica em `.dev/` (portas, PIDs,
logs, anexos), que é ignorado pelo Git — o passo a passo antigo, de seis comandos em três terminais,
não existe mais.

**Duas cópias ao mesmo tempo.** Cada cópia (worktree) recebe portas, banco, pasta de anexos e worker
próprios, e o front de cada uma fala com a API da própria cópia:

```bash
git worktree add ../copia-b && cd ../copia-b && npm run up
npm run down      # derruba só esta cópia; a outra continua respondendo
```

## Contas da seed

| Papel     | E-mail             | Senha       |
|-----------|--------------------|-------------|
| admin     | admin@balcao.dev   | Admin@123   |
| atendente | agente@balcao.dev  | Agente@123  |
| cliente   | cliente@balcao.dev | Cliente@123 |

A IA roda em modo fake por padrão (`AI_MODE=fake`): classifica por palavras-chave e não precisa de
chave nenhuma. Para usar a OpenAI, coloque `AI_MODE=openai` e preencha `OPENAI_API_KEY` no `.env`.

## Gates

Um comando (`npm run gates`) roda todas as verificações, sem parar na primeira falha, e termina com
uma linha por violação — o ID da regra e o arquivo (ex.: `G4 api/src/http/routes/stats.ts`). Para
dependência declarada sem uso, a linha traz também o nome da dependência
(ex.: `G10 api/package.json left-pad`). Sai com código diferente de zero se qualquer regra falhar.

| ID  | Invariante | Ferramenta |
|-----|------------|------------|
| G1  | Zero erro de tipo em `api/` e em `web/` | `tsc --noEmit` |
| G2  | Lint sem erro e sem warning (variável/import sem uso e `any` explícito) | ESLint com typescript-eslint — qualquer aviso conta como violação |
| G3  | Testes unitários de `api/src/**/*.test.ts` rodam e passam | Vitest |
| G4  | Nada em `api/src/http/` importa `@prisma/client` nem `api/src/repositories/` | dependency-cruiser |
| G5  | `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/` | script próprio (AST do TypeScript) |
| G6  | Nada em `api/src/services/` importa `express`, `multer` ou `api/src/http/` (inclusive só tipo) | dependency-cruiser |
| G7  | O pacote `openai` só é importado em `api/src/integrations/` | dependency-cruiser |
| G8  | Nada em `web/` importa arquivos de `api/` (inclusive só tipo) | dependency-cruiser |
| G9  | Nenhum import circular em `api/src/` nem em `web/src/` | dependency-cruiser |
| G10 | Nenhum arquivo, export (inclusive de tipo) ou dependência declarada sem uso | knip |
| G11 | Nenhum endereço fixo (`host:porta`, portas `4000`/`5173`/`5432`) fora da configuração | script próprio |
| G12 | Domínio puro: `api/src/domain/` e `web/src/domain/` não importam código de fora | script próprio |
| G13 | O front só chama `fetch(` em `web/src/api/client.ts` | script próprio |

G11 a G13 são as regras próprias deste harness. A motivação de cada uma e o exemplo de violação
versionado estão em [`gates/REGRAS-PROPRIAS.md`](gates/REGRAS-PROPRIAS.md).

**Aplicar o exemplo de violação das regras próprias.** Cada regra própria traz um exemplo versionado
em `gates/violacoes-proprias/<regra>/` (arquivos `.modelo`, aplicados só durante o teste):

```bash
bash gates/verificar-proprias.sh        # todas as regras próprias
bash gates/verificar-proprias.sh G11    # só uma regra
```

O script exige `git status` limpo, planta cada violação, roda os gates, confere que a lista final traz
o ID e o arquivo na mesma linha e desfaz tudo. Termina com código 0 só quando todas são barradas.

**Escopo e extensões.** Toda regra varre **todas** as extensões de código (`.ts`, `.tsx`, `.js`,
`.jsx`, `.mjs`, `.cjs`, `.mts`, `.cts`) nas pastas que descreve, e nenhuma pasta fixa fica fora: trocar a extensão ou
sair de `src/` não escapa da verificação — a lista é **uma só** (`gates/rules/util.mjs`), para não voltar a
divergir entre scanners. A G5 usa a árvore sintática do TypeScript e resolve o alvo por fecho transitivo
dentro do arquivo: `process?.['env']`, `(process as any).env`, `const { env } = process`,
`globalThis.process.env`, `import.meta['env']`, alias (`const runtime = process; runtime.env`),
**container literal** — guardando o **caminho** de cada alvo dentro do literal, não só o nome do
container: `const e = [process]; e[0].env`, `const o = { p: process }; o.p.env`, aninhado
(`const w = { nested: [process] }; w.nested[0].env`), propriedade abreviada
(`const w = { fonte }; w.fonte.env`) e spread (`const w = { ...{ nested: [process] } }; w.nested[0].env`) —,
**função que devolve o alvo** (`const pega = () => process; pega().env`, `function pega() { return process }`),
**função que devolve um container do alvo**
(`const criar = () => ({ nested: [process] }); criar().nested[0].env`) e parâmetro com valor padrão
(`function f(x = process) { return x.env.X }`); G4/G6/G7/G8/G9 varrem a raiz de `api/` e `web/`;
a G10 cobre `api/src` e `web/src` inteiros; a G11 varre a mesma lista de extensões. O fecho é **por escopo
léxico**, não por arquivo: cada nome resolve no escopo mais interno que o declara, então um parâmetro
`runtime` sombreia o alias de fora (`read(runtime: { env: string }) { return runtime.env }` não é acesso ao
ambiente) e o alias de fora continua valendo do lado de dentro. O percurso do literal é estrutural, **sem teto
de profundidade**, e a cadeia de ligações repete até parar de crescer — os dois tetos (profundidade e rodadas)
são derivados do próprio arquivo, não números fixos: seguir o caminho, em vez
de marcar a raiz do container, é o que mantém a regra precisa nos dois sentidos:
`{ fonte: process, config: { env: 'modo-local' } }` acusa `wrapped.fonte.env` e **não** acusa
`wrapped.config.env`, que não é acesso ao ambiente. O que **fica fora** é
declarado, não escondido: fluxo entre funções (`f(process)`), chave dinâmica (`x[chave]`) e container que se
refere a si mesmo além do teto de caminho derivado do arquivo (o conjunto de caminhos é infinito; o corte é
**avisado**, nunca silencioso) — análise interprocedural está fora do que um scanner de gate faz. O
`gates/verificar-escopo.sh` prova cada um desses escopos, no mesmo formato do `kit-gates/`, e cada caso pode
trazer um **controle negativo** em `controle/` — um arquivo plantado junto que o gate **não** pode acusar —,
para uma regra larga demais não passar no teste trocando falso negativo por falso positivo:

```bash
bash gates/verificar-escopo.sh        # todos os escopos
bash gates/verificar-escopo.sh G5     # só uma regra
```

**Kit oficial dos gates.** O repositório traz o `kit-gates/`, que planta violações de G1 a G10, uma de
cada vez, e testa o comando de gates:

```bash
bash kit-gates/verificar.sh . "npm run gates"
```

**Hook de pre-commit.** O `npm run up` ativa `core.hooksPath=.githooks`. O hook roda
`npm run gates:rapido` (tipos e lint) antes de cada commit e bloqueia o commit que falha.

**Nenhuma violação foi escondida:** não há comentário de supressão (`eslint-disable`, `@ts-ignore`,
`@ts-expect-error`, `@ts-nocheck`) em `api/src/` e `web/src/`, e nenhum arquivo dessas pastas fica
fora das verificações. As únicas exceções são as que definem a própria regra (`api/src/config/` e
`web/src/config/`, nas G5 e G11).

## Testes

```bash
cd api && npm test                   # unitários, ao lado do código, sem banco
cd api && npm run test:integration   # exigem um banco balcao_test migrado
cd blackbox && npm ci && API_URL=<url-da-api-da-sua-copia> npm test   # caixa-preta
```

A suíte caixa-preta é o contrato da API: rotas, corpos, status e códigos de erro não mudam. Rode pelo
script da própria suíte (`npm test`), **não** por `npx vitest run`: o script já passa
`--no-file-parallelism`, e é assim de propósito — os 8 arquivos compartilham o mesmo banco, e em paralelo
as asserções de contagem (`stats.test.ts`, `tickets.test.ts`) veem os chamados que os outros arquivos
criaram no mesmo instante. Rodando em paralelo a suíte falha por interferência, não por defeito do app:
medido na mesma cópia, `npm test` deu 51/51 em duas execuções e `npx vitest run` falhou nas duas.

## Decisões

**Como as cópias foram isoladas.** Tudo que tinha endereço fixo virou configuração: porta da API,
porta do Vite, origem do CORS, `DATABASE_URL`, porta do Postgres e pasta de anexos. Cada cópia se
identifica por um slug derivado do caminho da worktree e guarda o estado em `.dev/` (portas alocadas,
PIDs, logs, anexos). O Postgres sobe no projeto Docker da própria cópia
(`docker compose -p balcao-<slug>`), o que dá um banco por cópia sem disputar porta no host. O
`npm run down` mata os PIDs daquela cópia e derruba só o projeto Docker dela. O worker continua um
processo separado da API, um por cópia.

**Ocupação de porta se confere nas duas famílias.** `port_is_free` testa `127.0.0.1` **e** `::1`: a API
sobe com `app.listen(porta)`, que faz bind em `::` (todas as interfaces), então um listener só em IPv6 já
ocupa a porta — conferir apenas IPv4 fazia o `up` reaproveitar uma porta ocupada e anunciar sucesso com a
API morta em `EADDRINUSE`. Pelo mesmo motivo, o `up` confere o pidfile da API **depois** do health check:
quem respondeu aquele endereço pode não ser a nossa API.

**Como as violações que já existiam foram corrigidas.** Sem mudar comportamento nenhum:
a G4 saiu com uma raiz de composição (`api/src/app/container.ts`) que monta repositórios e serviços
fora de `http/`, com as rotas virando factories; a G6 saiu movendo `HttpError` para
`api/src/domain/errors.ts` e tirando o tipo `Request` do serviço de anexos; a G7 saiu levando o bloco
da OpenAI para `api/src/integrations/` (reaproveitando o `suggestReply`, que estava morto); a G5 saiu
com a configuração central (`api/src/config/env.ts` e `web/src/config/env.ts`); a G8 saiu com tipos
próprios em `web/src/domain/ticket.ts`; a G9 saiu quebrando o ciclo
`ticket-service ↔ notification-service`; a G10 saiu removendo `api/src/utils/legacy-sla.ts`, exports
sem uso e as dependências `lodash` e `axios`; a G2 saiu com ESLint configurado e todos os `any`
explícitos tipados. A suíte caixa-preta **do repositório base** passa contra as duas cópias
(8 arquivos, 51 testes), sem nenhuma chave de IA.

**O que mudou na documentação para agentes.** O `CLAUDE.md` anterior mentia — mandava rodar
`npm run migrate` (script que não existia) e apontava para `api/src/controllers/` e `api/tests/`, que
nunca existiram. Ele saiu de cena e agora só aponta para o [`AGENTS.md`](AGENTS.md), que é índice:
subir, derrubar, gates, contas da seed, regras de camada e onde está o detalhe. Este README é para
humanos; o `AGENTS.md` é o que o agente lê ao abrir a sessão.

## Registro de incidentes

O que já deu errado com agentes neste repositório e o que o harness aprendeu com isso:
[`docs/incidentes.md`](docs/incidentes.md).

## Problemas comuns

- **Porta ocupada**: cada cópia aloca portas livres sozinha. Se uma porta persistida ficou ocupada por
  outro processo, rode `npm run down` e `npm run up`.
- **"Prisma Client did not initialize yet"**: rode `cd api && npx prisma generate` (o `npm run up` já faz).
- **Chamado parado em "Em triagem"**: o worker caiu. Veja `.dev/logs/worker.log` e rode `npm run up` de novo.
- **Quero começar do zero**: `npm run down` e apague a pasta `.dev/` desta cópia.
