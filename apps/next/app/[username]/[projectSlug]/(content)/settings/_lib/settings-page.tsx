import type { ReactNode } from "react";
import { Divider, Stack, Typography } from "@mui/material";
import { notFound } from "next/navigation";
import {
  getScarnApiClient,
  getScarnApiRequestHeaders,
} from "@/app/_lib/scarn-api-client";
import { loadProjectViewer } from "../../../_lib/project-viewer";

export type SettingsPageProps = {
  params: Promise<{ username: string; projectSlug: string }>;
};

export type SettingsSearchParams = Record<
  string,
  string | string[] | undefined
>;

export async function loadSettingsProject({
  username,
  projectSlug,
}: Awaited<SettingsPageProps["params"]>) {
  const { resolution, isMember } = await loadProjectViewer(
    username,
    projectSlug,
  );
  if (resolution.status !== "ok" || !isMember) notFound();

  return {
    project: resolution.project,
    requestHeaders: await getScarnApiRequestHeaders(),
    scarnApiClient: await getScarnApiClient(),
  };
}

export function SettingsPage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Stack>
      <Typography variant="h5" component="h2" sx={{ fontWeight: 600 }}>
        {title}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        {description}
      </Typography>
      <Divider sx={{ my: 2.5 }} />
      <Stack spacing={5}>{children}</Stack>
    </Stack>
  );
}
