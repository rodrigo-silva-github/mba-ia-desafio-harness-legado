import { defineConfig } from 'vitest/config'

/**
 * Testes unitários da API. Não tocam banco: os repositórios são substituídos
 * por fakes. Ainda assim `config/env` exige `DATABASE_URL` para montar o
 * contrato, então injetamos um valor inofensivo aqui.
 */
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    env: {
      DATABASE_URL: process.env.DATABASE_URL_TEST || process.env.DATABASE_URL || 'postgresql://balcao:balcao@localhost:5432/balcao_unit',
      AI_MODE: 'fake',
    },
  },
})
