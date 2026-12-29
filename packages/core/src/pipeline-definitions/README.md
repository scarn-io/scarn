# Pipeline Definitions

This domain contains the definitions that describe how project work flows through pipelines.

Responsibilities in this domain include pipelines, their published versions, and step definitions.

- `pipeline-graph` — a pipeline handle (`pipeline_graphs`) and its immutable
  published versions (`pipeline_graph_versions` + `pipeline_graph_version_steps`).
  A version stores the validated JSON pipeline document
  (`@scarn/shared-core/pipelines`), its content hash, and the step definition
  version pinned for every step key the document uses. Publishing validates the
  document against the step catalog, pins the latest active step versions, and
  is a no-op when the hash matches the latest version. Activating points the
  pipeline's `current_version_id` at an existing version.
- `step-definition` — versioned step definitions with required input/result
  JSON schemas and declared error codes.
- `concurrency-group` — named concurrency groups. Core owns their format
  (`contracts/concurrency-group-contracts.ts`); the PUT route embeds it and
  the SDK's `defineConcurrencyGroup` leaves the checks to the server.
- `definition-batch` — `POST /projects/:projectId/definitions/validate`,
  which push calls before writing. It checks each definition against the
  same core and shared-core formats the publish routes use, including
  concurrency groups and project connectors.

Library entries are not stored here: they ship in `@scarn/sdk/library`, and
`scarn pipelines studio`'s Use writes them into the pipeline-builder
directory.

Do not place runtime execution state, queued or claimed work, or agent/runtime session records in this domain.
