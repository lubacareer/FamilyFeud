// One server clock per browser tab. performance.now() keeps advancing if the user changes their system clock.
let epochAtTimeOrigin: number | undefined
let calibrated = false

export function resetStudioClock() {
  epochAtTimeOrigin = undefined
  calibrated = false
}

export function observeServerTime(epoch: number, sentAt?: number) {
  const received = performance.now()
  if (sentAt !== undefined) {
    // The acknowledgement carries the server's time at the midpoint of the sampled request.
    epochAtTimeOrigin = epoch - (sentAt + received) / 2
    calibrated = true
  } else if (!calibrated) {
    epochAtTimeOrigin = epoch - received
  }
}

export function studioNow() {
  return epochAtTimeOrigin === undefined
    ? Date.now()
    : epochAtTimeOrigin + performance.now()
}
