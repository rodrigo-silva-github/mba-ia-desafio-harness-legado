import { describe, expect, it } from 'vitest'
import { HealthService } from './health-service'

describe('HealthService', () => {
  it('delega o ping ao repositório', async () => {
    let calls = 0
    const service = new HealthService({
      ping: async () => {
        calls += 1
      },
    })
    await expect(service.ping()).resolves.toBeUndefined()
    expect(calls).toBe(1)
  })

  it('propaga o erro quando o banco não responde', async () => {
    const failure = new Error('banco fora')
    const service = new HealthService({
      ping: async () => {
        throw failure
      },
    })
    await expect(service.ping()).rejects.toBe(failure)
  })
})
