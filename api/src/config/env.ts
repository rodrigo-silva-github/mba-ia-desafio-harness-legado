import { z } from 'zod'

/**
 * Unico lugar da API que le `process.env` (invariante G5).
 *
 * As portas, o banco e a pasta de anexos vem daqui para que cada copia do
 * projeto (worktree) rode isolada, sem dividir porta, banco nem anexos.
 * Os valores de fallback mantem o comportamento historico do Balcao.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1),
  DATABASE_URL_TEST: z.string().catch(''),
  JWT_SECRET: z.string().min(1).catch('dev-secret'),
  AI_MODE: z.enum(['fake', 'openai']).catch('fake'),
  OPENAI_API_KEY: z.string().catch(''),
  UPLOAD_DIR: z.string().min(1).catch('/tmp/balcao/uploads'),
  PORT: z.coerce.number().int().positive().catch(4000),
  CORS_ORIGIN: z.string().min(1).catch('http://localhost:5173'),
  TRIAGE_INTERVAL_MS: z.coerce.number().int().positive().catch(2000),
})

export const env = schema.parse(process.env)

export type Env = z.infer<typeof schema>
