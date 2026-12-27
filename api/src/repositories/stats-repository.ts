import { prisma } from './prisma'

type StatusCount = { status: string; count: number }
type CategoryCount = { category: string | null; count: number }
type PriorityCount = { priority: string | null; count: number }

export interface StatsRepository {
  countByStatus(): Promise<StatusCount[]>
  countByCategory(): Promise<CategoryCount[]>
  countByPriority(): Promise<PriorityCount[]>
}

class PrismaStatsRepository implements StatsRepository {
  async countByStatus(): Promise<StatusCount[]> {
    const rows = await prisma.ticket.groupBy({ by: ['status'], _count: { _all: true } })
    return rows.map((row) => ({ status: row.status, count: row._count._all }))
  }

  async countByCategory(): Promise<CategoryCount[]> {
    const rows = await prisma.ticket.groupBy({ by: ['category'], _count: { _all: true } })
    return rows.map((row) => ({ category: row.category, count: row._count._all }))
  }

  async countByPriority(): Promise<PriorityCount[]> {
    const rows = await prisma.ticket.groupBy({ by: ['priority'], _count: { _all: true } })
    return rows.map((row) => ({ priority: row.priority, count: row._count._all }))
  }
}

export const statsRepository = new PrismaStatsRepository()
