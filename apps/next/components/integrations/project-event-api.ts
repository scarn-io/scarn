import { ProjectIntegrations } from "@scarn/sdk/client";
import { apiClientHeaders } from "@scarn/observability/analytics/api-client";
import { getConfiguredPublicScarnApiOrigin } from "@/app/_lib/scarn-api-url";

const api = new ProjectIntegrations();
const options = () => ({
  baseUrl: getConfiguredPublicScarnApiOrigin() ?? window.location.origin,
  credentials: "include" as const,
  headers: apiClientHeaders("web"),
});

export async function loadProjectReadiness(projectId: string) {
  const { data, error } = await api.getProjectIntegrationReadiness({
    ...options(),
    path: { projectId },
  });
  if (error) throw new Error("Could not load integration readiness.");
  return data;
}

export type ProjectReadiness = Awaited<ReturnType<typeof loadProjectReadiness>>;
export type IntegrationRuleStatus =
  ProjectReadiness["automations"][number]["statuses"][number];

export async function loadProjectDeliveries(
  projectId: string,
  query: {
    source?: "github" | "slack";
    event?: string;
    status?: "received" | "processed" | "failed";
    offset: number;
  },
) {
  const { data, error } = await api.listProjectDeliveries({
    ...options(),
    path: { projectId },
    query: { ...query, limit: 30 },
  });
  if (error) throw new Error("Could not load deliveries.");
  return data;
}

export type ProjectDeliveries = Awaited<
  ReturnType<typeof loadProjectDeliveries>
>;
