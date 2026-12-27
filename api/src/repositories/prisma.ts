import { PrismaClient } from '@prisma/client'
import { env } from '../config/env'

export const prisma = new PrismaClient({
  // seq é só critério interno de ordenação; não pode vazar para o JSON da API
  // (contrato travado). O omit global remove a coluna de todos os resultados.
  omit: { ticket: { seq: true } },
  datasources: { db: { url: env.DATABASE_URL } },
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
})
