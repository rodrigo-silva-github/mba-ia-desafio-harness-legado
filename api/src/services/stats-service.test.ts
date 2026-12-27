import { describe, expect, it } from 'vitest'
import { StatsService } from './stats-service'
import { StatsRepository } from '../repositories/stats-repository'

function fakeStats(rows: {
  status: [string, number][]
  category: [string | null, number][]
  priority: [string | null, number][]
}): StatsRepository {
  return {
    countByStatus: async () => rows.status.map(([status, count]) => ({ status, count })),
    countByCategory: async () => rows.category.map(([category, count]) => ({ category, count })),
    countByPriority: async () => rows.priority.map(([priority, count]) => ({ priority, count })),
  }
}

describe('StatsService', () => {
  it('inicializa todos os buckets com zero', async () => {
    const service = new StatsService(fakeStats({ status: [], category: [], priority: [] }))
    await expect(service.overview()).resolves.toEqual({
      byStatus: { open: 0, in_progress: 0, resolved: 0 },
      byCategory: { billing: 0, technical: 0, account: 0, other: 0, untriaged: 0 },
      byPriority: { low: 0, medium: 0, high: 0, urgent: 0, untriaged: 0 },
    })
  })

  it('soma os totais e agrupa categoria/prioridade nulas em untriaged', async () => {
    const service = new StatsService(
      fakeStats({
        status: [
          ['open', 3],
          ['resolved', 1],
        ],
        category: [
          ['billing', 2],
          [null, 2],
        ],
        priority: [
          ['urgent', 1],
          [null, 3],
        ],
      }),
    )
    await expect(service.overview()).resolves.toEqual({
      byStatus: { open: 3, in_progress: 0, resolved: 1 },
      byCategory: { billing: 2, technical: 0, account: 0, other: 0, untriaged: 2 },
      byPriority: { low: 0, medium: 0, high: 0, urgent: 1, untriaged: 3 },
    })
  })
})
