// Offline stand-in for @forge/kvs: an in-memory map with FAIL_IF_EXISTS.
export const store = new Map<string, unknown>();

export class StubKvsError extends Error {
  code = 'KEY_ALREADY_EXISTS';
  responseDetails = { status: 409 };
}

export const kvs = {
  async get<T>(key: string): Promise<T | undefined> {
    return store.has(key) ? (structuredClone(store.get(key)) as T) : undefined;
  },
  async set<T>(key: string, value: T, opts?: { keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS' }): Promise<void> {
    if (opts?.keyPolicy === 'FAIL_IF_EXISTS' && store.has(key)) throw new StubKvsError(`key ${key} exists`);
    store.set(key, structuredClone(value));
  },
  async delete(key: string): Promise<void> {
    store.delete(key);
  },
};
export default kvs;
