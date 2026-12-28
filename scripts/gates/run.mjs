#!/usr/bin/env node
/**
 * Agregador dos gates do Balcão.
 *
 * Roda TODAS as verificações, sem parar na primeira falha, normaliza a saída de
 * cada ferramenta para uma linha por violação (`G<id> <arquivo>` — e, para
 * dependência sem uso, `G<id> <package.json> <dependencia>`) e sai com código
 * diferente de zero se qualquer regra falhar.
 *
 *   node scripts/gates/run.mjs            -> todos os gates
 *   node scripts/gates/run.mjs --rapido   -> só tipos (G1) e lint (G2), para o hook
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { EXTS_CODIGO, varrerArquivos } from '../../gates/rules/util.mjs'
import { regraG11, regraG12, regraG13 } from '../../gates/rules/regras-proprias.mjs'
import { ENV_FERRAMENTAS } from '../../gates/rules/ambiente.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const RAPIDO = process.argv.includes('--rapido')
const LOGS = mkdtempSync(path.join(tmpdir(), 'gates-'))

const violacoes = []
const avisos = []
const resumos = []

const rel = (abs) => path.relative(ROOT, abs).replace(/\\/g, '/')
const add = (id, arquivo, dep) => {
  const r = String(arquivo).replace(/\\/g, '/').replace(/^\.\//, '')
  violacoes.push(dep ? { id, arquivo: r, dep } : { id, arquivo: r })
}

function binPath(base, nome) {
  const p = path.join(base, 'node_modules', '.bin', nome)
  return existsSync(p) ? p : null
}

function exec(cmd, args, { cwd = ROOT, env = {}, rotulo = '' } = {}) {
  const r = spawnSync(cmd, args, {
    cwd,
    env: { ...process.env, ...ENV_FERRAMENTAS, ...env },
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  if (r.error) {
    avisos.push(`${rotulo || path.basename(cmd)}: não foi possível executar (${r.error.message})`)
  }
  return { code: r.status == null ? 1 : r.status, out: r.stdout || '', err: r.stderr || '' }
}

function jsonDe(texto) {
  const t = texto.trim()
  for (const [abre, fecha] of [
    ['[', ']'],
    ['{', '}'],
  ]) {
    const i = t.indexOf(abre)
    const j = t.lastIndexOf(fecha)
    if (i >= 0 && j > i) {
      try {
        return JSON.parse(t.slice(i, j + 1))
      } catch {
        /* tenta o próximo delimitador */
      }
    }
  }
  return null
}

function registrar(id, titulo, ferramenta, antes) {
  const n = violacoes.length - antes
  resumos.push({ id, titulo, ferramenta, n })
}

// ---------------------------------------------------------------------------
// G1 — tipos (tsc --noEmit em api/ e web/)
// ---------------------------------------------------------------------------
function gateG1() {
  const antes = violacoes.length
  for (const projeto of ['api', 'web']) {
    const dir = path.join(ROOT, projeto)
    const tsc = binPath(dir, 'tsc')
    if (!tsc) {
      avisos.push(`G1: tsc não encontrado em ${projeto}/node_modules`)
      continue
    }
    const r = exec(tsc, ['--noEmit', '-p', 'tsconfig.json'], { cwd: dir, rotulo: `tsc (${projeto})` })
    for (const linha of r.out.split('\n')) {
      const m = linha.match(/^(.+?)\(\d+,\d+\):\s+error TS\d+:/)
      if (m) add('G1', rel(path.resolve(dir, m[1])))
    }
  }
  registrar('G1', 'Tipos sem erro', 'tsc --noEmit', antes)
}

// ---------------------------------------------------------------------------
// G2 — lint (eslint --max-warnings=0) + comentários de supressão
// ---------------------------------------------------------------------------
const PADROES_SUPRESSAO = ['eslint-disable', '@ts-ignore', '@ts-expect-error', '@ts-nocheck']

