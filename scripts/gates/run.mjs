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

// ---------------------------------------------------------------------------
// Escopos léxicos e ligações
//
// O fecho de nomes é por ESCOPO, não por arquivo: um `runtime` local esconde o
// alias de fora, e a ligação vale do ponto em que foi escrita para dentro.
// ---------------------------------------------------------------------------

/** Funções e blocos abrem escopo; a raiz do arquivo é o escopo externo. */
function abreEscopo(ts, node) {
  return (
    ts.isSourceFile(node) ||
    ts.isBlock(node) ||
    ts.isModuleBlock(node) ||
    ehFuncao(ts, node)
  )
}

function ehFuncao(ts, node) {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  )
}

function novoEscopo(pai, deFuncao) {
  return { pai, nomes: new Map(), deFuncao }
}

/** `var` pertence ao escopo de função mais próximo, não ao bloco. */
function escopoDeVar(escopo) {
  let e = escopo
  while (e.pai && !e.deFuncao) e = e.pai
  return e
}

/**
 * Ligação de nome: `const x = ...`, `x = ...`, parâmetro (`x` ou `x = ...`) e
 * `function x() {}`. Parâmetro sem valor padrão também é ligação — é ele que
 * sombreia o nome de fora.
 */
function ligacaoDe(ts, node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
    const lista = node.parent
    const flags = ts.isVariableDeclarationList(lista) ? lista.flags : 0
    const ehVar = (flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) === 0
    return { nome: node.name.text, valor: node.initializer || null, ehVar, atrib: false }
  }
  if (ts.isParameter(node) && ts.isIdentifier(node.name)) {
    return { nome: node.name.text, valor: node.initializer || null, ehVar: false, atrib: false }
  }
  if (ts.isFunctionDeclaration(node) && node.name && node.body) {
    return { nome: node.name.text, valor: node, ehVar: false, atrib: false }
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isIdentifier(nucleo(ts, node.left))
  ) {
    return { nome: nucleo(ts, node.left).text, valor: node.right, ehVar: false, atrib: true }
  }
  return null
}

/**
 * Ligações declaradas DIRETAMENTE neste escopo (sem entrar em escopo interno,
 * que é visitado como escopo próprio). Declaração de função é o único nome que
 * entra no escopo de fora a partir de um nó que abre escopo.
 *
 * `var` vai para o escopo de função e ATRIBUIÇÃO escreve na variável já
 * declarada, no escopo em que ela vive: `a30 = a29` dentro de um bloco não cria
 * um `a30` novo, ele muda o de fora — é por isso que a leitura depois do bloco
 * vê o valor. Um nome pode ter mais de uma ligação no mesmo escopo (declaração e
 * escritas seguintes), e a resolução devolve todas: vale a união, que é o lado
 * conservador.
 */
function coletarLigacoes(ts, no, escopo, ligacoes) {
  const registrar = (nome, valor, ehVar, atrib) => {
    let alvo = escopo
    if (ehVar) {
      alvo = escopoDeVar(escopo)
    } else if (atrib) {
      for (let e = escopo; e; e = e.pai) {
        if (e.nomes.has(nome)) {
          alvo = e
          break
        }
      }
    }
    const lig = { nome, valor, escopo: alvo }
    ligacoes.push(lig)
    const atual = alvo.nomes.get(nome)
    if (atual) atual.push(lig)
    else alvo.nomes.set(nome, [lig])
  }
  const percorrer = (node) => {
    if (node !== no && abreEscopo(ts, node)) {
      if (ts.isFunctionDeclaration(node)) {
        const l = ligacaoDe(ts, node)
        if (l) registrar(l.nome, l.valor, false, false)
      }
      return
    }
    const l = ligacaoDe(ts, node)
    if (l) registrar(l.nome, l.valor, l.ehVar, l.atrib)
    ts.forEachChild(node, percorrer)
  }
  ts.forEachChild(no, percorrer)
}

