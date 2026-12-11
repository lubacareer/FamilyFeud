import { afterEach, expect, it, vi } from 'vitest'
import {
  observeServerTime,
  resetStudioClock,
  studioNow,
} from '../shared/studioClock'

afterEach(() => vi.restoreAllMocks())

it('estimates the server time at the midpoint of a round trip', () => {
  vi.spyOn(performance, 'now').mockReturnValue(800)
  resetStudioClock()
  observeServerTime(10_000, 200)
  expect(studioNow()).toBe(10_300)
  observeServerTime(9_990)
  expect(studioNow()).toBe(10_300)
  resetStudioClock()
  observeServerTime(15_000)
  expect(studioNow()).toBe(15_000)
})
