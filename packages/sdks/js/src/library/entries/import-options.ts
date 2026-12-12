import { z } from "zod";

/** The Scarn labels every imported item carries. */
export const nonEmptyLabels = z.tuple([z.string().min(1)], z.string().min(1));

/** When an import's schedule rule runs. */
export const importScheduleOptions = {
  /** Defaults to every 5 minutes. */
  cron: z.string().min(1).optional(),
  /** IANA timezone the cron is read in. Defaults to UTC. */
  timezone: z.string().min(1).optional(),
};