function gateG2() {
  const antes = violacoes.length
  const eslint = binPath(ROOT, 'eslint')
  const alvos = ['api/src', 'api/test', 'api/prisma', 'web/src']
  if (!eslint) {
    avisos.push('G2: eslint não encontrado na raiz (rode npm install na raiz)')
  } else {
    const r = exec(eslint, ['-f', 'json', ...alvos], { rotulo: 'eslint' })
    const relatorio = jsonDe(r.out)
    if (Array.isArray(relatorio)) {
      for (const res of relatorio) {
        if (res.messages && res.messages.length > 0) add('G2', rel(res.filePath))
      }
    } else {
      avisos.push('G2: não foi possível interpretar a saída do eslint')
    }
  }

  // nenhum comentário de supressão pode esconder uma violação em api/src ou web/src
  for (const raiz of ['api/src', 'web/src']) {
    for (const abs of varrerArquivos(path.join(ROOT, raiz), EXTS_CODIGO)) {
      const conteudo = readFileSync(abs, 'utf8')
      if (PADROES_SUPRESSAO.some((p) => conteudo.includes(p))) add('G2', rel(abs))
    }
  }
  registrar('G2', 'Lint sem erro nem warning', 'eslint --max-warnings=0', antes)
}

// ---------------------------------------------------------------------------
// G3 — testes unitários da API (vitest)
// ---------------------------------------------------------------------------
function gateG3() {
  const antes = violacoes.length
  const dir = path.join(ROOT, 'api')
  const vitest = binPath(dir, 'vitest')
  if (!vitest) {
    avisos.push('G3: vitest não encontrado em api/node_modules')
    registrar('G3', 'Testes unitários da API', 'vitest', antes)
    return
  }
  const saida = path.join(LOGS, 'vitest.json')
  exec(vitest, ['run', '--reporter=json', `--outputFile=${saida}`], { cwd: dir, rotulo: 'vitest' })
  let relatorio = null
  try {
    relatorio = JSON.parse(readFileSync(saida, 'utf8'))
  } catch {
    avisos.push('G3: não foi possível ler o relatório do vitest')
  }
  if (relatorio && Array.isArray(relatorio.testResults)) {
    for (const t of relatorio.testResults) {
      if (t.status !== 'passed') add('G3', rel(t.name))
    }
  }
  registrar('G3', 'Testes unitários da API', 'vitest run', antes)
}

// ---------------------------------------------------------------------------
// G4, G6, G7, G8, G9 — arquitetura e ciclos (dependency-cruiser)
// ---------------------------------------------------------------------------
function gateDepCruiser() {
  const antes = violacoes.length
  const dc = binPath(ROOT, 'depcruise')
  if (!dc) {
    avisos.push('G4–G9: dependency-cruiser não encontrado na raiz')
    return
  }
  for (const projeto of ['api', 'web']) {
    const dir = path.join(ROOT, projeto)
    // Varre a RAIZ do projeto (não só `src/`): as regras falam de `web/` e de
    // `api/...`, então nada fora de `src/` pode escapar. `doNotFollow` da config
    // mantém node_modules/dist fora do grafo.
    const r = exec(
      dc,
      [
        dir,
        '--config',
        path.join(ROOT, '.dependency-cruiser.cjs'),
        '--ts-config',
        path.join(dir, 'tsconfig.json'),
        '--output-type',
        'json',
      ],
      { rotulo: `dependency-cruiser (${projeto})` },
    )
    const relatorio = jsonDe(r.out)
    if (!relatorio || !relatorio.summary || !Array.isArray(relatorio.summary.violations)) {
      avisos.push(`G4–G9: não foi possível interpretar a saída do dependency-cruiser (${projeto})`)
      continue
    }
    for (const v of relatorio.summary.violations) {
      const m = String(v.rule && v.rule.name).match(/^G\d+/)
      if (!m) continue
      if (m[0] === 'G9') {
        // ciclo: cada arquivo envolvido vira uma linha
        if (v.from) add('G9', v.from)
        if (v.to && /^(api|web)\//.test(v.to)) add('G9', v.to)
      } else {
        add(m[0], v.from)
      }
    }
  }
}

function gateG4_G9() {
  gateDepCruiser()
  for (const [id, titulo] of [
    ['G4', 'http/ não fala com o banco'],
    ['G6', 'services/ não conhece o transporte'],
    ['G7', 'openai só em integrations/'],
    ['G8', 'web/ não importa api/'],
    ['G9', 'sem import circular'],
  ]) {
    const n = violacoes.filter((v) => v.id === id).length
    resumos.push({ id, titulo, ferramenta: 'dependency-cruiser', n })
  }
}

// ---------------------------------------------------------------------------
// G5 — variáveis de ambiente só na config (análise sintática com a API do
// compilador TypeScript; regex não dá conta de `process?.['env']`,
// `(process as any).env`, `const { env } = process` e afins).
// ---------------------------------------------------------------------------

/** Carrega o pacote `typescript` a partir do node_modules do projeto. */
function carregarTypeScript(dirProjeto) {
  try {
    const req = createRequire(path.join(dirProjeto, 'package.json'))
    const ts = req('typescript')
    return ts && typeof ts.createSourceFile === 'function' ? ts : null
  } catch {
    return null
  }
}

function scriptKindTs(ts, ext) {
  switch (ext) {
    case '.tsx':
      return ts.ScriptKind.TSX
    case '.jsx':
      return ts.ScriptKind.JSX
    case '.js':
    case '.mjs':
    case '.cjs':
      return ts.ScriptKind.JS
    default:
      return ts.ScriptKind.TS
  }
}

/** Desembrulha parênteses, `as`, asserções de tipo e `!` até o núcleo. */
function nucleo(ts, node) {
  let n = node
  while (
    n &&
    (ts.isParenthesizedExpression(n) ||
      ts.isAsExpression(n) ||
      ts.isTypeAssertionExpression(n) ||
      ts.isNonNullExpression(n) ||
      (typeof ts.isSatisfiesExpression === 'function' && ts.isSatisfiesExpression(n)))
  ) {
    n = n.expression
  }
  return n
}

/** Texto de um literal string, dobrando concatenações (`'en'+'v'` -> `env`). */
function textoLiteral(ts, node) {
  const n = nucleo(ts, node)
  if (!n) return null
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const a = textoLiteral(ts, n.left)
    const b = textoLiteral(ts, n.right)
    return a != null && b != null ? a + b : null
  }
  return null
}

