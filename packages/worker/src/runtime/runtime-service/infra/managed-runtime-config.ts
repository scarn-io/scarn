import { createHash } from "node:crypto";
import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ManagedRuntimeId } from "@scarn/shared-core/environment";
import { PIPELINE_BUILDER_DIR } from "@scarn/sdk/push";
import {
  MANAGED_DEVCONTAINERS_DIR,
  MANAGED_RUNTIMES,
} from "../domain/managed-runtimes";
import { buildPipelineBuilderInstallCommand } from "../domain/pipeline-builder-install-command";
import {
  PIPELINE_BUILDER_LOCKFILES,
  type PipelineBuilderLockfileName,
} from "../domain/pipeline-builder-lockfiles";

/**
 * Synthesizes the `devcontainer.json` a managed runtime launches with. The
 * config is written into the clone, so the launcher and the patchers resolve it
 * exactly like a repo-owned config; nothing else about the launch changes.
 */

/** Workspace-relative POSIX path of the config for `id`. */
export function managedRuntimeConfigPath(id: ManagedRuntimeId): string {
  return path.posix.join(MANAGED_DEVCONTAINERS_DIR, id, "devcontainer.json");
}

/** Workspace-relative POSIX path of the config for image `ref`. */
export function imageRuntimeConfigPath(ref: string): string {
  const hash = createHash("sha256").update(ref).digest("hex").slice(0, 12);
  return path.posix.join(
    MANAGED_DEVCONTAINERS_DIR,
    `image-${hash}`,
    "devcontainer.json",
  );
}

/**
 * A generated config as JSON text: `name`, `image`, and the optional
 * `remoteUser` and `onCreateCommand`. No cache volume, mounts or env; the
 * launch patchers add those like for a repo-owned config.
 *
 * `patchDevcontainerEnv` strips `//...` with a regex before `JSON.parse`, so a
 * `//` inside any string (a URL in a command, say) would corrupt the config
 * downstream. Rendering refuses to produce one.
 */
export function renderGeneratedDevcontainerConfig(input: {
  name: string;
  image: string;
  remoteUser?: string | undefined;
  onCreateCommand?: string | undefined;
}): string {
  const rendered = JSON.stringify(
    {
      name: input.name,
      image: input.image,
      ...(input.remoteUser !== undefined
        ? { remoteUser: input.remoteUser }
        : {}),
      ...(input.onCreateCommand !== undefined
        ? { onCreateCommand: input.onCreateCommand }
        : {}),
    },
    null,
    2,
  );
  if (rendered.includes("//")) {
    throw new Error(
      `Runtime config "${input.name}" rendered a config containing "//", which the devcontainer patcher would strip as a comment.`,
    );
  }
  return `${rendered}\n`;
}

/**
 * The managed runtime's config: its `image`, `remoteUser` and, when
 * `installPipelineBuilder` is set (a code step), an `onCreateCommand` that
 * installs the pipeline-builder dependencies. An agent step only needs the
 * clone, so its config carries no install.
 */
export function renderManagedRuntimeConfig(input: {
  id: ManagedRuntimeId;
  lockfilePresence: ReadonlySet<PipelineBuilderLockfileName>;
  installPipelineBuilder: boolean;
}): string {
  const definition = MANAGED_RUNTIMES[input.id];
  return renderGeneratedDevcontainerConfig({
    name: `scarn-managed-${input.id}`,
    image: definition.image,
    remoteUser: definition.remoteUser,
    ...(input.installPipelineBuilder
      ? {
          onCreateCommand: buildPipelineBuilderInstallCommand({
            present: input.lockfilePresence,
            definition,
          }),
        }
      : {}),
  });
}

/**
 * An image runtime's config: the image as built, so no `remoteUser` (the
 * image's default user) and no setup command.
 */
export function renderImageRuntimeConfig(ref: string): string {
  return renderGeneratedDevcontainerConfig({
    name: "scarn-image",
    image: ref,
  });
}

async function readLockfilePresence(
  workspacePath: string,
): Promise<ReadonlySet<PipelineBuilderLockfileName>> {
  const builderDir = path.join(workspacePath, PIPELINE_BUILDER_DIR);
  const present = new Set<PipelineBuilderLockfileName>();
  for (const { name } of PIPELINE_BUILDER_LOCKFILES) {
    try {
      await access(path.join(builderDir, name));
      present.add(name);
    } catch {
      continue;
    }
  }
  return present;
}

/**
 * Write the managed config for `id` into the clone, choosing the install from
 * the lockfile the clone's pipeline-builder carries. Returns the
 * workspace-relative config path, to use where `resolveDevcontainerConfig`
 * would have returned one.
 */
export async function writeManagedRuntimeConfig(input: {
  workspacePath: string;
  id: ManagedRuntimeId;
  installPipelineBuilder: boolean;
}): Promise<string> {
  const relativePath = managedRuntimeConfigPath(input.id);
  const content = renderManagedRuntimeConfig({
    id: input.id,
    lockfilePresence: input.installPipelineBuilder
      ? await readLockfilePresence(input.workspacePath)
      : new Set(),
    installPipelineBuilder: input.installPipelineBuilder,
  });
  return writeGeneratedConfig(input.workspacePath, relativePath, content);
}

/**
 * Write the config for image `ref` into the clone. Returns the
 * workspace-relative config path; the same ref always maps to the same path.
 */
export async function writeImageRuntimeConfig(input: {
  workspacePath: string;
  ref: string;
}): Promise<string> {
  return writeGeneratedConfig(
    input.workspacePath,
    imageRuntimeConfigPath(input.ref),
    renderImageRuntimeConfig(input.ref),
  );
}

async function writeGeneratedConfig(
  workspacePath: string,
  relativePath: string,
  content: string,
): Promise<string> {
  const absolutePath = path.join(workspacePath, relativePath);
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, content, "utf8");
  return relativePath;
}
