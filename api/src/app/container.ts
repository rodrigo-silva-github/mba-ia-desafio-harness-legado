import { AppDependencies } from '../http/app'
import { attachmentRepository } from '../repositories/attachment-repository'
import { healthRepository } from '../repositories/health-repository'
import { replyRepository } from '../repositories/reply-repository'
import { statsRepository } from '../repositories/stats-repository'
import { ticketRepository } from '../repositories/ticket-repository'
import { userRepository } from '../repositories/user-repository'
import { AttachmentService } from '../services/attachment-service'
import { AuthService } from '../services/auth-service'
import { HealthService } from '../services/health-service'
import { StatsService } from '../services/stats-service'
import { SuggestionService } from '../services/suggestion-service'
import { TicketService } from '../services/ticket-service'

/**
 * Raiz de composição da API (fora de `http/`).
 *
 * Monta repositórios e serviços uma única vez e entrega as dependências prontas
 * para o `createApp`. É o único lugar que liga as camadas, mantendo `http/`
 * livre de Prisma e de `repositories/` (invariante G4).
 */
export function buildContainer(): AppDependencies {
  const ticketService = new TicketService(ticketRepository, replyRepository)
  const attachmentService = new AttachmentService(attachmentRepository, ticketService)

  return {
    authService: new AuthService(userRepository),
    ticketService,
    attachmentService,
    suggestionService: new SuggestionService(ticketService, userRepository),
    statsService: new StatsService(statsRepository),
    healthService: new HealthService(healthRepository),
  }
}
