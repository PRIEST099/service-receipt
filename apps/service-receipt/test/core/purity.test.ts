// src/core is pure (ARCHITECTURE.md section 2): no @forge/* import, no clock, no randomness,
// no I/O (node:crypto is allowed), and no stub left behind. This scans the source text, so a
// later change that breaks the rule fails here rather than on a live site.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const CORE = fileURLToPath(new URL('../../src/core/', import.meta.url));

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? tsFiles(p) : p.endsWith('.ts') ? [p] : [];
  });
}

/** Source without comments, so a comment that names a forbidden call is not a finding. */
function code(path: string): string {
  return readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const FILES = tsFiles(CORE).map((p) => ({ name: relative(CORE, p), text: code(p) }));

/** [what the pattern forbids, the pattern]. Samples for the stricter ones are tested below. */
const PATTERNS: readonly (readonly [string, RegExp])[] = [
  ['an @forge/* import', /from\s+['"]@forge\//],
  ['a clock read (Date.now)', /\bDate\.now\s*\(/],
  ['a clock read (new Date() without a value)', /\bnew\s+Date\s*\(\s*\)/],
  ['randomness (Math.random or crypto random)', /\bMath\.random\s*\(|\brandom(UUID|Bytes|Int)\s*\(/],
  ['process access', /\bprocess\./],
  ['a stub that throws "not implemented"', /not implemented/i],
  // Stricter patterns from the M1 review (each was injected by hand and passed the list above):
  ['Date() called as a function (the current time as a string)', /(?<![.\w$])(?<!\bnew\s+)Date\s*\(/],
  ['new Date without arguments or parentheses', /\bnew\s+Date\s*(\(\s*\)|[;,)\]}\n])/],
  ['performance timers', /\bperformance\s*\./],
  ['crypto random values', /\bgetRandomValues\s*\(|\brandomFillSync\s*\(/],
  ['a dynamic import', /\bimport\s*\(/],
  ['require()', /\brequire\s*\(/],
  ['process via globalThis or bracket access', /globalThis\s*(\.\s*process|\[\s*['"]process['"]\s*\])/],
  ['timers or network', /\b(setTimeout|setInterval|setImmediate|fetch)\s*\(/],
];

describe('src/core purity', () => {
  it('scans every core module (sanity: the list is not empty and includes the rules)', () => {
    expect(FILES.length).toBeGreaterThanOrEqual(28);
    expect(FILES.map((f) => f.name)).toContain(join('rules', 'billedTwice.ts'));
  });

  it.each(PATTERNS.map(([what, pattern]) => [what, pattern] as const))('no core module contains %s', (_what, pattern) => {
    const offenders = FILES.filter((f) => pattern.test(f.text)).map((f) => f.name);
    expect(offenders).toEqual([]);
  });

  it('core imports only core modules and node:crypto', () => {
    const offenders: string[] = [];
    for (const f of FILES) {
      for (const m of f.text.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) {
        const spec = m[1]!;
        if (spec === 'node:crypto' || spec.startsWith('./') || spec.startsWith('../')) continue;
        offenders.push(`${f.name}: ${spec}`);
      }
      // A relative import must not leave src/core (for example into ports or adapters).
      for (const m of f.text.matchAll(/from\s+['"](\.\.\/[^'"]*)['"]/g)) {
        const depth = f.name.split(/[\\/]/).length - 1;
        const ups = m[1]!.split('/').filter((s) => s === '..').length;
        if (ups > depth) offenders.push(`${f.name}: ${m[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('the stricter purity patterns catch what they name', () => {
  const SAMPLES: Record<string, string> = {
    'Date() called as a function (the current time as a string)': 'const t = Date();',
    'new Date without arguments or parentheses': 'const t = new Date;',
    'performance timers': 'const t = performance.now();',
    'crypto random values': 'crypto.getRandomValues(buf);',
    'a dynamic import': "const fs = await import('node:fs');",
    'require()': "const fs = require('fs');",
    'process via globalThis or bracket access': "const p = globalThis['process'];",
    'timers or network': 'setTimeout(f, 1);',
  };
  const byName = new Map(PATTERNS);

  it.each(Object.entries(SAMPLES))('%s: caught in %s', (what, sample) => {
    expect(byName.get(what)?.test(sample)).toBe(true);
  });

  it("lateEvidence's formatting of an input-derived instant and Date.parse are allowed", () => {
    for (const ok of ['new Date(ms).toISOString()', 'Date.parse(x)']) {
      expect(PATTERNS.filter(([, p]) => p.test(ok)).map(([w]) => w)).toEqual([]);
    }
  });
});
