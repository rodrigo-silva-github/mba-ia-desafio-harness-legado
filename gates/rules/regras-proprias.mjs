// Regras próprias dos gates do Balcão (G11, G12 e G13).
// Ver gates/REGRAS-PROPRIAS.md para a motivação de cada uma.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { EXTS_CODIGO, varrerArquivos } from './util.mjs'

const PORTA_LITERAIS = [4000, 5173, 5432]
const REGEX_ENDERECO = /(?:https?:\/\/)?\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0)\s*:\s*\d{2,5}\b/
const REGEX_PORTA = new RegExp('\\b(?:' + PORTA_LITERAIS.join('|') + ')\\b')

function ler(abs) {
  try {
    return readFileSync(abs, 'utf8')
  } catch {
    return ''
  }
}

function rel(root, abs) {
  return path.relative(root, abs).replace(/\\/g, '/')
}

function dentro(caminho, prefixo) {
  return caminho === prefixo || caminho.startsWith(prefixo + '/')
}

/**
 * G11 — nenhum endereço fixo em api/src, api/prisma, web/src e scripts/.
 * Exceção: api/src/config/ e web/src/config/ (definem a própria regra).
 */
export function regraG11(root) {
  const violacoes = []
  const raizes = ['api/src', 'api/prisma', 'web/src', 'scripts']
  const permitidos = ['api/src/config', 'web/src/config']
  // EXTS_CODIGO é a lista compartilhada com os outros scanners; aqui somam-se
  // as extensões específicas desta regra (`.sh` dos scripts do ambiente e
  // `.prisma` do schema/migrations). Derivar da lista comum evita o defeito que
  // já aconteceu uma vez: a extensão entra num scanner e fica de fora do outro.
  const extensoes = [...EXTS_CODIGO, '.sh', '.prisma']
  for (const raiz of raizes) {
    for (const abs of varrerArquivos(path.join(root, raiz), extensoes)) {
      const r = rel(root, abs)
      if (permitidos.some((p) => dentro(r, p))) continue
      const conteudo = ler(abs)
      const linhas = conteudo.split('\n')
      for (const linha of linhas) {
        // ignora linhas que são só comentário de exemplo na própria regra
        if (REGEX_ENDERECO.test(linha) || REGEX_PORTA.test(linha)) {
          violacoes.push({ arquivo: r })
          break
        }
      }
    }
  }
  return violacoes
}

/** Extrai os especificadores de import/export/require de um arquivo TS/JS. */
function especificadores(conteudo) {
  const achados = []
  const padroes = [
    /(?:^|[^\w.])import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /(?:^|[^\w.])export\s+[^'"]*?\s+from\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]
  for (const padrao of padroes) {
    let m
    while ((m = padrao.exec(conteudo)) !== null) achados.push(m[1])
  }
  return achados
}

/**
 * G12 — domínio puro.
 *  - api/src/domain/ não importa nada fora de api/src/domain/.
 *  - web/src/domain/ não importa nada de api/.
 */
export function regraG12(root) {
  const violacoes = []
  const dominioApi = path.join(root, 'api/src/domain')
  const dominioWeb = path.join(root, 'web/src/domain')

  for (const abs of varrerArquivos(dominioApi, EXTS_CODIGO)) {
    const conteudo = ler(abs)
    for (const spec of especificadores(conteudo)) {
      let impuro = false
      if (spec.startsWith('.')) {
        const resolvido = path.resolve(path.dirname(abs), spec)
        impuro = !dentro(resolvido, dominioApi)
      } else {
        impuro = true // qualquer pacote externo quebra o domínio puro
      }
      if (impuro) {
        violacoes.push({ arquivo: rel(root, abs) })
        break
      }
    }
  }

  for (const abs of varrerArquivos(dominioWeb, EXTS_CODIGO)) {
    const conteudo = ler(abs)
    for (const spec of especificadores(conteudo)) {
      let impuro = false
      if (/(^|\/)api\//.test(spec)) impuro = true
      if (spec.startsWith('.')) {
        const resolvido = path.resolve(path.dirname(abs), spec)
        if (dentro(resolvido, path.join(root, 'api'))) impuro = true
      }
      if (impuro) {
        violacoes.push({ arquivo: rel(root, abs) })
        break
      }
    }
  }
  return violacoes
}

/**
 * G13 — o front só chama `fetch(` em web/src/api/client.ts.
 */
export function regraG13(root) {
  const violacoes = []
  const permitido = 'web/src/api/client.ts'
  // Casa `fetch(` e `window.fetch(`, mas não `apiFetch(`/`prefetch(` (caractere de palavra colado).
  const regexFetch = /(^|[^\w$])fetch\s*\(/
  for (const abs of varrerArquivos(path.join(root, 'web/src'), EXTS_CODIGO)) {
    const r = rel(root, abs)
    if (r === permitido) continue
    if (regexFetch.test(ler(abs))) violacoes.push({ arquivo: r })
  }
  return violacoes
}
