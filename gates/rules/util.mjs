// Utilidades do walker de arquivos usado pelas regras próprias dos gates.
// Fica em gates/ (e não em scripts/) de propósito: scripts/ é varrido pela G11,
// então nada aqui pode conter endereço fixo.
import { readdirSync } from 'node:fs'
import path from 'node:path'

const DIRETORIOS_IGNORADOS = new Set(['node_modules', '.git', 'dist', 'coverage', '.dev'])

/**
 * Todas as extensões de código-fonte. As regras que falam de "todo o código de
 * uma pasta" (G5, G10, G12, G13) usam esta lista para não deixar nenhum arquivo
 * de `api/src` ou `web/src` fora da verificação — só trocar de extensão não pode
 * ser um jeito de esconder uma violação.
 */
export const EXTS_CODIGO = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']

/**
 * Varre uma pasta e devolve os caminhos absolutos dos arquivos com as extensões dadas.
 * Nunca desce em node_modules, .git, dist, coverage nem .dev.
 */
export function varrerArquivos(raizAbs, extensoes) {
  const exts = new Set(extensoes)
  const saida = []
  const pilha = [raizAbs]
  while (pilha.length > 0) {
    const dir = pilha.pop()
    let entradas
    try {
      entradas = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entrada of entradas) {
      if (DIRETORIOS_IGNORADOS.has(entrada.name)) continue
      const completo = path.join(dir, entrada.name)
      if (entrada.isDirectory()) pilha.push(completo)
      else if (entrada.isFile() && exts.has(path.extname(entrada.name))) saida.push(completo)
    }
  }
  return saida
}
