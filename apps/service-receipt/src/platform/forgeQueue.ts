// QueuePort over @forge/events. The `body` wrapper is mandatory and bodies carry ids only.
import { Queue } from '@forge/events';
import type { QueueName, QueuePort } from '../ports';

const queues = new Map<QueueName, Queue>();

function queueFor(name: QueueName): Queue {
  let q = queues.get(name);
  if (!q) {
    q = new Queue({ key: name });
    queues.set(name, q);
  }
  return q;
}

export const forgeQueue: QueuePort = {
  async push(queue, body, opts = {}) {
    const ev: { body: Record<string, string | number>; delayInSeconds?: number } = { body };
    if (opts.delayInSeconds !== undefined) ev.delayInSeconds = opts.delayInSeconds;
    await queueFor(queue).push(ev);
  },
};
