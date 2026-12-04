// The adapters' clock: millisecond-precision UTC instants with 'Z'.
import type { ClockPort } from '../ports';

export const systemClock: ClockPort = {
  now: () => new Date().toISOString(),
};