/** Árvore de escopos do arquivo + todas as ligações, com o escopo de cada uma. */
function montarEscopos(ts, sf) {
  const escopoDoNo = new Map()
  const ligacoes = []
  const buscarFilhos = (node, escopo) => {
    ts.forEachChild(node, (c) => {
      if (abreEscopo(ts, c)) criar(c, escopo)
      else buscarFilhos(c, escopo)
    })
  }
  const criar = (no, pai) => {
    const escopo = novoEscopo(pai, ehFuncao(ts, no))
    escopoDoNo.set(no, escopo)
    coletarLigacoes(ts, no, escopo, ligacoes)
    buscarFilhos(no, escopo)
    return escopo
  }
  criar(sf, null)
  return { escopoDoNo, ligacoes }
}

/**
 * Ligações que o nome do nó resolve a partir deste escopo (o mais interno que o
 * declara vence; dentro dele, todas as ligações valem).
 */
function resolver(escopo, nome) {
  for (let e = escopo; e; e = e.pai) {
    const lista = e.nomes.get(nome)
    if (lista) return lista
  }
  return []
}

/** Componentes de um caminho (`.nested[0]` -> 2). */
function componentesDe(caminho) {
  const m = caminho.match(/\.|\[/g)
  return m ? m.length : 0
}

/** Quantos literais de array/objeto o arquivo tem (base do teto de caminho). */
function contarLiterais(ts, node) {
  let n = 0
  const percorrer = (no) => {
    if (ts.isArrayLiteralExpression(no) || ts.isObjectLiteralExpression(no)) n += 1
    ts.forEachChild(no, percorrer)
  }
  percorrer(node)
  return n
}

/** Nome referenciado por um nó: identificador ou chamada de função (`f()`, `f(x)`). */
function nomeLigado(ts, node) {
  const n = nucleo(ts, node)
  if (!n) return null
  if (ts.isIdentifier(n)) return { nome: n.text, chamada: false }
  if (ts.isCallExpression(n)) {
    const f = nucleo(ts, n.expression)
    if (f && ts.isIdentifier(f)) return { nome: f.text, chamada: true }
  }
  return null
}

/** Índice numérico de um literal (`[0]`). */
function indiceNumerico(ts, node) {
  const n = nucleo(ts, node)
  return n && ts.isNumericLiteral(n) ? n.text : null
}

/**
 * Decompõe uma cadeia de acesso em raiz + caminho de chaves literais:
 * `wrapped.nested[0]` -> raiz `wrapped`, caminho `['.nested', '[0]']`.
 * Devolve `null` quando alguma chave é dinâmica (`x[chave]`) — forma que fica
 * fora do scanner, por limite declarado.
 */
function caminhoDeAcesso(ts, node) {
  const chaves = []
  let n = nucleo(ts, node)
  while (n && (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n))) {
    let chave = null
    if (ts.isPropertyAccessExpression(n)) {
      chave = `.${n.name.text}`
    } else {
      const lit = textoLiteral(ts, n.argumentExpression)
      const num = lit == null ? indiceNumerico(ts, n.argumentExpression) : null
      chave = lit != null ? `.${lit}` : num != null ? `[${num}]` : null
    }
    if (chave == null) return null
    chaves.unshift(chave)
    n = nucleo(ts, n.expression)
  }
  return n ? { raiz: n, caminho: chaves } : null
}

/** Nome de uma propriedade de objeto literal (`p`, `'p'`, `[0]`). */
function nomeDePropriedade(ts, nome) {
  const n = nucleo(ts, nome)
  if (!n) return null
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n)) return n.text
  if (ts.isComputedPropertyName(n)) return textoLiteral(ts, n.expression)
  return null
}

/**
 * Info das ligações que o nó referencia, resolvidas pelo escopo onde ele está.
 * Lista vazia quando o nome não resolve para nada (é o global) ou resolve só
 * para ligação local sem relação com o alvo — o sombreamento cai aqui.
 */
function infosDoNo(ts, pass, node, escopo) {
  const r = nomeLigado(ts, node)
  if (!r) return { r: null, infos: [] }
  const infos = []
  for (const l of resolver(escopo, r.nome)) {
    const info = pass.info.get(l)
    if (info) infos.push(info)
  }
  return { r, infos }
}

/**
 * O nó é o alvo: base (`process`, `globalThis.process`, `import.meta`), alias
 * (`const runtime = process`), caminho dentro de container ou chamada da função
 * que o devolve.
 */
