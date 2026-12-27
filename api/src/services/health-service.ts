import { HealthRepository } from '../repositories/health-repository'

export class HealthService {
  constructor(private health: HealthRepository) {}

  ping(): Promise<void> {
    return this.health.ping()
  }
}
