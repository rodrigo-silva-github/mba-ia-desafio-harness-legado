import express, { Express } from 'express'
import cors from 'cors'
import { env } from '../config/env'
import { errorHandler, notFoundHandler } from './errors'
import { createAuthRouter } from './routes/auth'
import { createHealthRouter } from './routes/health'
import { createStatsRouter } from './routes/stats'
import { createTicketRouter } from './routes/tickets'
import { createAttachmentRouter } from './routes/attachments'
import { AttachmentService } from '../services/attachment-service'
import { AuthService } from '../services/auth-service'
import { HealthService } from '../services/health-service'
import { StatsService } from '../services/stats-service'
import { SuggestionService } from '../services/suggestion-service'
import { TicketService } from '../services/ticket-service'

export type AppDependencies = {
  authService: AuthService
  ticketService: TicketService
  attachmentService: AttachmentService
  suggestionService: SuggestionService
  statsService: StatsService
  healthService: HealthService
}

export function createApp(deps: AppDependencies): Express {
  const app = express()

  app.use(cors({ origin: env.CORS_ORIGIN }))
  app.use(express.json())

  app.use('/api/health', createHealthRouter(deps.healthService))
  app.use('/api/auth', createAuthRouter(deps.authService))
  app.use('/api/tickets', createTicketRouter(deps.ticketService, deps.attachmentService, deps.suggestionService))
  app.use('/api/attachments', createAttachmentRouter(deps.attachmentService))
  app.use('/api/stats', createStatsRouter(deps.statsService))

  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
