// Composition root: the Forge adapters behind every port. Imported only by handler modules.
import { createRepo } from '../db/repo';
import { forgeSql } from '../db/forgeSql';
import { jiraClient } from '../jira/client';
import { createJiraEvidence } from '../jira/evidence';
import type { Ports } from '../ports';
import { systemClock } from './clock';
import { forgeQueue } from './forgeQueue';
import { createKvsLock } from './kvsLock';
import { kvsSettings } from './settings';

export function forgePorts(): Ports {
  return {
    clock: systemClock,
    queue: forgeQueue,
    lock: createKvsLock(),
    repo: createRepo(forgeSql),
    evidence: createJiraEvidence(jiraClient('app')),
    settings: kvsSettings,
  };
}
