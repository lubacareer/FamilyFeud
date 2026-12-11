import { describe, expect, it } from 'vitest'
import { AddressBudget } from '../server/admission'

describe('room admission budgets', () => {
  it('shares a budget across sessions at one address and releases it after the window', () => {
    const budget = new AddressBudget(2, 1000, 10)
    expect(budget.take('first', 0)).toBe(true)
    expect(budget.take('first', 1)).toBe(true)
    expect(budget.take('first', 2)).toBe(false)
    expect(budget.take('second', 2)).toBe(true)
    expect(budget.take('first', 1000)).toBe(true)
  })
  it('bounds the number of tracked addresses and recovers expired entries', () => {
    const budget = new AddressBudget(2, 1000, 1)
    expect(budget.take('first', 0)).toBe(true)
    expect(budget.take('second', 1)).toBe(false)
    expect(budget.take('second', 1000)).toBe(true)
  })
})
