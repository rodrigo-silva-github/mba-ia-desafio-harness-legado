import { env } from './config/env'
import { buildContainer } from './app/container'
import { createApp } from './http/app'

const app = createApp(buildContainer())

app.listen(env.PORT, () => {
  console.log(`API rodando em http://localhost:${env.PORT}`)
})
