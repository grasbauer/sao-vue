export interface Clock {
  now(): number
}

export const systemClock: Clock = { now: () => Date.now() }

export function fixedClock(epochMilliseconds: number): Clock {
  return { now: () => epochMilliseconds }
}
