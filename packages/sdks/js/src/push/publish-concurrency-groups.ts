import type { CollectedConcurrencyGroup } from "./collect-definitions";
import {
  ConcurrencyGroupsApiError,
  type ConcurrencyGroupsClient,
} from "../definitions/concurrency-groups/concurrency-groups-client";

/**
 * Upserts each group whose settings differ from the server's. Lists the
 * server's named groups once, and only when there is a group to push.
 */
export async function publishConcurrencyGroups(
  groups: readonly CollectedConcurrencyGroup[],
  projectId: string,
  client: ConcurrencyGroupsClient,
  log: (msg: string) => void,
): Promise<{
  publishedConcurrencyGroups: string[];
  unchangedConcurrencyGroups: string[];
}> {
  const publishedConcurrencyGroups: string[] = [];
  const unchangedConcurrencyGroups: string[] = [];
  if (groups.length === 0) {
    return { publishedConcurrencyGroups, unchangedConcurrencyGroups };
  }
  const onServer = new Map(
    (
      await withConcurrencyGroupError("Could not list concurrency groups", () =>
        client.listByProjectId(projectId),
      )
    ).map((group) => [group.name, group]),
  );
  for (const { key, content, sourceFile } of groups) {
    const current = onServer.get(key);
    const unchanged =
      current !== undefined &&
      current.per === content.per &&
      current.max === content.max &&
      current.waiting === content.waiting &&
      current.description === (content.description ?? null);
    if (!unchanged) {
      await withConcurrencyGroupError(
        `Could not publish concurrency group "${key}" (${sourceFile})`,
        () => client.upsert(projectId, key, content),
      );
    }
    log(
      `✓ concurrency group ${key} → ${unchanged ? "unchanged" : "published"} (${sourceFile})`,
    );
    (unchanged ? unchangedConcurrencyGroups : publishedConcurrencyGroups).push(
      key,
    );
  }
  return { publishedConcurrencyGroups, unchangedConcurrencyGroups };
}

/** Rethrows an API rejection with `context` in front of the server's message. */
async function withConcurrencyGroupError<T>(
  context: string,
  request: () => Promise<T>,
): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof ConcurrencyGroupsApiError)) throw error;
    throw new Error(`${context}: ${error.message}`, { cause: error });
  }
}
