import { prisma } from './prisma'

export interface HealthRepository {
  ping(): Promise<void>
}

class PrismaHealthRepository implements HealthRepository {
  async ping(): Promise<void> {
    await prisma.$queryRaw`SELECT 1`
  }
}

export const healthRepository = new PrismaHealthRepository()