function aceita(ts, pass, node, escopo) {
  const n = nucleo(ts, node)
  if (!n) return false
  if (pass.base(ts, pass, n, escopo)) return true
  if (ehCaminhoAteAlvo(ts, pass, n, escopo)) return true
  const { r, infos } = infosDoNo(ts, pass, n, escopo)
  if (!r) return false
  return r.chamada ? infos.some((i) => i.tipo === 'funcao') : infos.some((i) => i.tipo === 'alvo')
}

/**
 * O nó é um CAMINHO até o alvo dentro de um container conhecido?
 * `wrapped.nested[0]` -> sim (o alvo está exatamente ali). `wrapped.config` ->
 * não, mesmo que o mesmo literal guarde o alvo em outra propriedade: marcar só
 * a RAIZ do container acusava o `.env` de uma propriedade irmã
 * (`{ fonte: process, config: { env: 'modo-local' } }; wrapped.config.env`).
 */
function ehCaminhoAteAlvo(ts, pass, node, escopo) {
  const c = caminhoDeAcesso(ts, node)
  if (!c || !c.raiz) return false
  const { r, infos } = infosDoNo(ts, pass, c.raiz, escopo)
  if (!r) return false
  const chave = c.caminho.join('')
  const esperado = r.chamada ? 'funcaoCaixa' : 'caixa'
  return infos.some((i) => i.tipo === esperado && i.caminhos && i.caminhos.has(chave))
}

/**
 * Caminhos (relativos) do valor de um nó até o alvo: `''` quando o próprio nó é
 * o alvo; `.nested[0]` quando o alvo está dentro de um literal; e os caminhos
 * herdados quando o nó é um container já conhecido do fecho.
 *
 * Registrar ONDE o alvo está dentro do literal (em vez de só marcar que ele o
 * contém) é o que permite acusar o acesso de verdade sem acusar o `.env` de uma
 * propriedade irmã. O percurso é estrutural (sem teto de profundidade: o teto
 * é o comprimento do CAMINHO, derivado do arquivo) e cobre array, objeto,
 * propriedade abreviada (`{ fonte }`) e spread (`{ ...{ nested: [process] } }`).
 */
function caminhosAteAlvo(ts, pass, node, escopo) {
  const n = nucleo(ts, node)
  if (!n) return null
  if (aceita(ts, pass, n, escopo)) return new Set([''])
  const { r, infos } = infosDoNo(ts, pass, n, escopo)
  if (r) {
    const esperado = r.chamada ? 'funcaoCaixa' : 'caixa'
    const herdados = new Set()
    for (const i of infos) {
      if (i.tipo === esperado && i.caminhos) for (const p of i.caminhos) herdados.add(p)
    }
    return herdados.size ? herdados : null
  }
  const saida = new Set()
  const somar = (prefixo, sub) => {
    if (!sub) return
    for (const p of sub) {
      const total = `${prefixo}${p}`
      if (componentesDe(total) <= pass.teto) saida.add(total)
      else pass.truncou = true
    }
  }
  if (ts.isArrayLiteralExpression(n)) {
    n.elements.forEach((el, i) => somar(`[${i}]`, caminhosAteAlvo(ts, pass, el, escopo)))
  } else if (ts.isObjectLiteralExpression(n)) {
    for (const p of n.properties) {
      if (ts.isPropertyAssignment(p)) {
        const nome = nomeDePropriedade(ts, p.name)
        if (nome == null) continue
        somar(`.${nome}`, caminhosAteAlvo(ts, pass, p.initializer, escopo))
      } else if (ts.isShorthandPropertyAssignment(p)) {
        somar(`.${p.name.text}`, caminhosAteAlvo(ts, pass, p.name, escopo))
      } else if (ts.isSpreadAssignment(p)) {
        // espalhar achata o container: os caminhos de dentro valem no destino
        somar('', caminhosAteAlvo(ts, pass, p.expression, escopo))
      }
    }
  }
  return saida.size > 0 ? saida : null
}

/**
 * Função que devolve o alvo (`() => process`, `function () { return process }`)
 * ou um container dele (`() => ({ nested: [process] })`). O retorno é percorrido
 * como qualquer outro valor, em qualquer `return` do corpo — inclusive dentro
 * de um `if` —, sem entrar em função aninhada.
 */
