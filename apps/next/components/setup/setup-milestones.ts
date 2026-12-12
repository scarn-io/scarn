/**
 * What the onboarding page (`/{user}/{project}/setup`) shows, derived from
 * the project's setup status: four milestones, the one command to run next,
 * and whether setup is finished. Only the viewer's own machines count; a
 * teammate's worker never completes "Worker online" for you. A machine whose
 * state can't be told, or a status read that failed, waits with a hedge and
 * never reads as offline.
 */
import type { ProjectSetupStatusContract } from "@scarn/api/frontend-contracts";
import { projectSubPath } from "@/app/(protected)/projects/_lib/project-routing";
import type { ProjectPresence } from "@/components/machines/use-project-presence";

export type SetupMilestoneId = "signed-in" | "project" | "worker" | "ai";

export type SetupMilestone = {
  id: SetupMilestoneId;
  label: string;
  /** `waiting` is the milestone being worked on; `pending` comes after it. */
  state: "done" | "waiting" | "pending";
};

export type SetupNextCommand = {
  command: string;
  hint: string;
};

export type SetupProgress = {
  milestones: SetupMilestone[];
  next: SetupNextCommand | null;
  /** One of the viewer's machines is online with an AI provider. */
  ready: boolean;
};

const INIT_IN_REPO: SetupNextCommand = {
  command: "scarn init",
  hint: "Run this in your repo's folder. It signs you in, connects the AI you already use and starts a worker.",
};

export function deriveSetupMilestones(
  status: ProjectSetupStatusContract | null,
  presence: ProjectPresence,
): SetupProgress {
  const mine = status?.mine ?? [];
  const online = mine.filter((machine) => machine.online === true);
  const withAi = online.find((machine) => machine.providers.ids.length > 0);
  const firstOnline = withAi ?? online[0];
  const unsure = presence === "unknown" || mine.some((m) => m.online === null);

  const workerDone = firstOnline !== undefined;
  const aiDone = withAi !== undefined;

  const worker: SetupMilestone = workerDone
    ? { id: "worker", label: `${firstOnline.name} is online`, state: "done" }
    : {
        id: "worker",
        label: workerWaitingLabel(mine.length > 0, unsure),
        state: "waiting",
      };
  const ai: SetupMilestone = aiDone
    ? {
        id: "ai",
        label: `AI connected · ${withAi.providers.ids.join(", ")}`,
        state: "done",
      }
    : {
        id: "ai",
        label: "AI connected",
        state: workerDone ? "waiting" : "pending",
      };

  return {
    milestones: [
      { id: "signed-in", label: "Signed in", state: "done" },
      { id: "project", label: "Project created", state: "done" },
      worker,
      ai,
    ],
    next: nextCommand({ known: mine.length > 0, workerDone, aiDone, unsure }),
    ready: aiDone,
  };
}

function workerWaitingLabel(known: boolean, unsure: boolean): string {
  if (unsure) return "Worker online · can't see your machines right now";
  return known
    ? "Worker online · waiting for your machine"
    : "Worker online · waiting for your terminal";
}

function nextCommand({
  known,
  workerDone,
  aiDone,
  unsure,
}: {
  known: boolean;
  workerDone: boolean;
  aiDone: boolean;
  unsure: boolean;
}): SetupNextCommand | null {
  if (aiDone) return null;
  if (workerDone) {
    return {
      command: "scarn init",
      hint: "Your worker is online but has no AI to run tasks with. Run scarn init again in your repo to connect one.",
    };
  }
  if (!known) return INIT_IN_REPO;
  return {
    command: "scarn work",
    hint: unsure
      ? "If the worker is already running, this page updates by itself. Otherwise start it in your repo's folder."
      : "Your machine is set up but its worker isn't running. Start it in your repo's folder.",
  };
}

/** Where a finished setup goes: the pipeline builder, with its welcome. */
export function setupBuilderPath(username: string, projectSlug: string) {
  return `${projectSubPath(username, projectSlug, "pipelines", "new")}?welcome=1`;
}
