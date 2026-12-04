// Offline stand-in for @forge/events.
export const pushed: { queue: string; event: unknown }[] = [];

export class Queue {
  constructor(private readonly opts: { key: string }) {}
  async push(event: unknown) {
    pushed.push({ queue: this.opts.key, event });
    return { jobId: `job-${pushed.length}` };
  }
}

export enum InvocationErrorCode {
  FUNCTION_RETRY_REQUEST = 'FUNCTION_RETRY_REQUEST',
}

export class InvocationError {
  constructor(public retryOptions: { retryAfter: number; retryReason: InvocationErrorCode }) {}
}
