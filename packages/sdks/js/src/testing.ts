/**
 * In-memory fakes for unit-testing a code step's `fn` outside a Scarn run:
 * connector clients, work items, the project store and project files. Each
 * takes the step's own connectors or features and applies the same rules as
 * the real client.
 */
export {
  createFakeConnectorClients,
  type FakeConnectorClient,
  type FakeConnectorClients,
  type FakeMcpCall,
  type FakeMcpTool,
} from "./steps/fake-mcp-clients";
export {
  createFakeWorkItems,
  type FakeWorkItem,
  type FakeWorkItems,
  type FakeWorkItemsOptions,
} from "./steps/fake-work-items";
export {
  createFakeStore,
  type FakeStore,
  type FakeStoreEntry,
  type FakeStoreOptions,
} from "./steps/fake-store";
export {
  createFakeFiles,
  type FakeFile,
  type FakeFiles,
  type FakeFilesOptions,
} from "./steps/fake-files";
