import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const stub = (name: string): string => fileURLToPath(new URL(`./test/stubs/${name}.ts`, import.meta.url));

// No Atlassian login, no network. @forge/* is aliased to local stubs (ARCHITECTURE.md section 3,
// adapters row), so the adapter tests run the real adapter code against in-memory platforms.
export default defineConfig({
  resolve: {
    alias: {
      '@forge/api': stub('forge-api'),
      '@forge/kvs': stub('forge-kvs'),
      '@forge/sql': stub('forge-sql'),
      '@forge/events': stub('forge-events'),
      '@forge/resolver': stub('forge-resolver'),
      '@forge/teamwork-graph': stub('forge-teamwork-graph'),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    exclude: ['test/live/**', 'node_modules/**'],
    passWithNoTests: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/core/types.ts', 'src/core/index.ts'],
      reporter: ['text', 'html'],
    },
  },
});