function retornoDe(ts, pass, node, escopo) {
  const n = nucleo(ts, node)
  if (!n || !n.body || !(ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n))) {
    return null
  }
  const escopoFn = pass.escopoDoNo.get(n) || escopo
  const retornos = []
  if (!ts.isBlock(n.body)) {
    retornos.push(n.body)
  } else {
    const percorrer = (no) => {
      if (no !== n && ehFuncao(ts, no)) return
      if (ts.isReturnStatement(no) && no.expression) retornos.push(no.expression)
      ts.forEachChild(no, percorrer)
    }
    percorrer(n.body)
  }
  const caminhos = new Set()
  for (const c of retornos) {
    const sub = caminhosAteAlvo(ts, pass, c, escopoFn)
    if (sub) for (const p of sub) caminhos.add(p)
  }
  if (caminhos.size === 0) return null
  if (caminhos.has('')) return { tipo: 'funcao' }
  return { tipo: 'funcaoCaixa', caminhos }
}

/**
 * Um passe de classificação: as ligações do arquivo contra UM alvo (`process`,
 * `import.meta` ou `globalThis`). O resultado por ligação é um dos quatro tipos
 * — `alvo`, `caixa` (container do alvo, com os CAMINHOS até ele), `funcao`
 * (devolve o alvo) e `funcaoCaixa` (devolve um container) —, e a ausência de
 * info é o que faz uma ligação local sombrear o nome de fora.
 *
 * `teto` é o comprimento máximo de caminho aceito: derivado do arquivo (nº de
 * literais + nº de ligações + 8), é folgado para qualquer composição literal
 * escrita à mão e só corta container que se refere a si mesmo, cujo conjunto de
 * caminhos é infinito. O corte é AVISADO, nunca silencioso.
 */
function criarPass(base, aux, escopoDoNo, teto, rotulo) {
  return { base, aux, escopoDoNo, teto, rotulo, info: new Map(), truncou: false }
}

function mesmaInfo(a, b) {
  if (!a || !b) return a === b
  if (a.tipo !== b.tipo) return false
  const ca = a.caminhos || null
  const cb = b.caminhos || null
  if (!ca || !cb) return !ca === !cb
  if (ca.size !== cb.size) return false
  for (const p of ca) if (!cb.has(p)) return false
  return true
}

/** Classifica UMA ligação contra o alvo do passe. */
function classificar(ts, pass, lig) {
  const v = lig.valor ? nucleo(ts, lig.valor) : null
  if (!v) return null
  if (aceita(ts, pass, v, lig.escopo)) return { tipo: 'alvo' }
  const caminhos = caminhosAteAlvo(ts, pass, v, lig.escopo)
  if (caminhos) return { tipo: 'caixa', caminhos }
  return retornoDe(ts, pass, v, lig.escopo)
}

/**
 * Repete a classificação até o resultado parar de mudar. Os fatos são finitos e
 * crescem monotonicamente, então a parada é garantida — cadeia longa custa uma
 * rodada por elo, e é por isso que o teto de rodadas é derivado do tamanho do
 * arquivo (com teto fixo de 25, uma cadeia de 30 elos em ordem reversa
 * escapava). Se o teto for atingido, AVISA: nunca para em silêncio.
 */
function classificarLigacoes(ts, pass, ligacoes) {
  const maxRodadas = ligacoes.length * 4 + 64
  let rodada = 0
  let mudou = true
  while (mudou) {
    if (rodada >= maxRodadas) {
      avisos.push(
        `G5: o fecho de ligações não convergiu em ${maxRodadas} rodadas (${pass.rotulo}) — a análise pode estar incompleta`,
      )
      break
    }
    rodada += 1
    mudou = false
    for (const l of ligacoes) {
      const nova = classificar(ts, pass, l)
      if (mesmaInfo(pass.info.get(l) || null, nova)) continue
      if (nova) pass.info.set(l, nova)
      else pass.info.delete(l)
      mudou = true
    }
  }
}

/** Base: `globalThis`, o objeto global (serve para reconhecer `globalThis.process`). */
function baseGlobalThis(ts, pass, node, escopo) {
  const n = nucleo(ts, node)
  return !!n && ts.isIdentifier(n) && n.text === 'globalThis' && resolver(escopo, 'globalThis').length === 0
}

