// One server clock per browser tab. performance.now() keeps advancing if the user changes their system clock.
let epochAtTimeOrigin: number | undefined

export function observeServerTime(epoch: number) {
  epochAtTimeOrigin = epoch - performance.now()
}

export function studioNow() {
  return epochAtTimeOrigin === undefined ? Date.now() : epochAtTimeOrigin + performance.now()
}
