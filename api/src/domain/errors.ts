/**
 * Erro de domínio carregado de status HTTP e código de erro da API.
 *
 * Vive no domínio (e não em `http/`) porque as regras de negócio precisam
 * recusar operações inválidas sem conhecer o Express (invariante G6).
 */
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}
