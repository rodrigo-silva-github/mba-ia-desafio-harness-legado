import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  // A porta do Vite vem do ambiente (VITE_PORT, escrito em web/.env.local pelo
  // scripts/up.sh) para que cada copia do projeto suba numa porta propria.
  // Sem a variavel, mantem o comportamento historico (5173).
  const env = loadEnv(mode, process.cwd(), '')
  const port = Number(process.env.VITE_PORT || env.VITE_PORT) || 5173

  return {
    plugins: [react()],
    server: {
      port,
      strictPort: true,
    },
  }
})
