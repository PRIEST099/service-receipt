// The CI workflow (ci/service-receipt.yml, DECISIONS.md REV-13) runs what section 8 requires:
// install from the lock file, typecheck, `npm test`, on the Node versions `engines` allows, with
// no Forge CLI step and no secrets. It is checked as text: M1 adds no YAML parser dependency.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = (p: string): string => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const workflow = readFileSync(root('ci/service-receipt.yml'), 'utf8');
const pkg = JSON.parse(readFileSync(root('package.json'), 'utf8')) as {
  engines: { node: string };
  scripts: Record<string, string>;
};

/** The shell commands of the workflow's `run:` steps, in order. */
const runSteps = [...workflow.matchAll(/^\s*-\s*run:\s*(.+)$/gm)].map((m) => m[1]!.trim());

describe('CI workflow', () => {
  it('installs from the lock file, typechecks, then runs the test suite, in that order', () => {
    expect(runSteps).toEqual(['npm ci', 'npm run typecheck', 'npm test']);
    expect(pkg.scripts['test']).toBe('vitest run');
  });

  it('runs inside apps/service-receipt', () => {
    expect(workflow).toMatch(/working-directory:\s*apps\/service-receipt\s*$/m);
  });

  it('never calls the Forge CLI and reads no secrets', () => {
    for (const step of runSteps) expect(step).not.toMatch(/\bforge\b/i);
    expect(workflow).not.toMatch(/secrets\./);
  });

  it('tests the lowest Node version engines allows, and 24 and 26', () => {
    const matrix = /node:\s*\[([^\]]+)\]/.exec(workflow)?.[1] ?? '';
    const versions = matrix.split(',').map((v) => v.trim().replace(/'/g, ''));
    expect(versions).toEqual(['22.12.0', '24', '26']);
    // engines must start at the same minimum (vitest 5 needs ^22.12.0 || ^24.0.0 || >=26.0.0).
    expect(pkg.engines.node.startsWith(`^${versions[0]}`)).toBe(true);
  });
});