/** Identificador cujo texto está no conjunto (uso interno dos fechos de alias). */
function ehIdentificadorEm(ts, node, nomes) {
  const n = nucleo(ts, node)
  return !!n && ts.isIdentifier(n) && nomes.has(n.text)
}

/** `const x = ...` ou `x = ...` -> par { nome, valor } quando a forma casa. */
function parDeLigacao(ts, node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
    return { nome: node.name.text, valor: node.initializer }
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isIdentifier(nucleo(ts, node.left))
  ) {
    return { nome: nucleo(ts, node.left).text, valor: node.right }
  }
  return null
}

/** Literal de array/objeto que contém o alvo (ou um alias dele), em qualquer profundidade. */
function contemAlvo(ts, node, aceita) {
  const n = nucleo(ts, node)
  if (!n) return false
  if (ts.isArrayLiteralExpression(n)) {
    return n.elements.some((el) => aceita(el) || contemAlvo(ts, el, aceita))
  }
  if (ts.isObjectLiteralExpression(n)) {
    return n.properties.some(
      (p) => ts.isPropertyAssignment(p) && (aceita(p.initializer) || contemAlvo(ts, p.initializer, aceita))
    )
  }
  return false
}

/**
 * A RAIZ da cadeia de acesso pertence a um container conhecido?
 * `wrapped.nested[0]` -> raiz `wrapped`; `wrapped` -> `wrapped`. Sem isso,
 * `const wrapped = { nested: [process] }; wrapped.nested[0].env` escapava —
 * o container estava marcado, mas a leitura vinha por um caminho composto.
 * (O caso é conservador de propósito: se o literal contém o alvo em algum
 * lugar, ler `.env` a partir dele é acesso ao ambiente.)
 */
function raizEmCaixas(ts, node, caixas) {
  if (!caixas) return false
  let n = nucleo(ts, node)
  while (n && (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n))) {
    n = nucleo(ts, n.expression)
  }
  return !!n && ts.isIdentifier(n) && caixas.has(n.text)
}

/** Função que devolve o alvo: `() => process` ou `function () { return process }`. */
function devolveAlvo(ts, node, aceita) {
  const n = nucleo(ts, node)
  if (!n || !(ts.isArrowFunction(n) || ts.isFunctionExpression(n))) return false
  if (!ts.isBlock(n.body)) return aceita(n.body)
  return n.body.statements.some((s) => ts.isReturnStatement(s) && s.expression && aceita(s.expression))
}

