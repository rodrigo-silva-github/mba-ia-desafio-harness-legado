/**
 * Unico lugar do front que le `import.meta.env` (invariante G5).
 *
 * O endereco da API vem daqui para que cada copia do projeto (worktree) fale
 * com a API da sua propria copia. O valor de fallback mantem o comportamento
 * historico do Balcao.
 */
export const apiUrl: string = import.meta.env.VITE_API_URL || 'http://localhost:4000'
