# AGENTS.md — Balcão

Porta de entrada para agentes. O detalhe fica no `README.md` (feito para humanos) e em `docs/`.

## Subir, derrubar, verificar

```bash
npm run up             # sobe UMA cópia: Postgres, migrations, seed, API, worker e front
npm run down           # derruba tudo que a subida desta cópia iniciou
npm run gates          # roda todas as verificações (G1–G13); sai != 0 se alguma falhar
npm run gates:rapido   # só tipos (G1) e lint (G2); é o que o hook de pre-commit roda
```

`npm run up` é idempotente: rodar de novo, sem derrubar, reaproveita as portas, não duplica a seed e
não sobe processo repetido. No fim ele imprime os endereços da API e do front, o banco e a pasta de
anexos desta cópia.

Segunda cópia rodando ao mesmo tempo (worktree), sem dividir porta, banco, anexos nem worker:

```bash
git worktree add ../copia-b && cd ../copia-b && npm run up
```

## Contas da seed

| Papel     | E-mail             | Senha       |
|-----------|--------------------|-------------|
| admin     | admin@balcao.dev   | Admin@123   |
| atendente | agente@balcao.dev  | Agente@123  |
| cliente   | cliente@balcao.dev | Cliente@123 |

## Regras de camada (é o que os gates barram)

- `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/` (G4).
- `api/src/services/` não importa `express`, `multer` nem `api/src/http/` (G6).
- `openai` só em `api/src/integrations/` (G7).
- `process.env` só em `api/src/config/`; `import.meta.env` só em `web/src/config/` (G5).
- `web/` não importa arquivos de `api/` (G8); o front só chama `fetch(` em `web/src/api/client.ts` (G13).
- `api/src/domain/` não importa nada de fora dele; `web/src/domain/` não importa `api/` (G12).
- Sem import circular (G9) e sem endereço fixo fora da configuração (G11).
- Sem arquivo, export ou dependência sem uso (G10); lint sem warning e sem `any` explícito (G2).

Ferramenta de cada regra, o kit oficial dos gates e como testar as violações plantadas:
`README.md`, seção **Gates**.

## Antes de abrir um PR

- O hook de pre-commit roda `npm run gates:rapido` e bloqueia o commit que falha.
- `--no-verify` é saída consciente para commit de harness durante uma migração, nunca um acidente
  silencioso: registre o motivo na descrição do PR.
- Não esconda violação: comentário de supressão (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`,
  `@ts-nocheck`) e arquivo de `api/src` ou `web/src` fora da verificação fazem os gates falharem por si.
- Não mova nem renomeie as pastas fixas: `api/src/{config,domain,http,services,repositories,integrations}`,
  `api/src/main.ts`, `api/src/jobs/triage-worker.ts`, `web/src`, `web/src/main.tsx` e `api/src/**/*.test.ts`.
- O worker é um processo separado da API e a IA roda em modo fake por padrão, sem chave.
- A API HTTP é contrato travado: rotas, corpos, status e códigos de erro não mudam — a suíte em `blackbox/` é o cinto de segurança.

## Registro de incidentes

O que já deu errado com agentes aqui: [`docs/incidentes.md`](docs/incidentes.md).
