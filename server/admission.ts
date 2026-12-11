/** Fixed windows are stored in expiration order, so cleanup is amortized constant time. */
export class AddressBudget {
  private readonly windows = new Map<
    string,
    { count: number; expires: number }
  >()

  constructor(
    private readonly allowance: number,
    private readonly windowMs: number,
    private readonly maxAddresses: number,
  ) {}

  take(address: string, now: number): boolean {
    for (const [key, window] of this.windows) {
      if (window.expires > now) break
      this.windows.delete(key)
    }
    const current = this.windows.get(address)
    if (current) {
      if (current.count >= this.allowance) return false
      current.count++
      return true
    }
    if (this.windows.size >= this.maxAddresses) return false
    this.windows.set(address, { count: 1, expires: now + this.windowMs })
    return true
  }
}
