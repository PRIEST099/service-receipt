// Offline stand-in for @forge/resolver with the real call shape: getDefinitions() returns a
// function taking { call: { functionKey, payload }, context }.
type Fn = (req: { payload: unknown; context: unknown }) => unknown;

export default class Resolver {
  private fns = new Map<string, Fn>();
  define(key: string, fn: Fn) {
    this.fns.set(key, fn);
    return this;
  }
  getDefinitions() {
    return async (p: { call: { functionKey: string; payload?: unknown }; context: unknown }) => {
      const fn = this.fns.get(p.call.functionKey);
      if (!fn) throw new Error(`Resolver has no definition for '${p.call.functionKey}'.`);
      return fn({ payload: p.call.payload, context: p.context });
    };
  }
}