/** Chamada de uma função que devolve o alvo: `pega()`. */
function ehChamadaDe(ts, node, funcoes) {
  const n = nucleo(ts, node)
  if (!n || !ts.isCallExpression(n) || !funcoes) return false
  const alvo = nucleo(ts, n.expression)
  return !!alvo && ts.isIdentifier(alvo) && funcoes.has(alvo.text)
}

/**
 * Fecho transitivo dos nomes ligados ao alvo DENTRO deste arquivo, em três
 * formas — todas repetidas até parar de crescer, então cadeias de qualquer
 * tamanho caem:
 *
 *   - alias direto: `const runtime = process`, `runtime = process`;
 *   - container: `const embalado = [process]` ou `{ p: process }`, lido depois
 *     como `embalado[0].env` / `embalado.p.env`;
 *   - função que devolve o alvo: `const pega = () => process`, chamada `pega()`.
 *
 * Alias só valem no arquivo em que foram escritos.
 */
function fechoAlias(ts, sourceFile, ehBase, ctx = {}) {
  const saida = { aliases: new Set(), caixas: new Set(), funcoes: new Set() }
  const aceita = (node) =>
    ehBase(ts, node, ctx) ||
    ehIdentificadorEm(ts, node, saida.aliases) ||
    raizEmCaixas(ts, node, saida.caixas) ||
    ehChamadaDe(ts, node, saida.funcoes)
  let mudou = true
  while (mudou) {
    mudou = false
    const marcar = (conjunto, nome) => {
      if (!conjunto.has(nome)) {
        conjunto.add(nome)
        mudou = true
      }
    }
    const visitar = (node) => {
      const par = parDeLigacao(ts, node)
      if (par) {
        if (contemAlvo(ts, par.valor, aceita)) marcar(saida.caixas, par.nome)
        else if (devolveAlvo(ts, par.valor, aceita)) marcar(saida.funcoes, par.nome)
        else if (aceita(par.valor)) marcar(saida.aliases, par.nome)
      }
      ts.forEachChild(node, visitar)
    }
    visitar(sourceFile)
  }
  return saida
}

/** O nó é `globalThis` (ou um alias dele)? */
function ehGlobalThis(ts, node, ctx = {}) {
  const n = nucleo(ts, node)
  if (!n || !ts.isIdentifier(n)) return false
  return n.text === 'globalThis' || (ctx.glob ? ctx.glob.has(n.text) : false)
}

/**
 * O nó é o objeto global `process`: direto, via `globalThis.process` /
 * `globalThis['process']`, por alias do fecho (`const runtime = process`), por
 * container literal (`embalado[0]`, `embalado.p`) ou por chamada da função que
 * o devolve (`pega()`).
 */
function ehProcess(ts, node, ctx = {}) {
  const n = nucleo(ts, node)
  if (!n) return false
  if (ts.isIdentifier(n)) {
    return (
      n.text === 'process' || (ctx.proc ? ctx.proc.has(n.text) : false) || raizEmCaixas(ts, n, ctx.caixas)
    )
  }
  if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
    // `embalado[0]`, `embalado.p`, `embalado.nested[0]` — a raiz e' o container.
    if (raizEmCaixas(ts, n, ctx.caixas)) return true
  }
  if (ehChamadaDe(ts, n, ctx.funcoes)) return true
  if (ts.isPropertyAccessExpression(n) && n.name.text === 'process') return ehGlobalThis(ts, n.expression, ctx)
  if (ts.isElementAccessExpression(n) && textoLiteral(ts, n.argumentExpression) === 'process') {
    return ehGlobalThis(ts, n.expression, ctx)
  }
  return false
}

/**
 * O nó é `import.meta`: direto, por alias (`const m = import.meta`), por
 * container literal (`embalado[0]`) ou por chamada (`pega()`).
 */
