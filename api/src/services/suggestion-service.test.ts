import { describe, expect, it } from 'vitest'
import { Ticket } from '../domain/ticket'
import { UserRepository } from '../repositories/user-repository'
import { SuggestionService } from './suggestion-service'
import { TicketService } from './ticket-service'

const ticket: Ticket = {
  id: 't1',
  title: 'Erro no login',
  description: 'Não consigo entrar na conta',
  status: 'open',
  category: null,
  priority: null,
  triageStatus: 'pending',
  customerId: 'c1',
  assigneeId: null,
  createdAt: new Date('2024-01-01T00:00:00.000Z'),
  updatedAt: new Date('2024-01-01T00:00:00.000Z'),
}

function fakeTickets(current: Ticket): TicketService {
  return {
    getById: async () => current,
  } as unknown as TicketService
}

function fakeUsers(name: string | null): UserRepository {
  return {
    findById: async () => (name ? { id: 'c1', name } : null),
    findByEmail: async () => null,
    create: async () => {
      throw new Error('não usado no teste')
    },
  } as unknown as UserRepository
}

describe('SuggestionService', () => {
  it('monta a sugestão fake com o nome do cliente', async () => {
    const service = new SuggestionService(fakeTickets(ticket), fakeUsers('Maria'))
    await expect(service.suggestFor({ id: 'a1', role: 'agent' }, 't1')).resolves.toEqual({
      suggestion: 'Olá, Maria! Recebemos o seu chamado "Erro no login" e a nossa equipe já está analisando.',
    })
  })

  it('usa "cliente" quando o cliente não é encontrado', async () => {
    const service = new SuggestionService(fakeTickets(ticket), fakeUsers(null))
    await expect(service.suggestFor({ id: 'adm', role: 'admin' }, 't1')).resolves.toEqual({
      suggestion: 'Olá, cliente! Recebemos o seu chamado "Erro no login" e a nossa equipe já está analisando.',
    })
  })

  it('bloqueia o cliente com forbidden', async () => {
    const service = new SuggestionService(fakeTickets(ticket), fakeUsers('Maria'))
    await expect(service.suggestFor({ id: 'c1', role: 'customer' }, 't1')).rejects.toMatchObject({
      status: 403,
      code: 'forbidden',
    })
  })
})
