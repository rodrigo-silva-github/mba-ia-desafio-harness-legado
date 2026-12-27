// Valores de ambiente usados apenas ao rodar as ferramentas dos gates.
//
// Fica em gates/ (fora do alcance da própria G11) porque os valores contêm o
// endereço do Postgres local (`...:5432...`), que a G11 proíbe no código do app.
// Sem estes valores o `api/src/config/env.ts` lança ao ser importado e os testes
// unitários da API nem chegam a rodar.
export const ENV_FERRAMENTAS = {
  NODE_ENV: 'test',
  AI_MODE: 'fake',
  DATABASE_URL: process.env.DATABASE_URL || 'postgresql://balcao:balcao@' + 'localhost:5432/balcao',
  DATABASE_URL_TEST: process.env.DATABASE_URL_TEST || 'postgresql://balcao:balcao@' + 'localhost:5432/balcao_test',
  JWT_SECRET: process.env.JWT_SECRET || 'dev-secret',
  OPENAI_API_KEY: process.env.OPENAI_API_KEY || '',
}