function ehImportMeta(ts, node, ctx = {}) {
  const n = nucleo(ts, node)
  if (!n) return false
  if (ts.isMetaProperty(n)) {
    return n.keywordToken === ts.SyntaxKind.ImportKeyword && n.name.text === 'meta'
  }
  if (ts.isIdentifier(n)) {
    return (ctx.meta ? ctx.meta.has(n.text) : false) || raizEmCaixas(ts, n, ctx.metaCaixas)
  }
  if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
    if (raizEmCaixas(ts, n, ctx.metaCaixas)) return true
  }
  return ehChamadaDe(ts, n, ctx.metaFuncoes)
}

/** Acessa `.env` / `['env']` (com ou sem optional chaining) no alvo dado? */
function acessaEnv(ts, node, ehAlvo) {
  if (ts.isPropertyAccessExpression(node) && node.name.text === 'env' && ehAlvo(ts, node.expression)) return true
  if (ts.isElementAccessExpression(node) && ehAlvo(ts, node.expression) && textoLiteral(ts, node.argumentExpression) === 'env') {
    return true
  }
  return false
}

/** `const { env } = process` / `const { env } = import.meta`? */
function desestruturaEnv(ts, node, ehAlvo) {
  if (!ts.isVariableDeclaration(node) || !ts.isObjectBindingPattern(node.name)) return false
  if (!node.initializer || !ehAlvo(ts, node.initializer)) return false
  return node.name.elements.some((el) => {
    if (!ts.isBindingElement(el)) return false
    const chave = el.propertyName || el.name
    return ts.isIdentifier(chave) && chave.text === 'env'
  })
}

/** Percorre a árvore e diz se o arquivo acessa o env do alvo (`process`/`import.meta`). */
function usaEnvDe(ts, sourceFile, ehAlvo) {
  let achou = false
  const visitar = (node) => {
    if (achou) return
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && acessaEnv(ts, node, ehAlvo)) {
      achou = true
      return
    }
    if (desestruturaEnv(ts, node, ehAlvo)) {
      achou = true
      return
    }
    ts.forEachChild(node, visitar)
  }
  visitar(sourceFile)
  return achou
}

function analisaEnv(ts, alvo, excecao, modo) {
  for (const abs of varrerArquivos(path.join(ROOT, alvo), EXTS_CODIGO)) {
    const r = rel(abs)
    if (r.startsWith(excecao)) continue
    const conteudo = readFileSync(abs, 'utf8')
    const sf = ts.createSourceFile(abs, conteudo, ts.ScriptTarget.Latest, true, scriptKindTs(ts, path.extname(abs)))
    // O fecho de alias é por arquivo: `const runtime = process` num arquivo não
    // vale em outro. `globalThis` primeiro porque o fecho de `process` o consulta.
    const ctx = {}
    const glob = fechoAlias(ts, sf, ehGlobalThis)
    ctx.glob = glob.aliases
    const proc = fechoAlias(ts, sf, ehProcess, ctx)
    ctx.proc = proc.aliases
    ctx.caixas = proc.caixas
    ctx.funcoes = proc.funcoes
    const meta = fechoAlias(ts, sf, ehImportMeta, ctx)
    ctx.meta = meta.aliases
    ctx.metaCaixas = meta.caixas
    ctx.metaFuncoes = meta.funcoes
    const ehAlvo = modo === 'meta' ? ehImportMeta : ehProcess
    if (usaEnvDe(ts, sf, (t, n) => ehAlvo(t, n, ctx))) add('G5', r)
  }
}

function gateG5() {
  const antes = violacoes.length

  const tsApi = carregarTypeScript(path.join(ROOT, 'api'))
  if (!tsApi) {
    avisos.push('G5: pacote `typescript` não encontrado em api/node_modules — análise sintática impossível')
  } else {
    analisaEnv(tsApi, 'api/src', 'api/src/config/', 'process')
  }

  const tsWeb = carregarTypeScript(path.join(ROOT, 'web'))
  if (!tsWeb) {
    avisos.push('G5: pacote `typescript` não encontrado em web/node_modules — análise sintática impossível')
  } else {
    analisaEnv(tsWeb, 'web/src', 'web/src/config/', 'meta')
  }

  registrar('G5', 'process.env / import.meta.env só na config', 'script próprio (TypeScript AST)', antes)
}