/** `globalThis` por qualquer caminho (alias, container, chamada) — passe auxiliar. */
function ehGlobalThis(ts, pass, node, escopo) {
  const n = nucleo(ts, node)
  if (!n) return false
  if (ts.isIdentifier(n) && n.text === 'globalThis' && resolver(escopo, 'globalThis').length === 0) return true
  return pass.aux ? aceita(ts, pass.aux, n, escopo) : false
}

/**
 * Base: o objeto global `process` — o identificador, desde que NÃO haja ligação
 * local com esse nome (um parâmetro `process` é outra coisa), ou
 * `globalThis.process` / `globalThis['process']`.
 */
function baseProcess(ts, pass, node, escopo) {
  const n = nucleo(ts, node)
  if (!n) return false
  if (ts.isIdentifier(n)) return n.text === 'process' && resolver(escopo, 'process').length === 0
  if (ts.isPropertyAccessExpression(n) && n.name.text === 'process') return ehGlobalThis(ts, pass, n.expression, escopo)
  if (ts.isElementAccessExpression(n) && textoLiteral(ts, n.argumentExpression) === 'process') {
    return ehGlobalThis(ts, pass, n.expression, escopo)
  }
  return false
}

/** Base: `import.meta` — é sintaxe, não pode ser sombreada. */
function baseImportMeta(ts, pass, node) {
  const n = nucleo(ts, node)
  return !!n && ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.ImportKeyword && n.name.text === 'meta'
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

/**
 * Percorre a árvore levando o escopo de cada nó e diz se o arquivo acessa o env
 * do alvo. O escopo importa também na LEITURA, não só na ligação: `runtime.env`
 * dentro de uma função é o parâmetro local, não o alias de fora.
 */
function usaEnvDe(ts, pass, sourceFile, escopoDoNo) {
  let achou = false
  const visitar = (node, escopo) => {
    if (achou) return
    const proprio = escopoDoNo.get(node) || escopo
    const ehAlvo = (t, n) => aceita(t, pass, n, proprio)
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && acessaEnv(ts, node, ehAlvo)) {
      achou = true
      return
    }
    if (desestruturaEnv(ts, node, ehAlvo)) {
      achou = true
      return
    }
    ts.forEachChild(node, (c) => visitar(c, proprio))
  }
  visitar(sourceFile, escopoDoNo.get(sourceFile) || null)
  return achou
}

function analisaEnv(ts, alvo, excecao, modo) {
  for (const abs of varrerArquivos(path.join(ROOT, alvo), EXTS_CODIGO)) {
    const r = rel(abs)
    if (r.startsWith(excecao)) continue
    const conteudo = readFileSync(abs, 'utf8')
    const sf = ts.createSourceFile(abs, conteudo, ts.ScriptTarget.Latest, true, scriptKindTs(ts, path.extname(abs)))
    const { escopoDoNo, ligacoes } = montarEscopos(ts, sf)
    // Teto de caminho derivado do arquivo: um caminho tem, no máximo, um
    // componente por literal do arquivo, então nenhuma composição escrita à mão
    // o alcança. Ele só corta container que se refere a si mesmo, cujo conjunto
    // de caminhos é infinito — e o corte é avisado, não silencioso.
    const teto = contarLiterais(ts, sf) + ligacoes.length + 8
    // `globalThis` primeiro porque a análise de `process` o consulta.
    const passGlob = criarPass(baseGlobalThis, null, escopoDoNo, teto, 'globalThis')
    classificarLigacoes(ts, passGlob, ligacoes)
    const passAlvo = criarPass(modo === 'meta' ? baseImportMeta : baseProcess, passGlob, escopoDoNo, teto, modo)
    classificarLigacoes(ts, passAlvo, ligacoes)
    if (passGlob.truncou || passAlvo.truncou) {
      avisos.push(
        `G5: caminho mais fundo que o teto (${teto}) foi cortado em ${r} — container que se refere a si mesmo?`,
      )
    }
    if (usaEnvDe(ts, passAlvo, sf, escopoDoNo)) add('G5', r)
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
