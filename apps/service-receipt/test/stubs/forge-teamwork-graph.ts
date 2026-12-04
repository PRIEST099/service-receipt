// Offline stand-in for @forge/teamwork-graph (aliased in vitest.config.mts). Tests inject their own GraphClient;
// this only keeps imports of the Forge bindings from loading the real SDK.
const notInTests = async () => {
  throw new Error('@forge/teamwork-graph is not available offline');
};
export const graph = { setObjects: notInTests, getObjectIndexStatusByExternalId: notInTests, getObjectByExternalId: notInTests, deleteObjectsByExternalId: notInTests };
export const types = {};
export default graph;