// ---------------------------------------------------------------------------
// G10 — código e dependências sem uso (knip)
// ---------------------------------------------------------------------------
function gateG10() {
  const antes = violacoes.length
  const knip = binPath(ROOT, 'knip')
  if (!knip) {
    avisos.push('G10: knip não encontrado na raiz')
    registrar('G10', 'Código e dependências sem uso', 'knip', antes)
    return
  }
  for (const ws of ['api', 'web']) {
    const r = exec(knip, ['--config', path.join(ROOT, 'knip.json'), '--workspace', ws, '--reporter', 'json'], {
      rotulo: `knip (${ws})`,
    })
    const relatorio = jsonDe(r.out)
    if (!relatorio) {
      avisos.push(`G10: não foi possível interpretar a saída do knip (${ws})`)
      continue
    }
    for (const f of relatorio.files || []) add('G10', f)
    for (const issue of relatorio.issues || []) {
      if ((issue.exports && issue.exports.length) || (issue.types && issue.types.length)) {
        add('G10', issue.file)
      }
      if (path.basename(issue.file) === 'package.json') {
        for (const d of [...(issue.dependencies || []), ...(issue.devDependencies || [])]) {
          add('G10', issue.file, d.name)
        }
      }
    }
  }
  registrar('G10', 'Código e dependências sem uso', 'knip', antes)
}

// ---------------------------------------------------------------------------
// G11, G12, G13 — regras próprias (script próprio)
// ---------------------------------------------------------------------------
function gateProprias() {
  const antes11 = violacoes.length
  for (const v of regraG11(ROOT)) add('G11', v.arquivo)
  registrar('G11', 'Sem endereço fixo (portas/hosts)', 'script próprio', antes11)

  const antes12 = violacoes.length
  for (const v of regraG12(ROOT)) add('G12', v.arquivo)
  registrar('G12', 'Domínio puro', 'script próprio', antes12)

  const antes13 = violacoes.length
  for (const v of regraG13(ROOT)) add('G13', v.arquivo)
  registrar('G13', 'fetch() só em web/src/api/client.ts', 'script próprio', antes13)
}

// ---------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------
console.log('Gates do Balcão')
console.log('='.repeat(60))
console.log(`Raiz: ${ROOT}`)
console.log(`Modo: ${RAPIDO ? 'rapido (tipos e lint)' : 'completo'}`)
console.log('')

const inicio = Date.now()
gateG1()
gateG2()
if (!RAPIDO) {
  gateG3()
  gateG4_G9()
  gateG5()
  gateG10()
  gateProprias()
}

console.log('Verificações:')
for (const r of resumos) {
  const marca = r.n === 0 ? 'ok' : `${r.n} violação(ões)`
  console.log(`  ${r.id.padEnd(3)} ${r.titulo.padEnd(40)} ${marca}`)
}
console.log('')

// Deduplica e ordena (id numérico crescente, depois caminho)
const visto = new Set()
const lista = []
for (const v of violacoes) {
  const chave = `${v.id} ${v.arquivo} ${v.dep || ''}`
  if (visto.has(chave)) continue
  visto.add(chave)
  lista.push(v)
}
lista.sort((a, b) => {
  const na = parseInt(a.id.slice(1), 10)
  const nb = parseInt(b.id.slice(1), 10)
  if (na !== nb) return na - nb
  if (a.arquivo !== b.arquivo) return a.arquivo < b.arquivo ? -1 : 1
  return (a.dep || '') < (b.dep || '') ? -1 : 1
})

if (avisos.length > 0) {
  console.log('Avisos:')
  for (const a of avisos) console.log(`  ! ${a}`)
  console.log('')
}

console.log(`Violações encontradas (${lista.length}):`)
if (lista.length === 0) {
  console.log('  (nenhuma)')
} else {
  for (const v of lista) {
    console.log(v.dep ? `${v.id} ${v.arquivo} ${v.dep}` : `${v.id} ${v.arquivo}`)
  }
}
console.log('')
console.log(`Tempo: ${((Date.now() - inicio) / 1000).toFixed(1)}s`)
console.log(`Logs das ferramentas: ${LOGS}`)

const falhou = lista.length > 0 || avisos.length > 0
if (falhou) {
  console.log('Resultado: FALHOU')
  process.exit(1)
}
console.log('Resultado: OK')
process.exit(0)
