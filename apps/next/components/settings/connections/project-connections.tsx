"use client";

import { useState } from "react";
import { Alert, Button, Stack } from "@mui/material";
import { usePathname, useRouter } from "next/navigation";
import type {
  AutomationListItemContract,
  ManagedConnectionContract,
  ManagedConnectionPresetContract,
} from "@scarn/api/frontend-contracts";
import type { Grant } from "@scarn/sdk/definitions/steps";
import { useHasProjectPermission } from "@/components/project-route-context";
import { CustomKeyConnectionBody } from "../project-mcp-custom-key-connection";
import { ConnectionStatusCard } from "../project-mcp-connection-cards";
import { ConnectionsList } from "./connections-list";
import type { ConnectionsInput } from "./connections-model";
import type { ConnectContext } from "./connection-dialog";
import { CustomMcpConnectStep } from "./custom-mcp-connect-step";
import {
  IntegrationCapabilityDetails,
  type IntegrationNotice,
} from "./integration-capability";
import { HttpConnectionForm } from "./http-connection-form";
import {
  HttpOAuthConnectStep,
  isOAuthHttpConnection,
} from "./http-oauth-sign-in";
import { OpenApiImport } from "./http-openapi-import";
import { KeyConnectStep } from "./key-connect-step";
import { McpCapabilityDetails, McpConnectionActions } from "./mcp-capability";
import { McpOAuthConnectStep } from "./mcp-oauth-connect-step";
import { OAuthConnectStep } from "./oauth-connect-step";
import { TokenConnectStep } from "./token-connect-step";
import { definitionChanged } from "./tools-capability";

export type ProjectConnectionsProps = Omit<ConnectionsInput, "automations"> & {
  projectId: string;
  projectGitUrl: string;
  automations: readonly AutomationListItemContract[];
  stepGrants: ReadonlyMap<string, readonly Grant[]>;
  presets: readonly ManagedConnectionPresetContract[];
};

/** Production composition; the shell owns navigation, each flow owns its existing API calls. */
export function ProjectConnections({
  projectId,
  projectGitUrl,
  stepGrants,
  presets,
  ...input
}: ProjectConnectionsProps) {
  const canWrite = useHasProjectPermission("settings:write");
  const canWriteSecrets = useHasProjectPermission("secrets:write");
  const canManageMcp = canWrite && canWriteSecrets;
  const canListTools = useHasProjectPermission("executions:write");
  const router = useRouter();
  const pathname = usePathname();
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<IntegrationNotice | null>(null);
  const [updates, setUpdates] = useState<{
    source: ConnectionsInput["mcpConnections"];
    values: ReadonlyMap<string, ManagedConnectionContract>;
  } | null>(null);
  const connections = input.mcpConnections.map((connection) =>
    updates?.source === input.mcpConnections
      ? (updates.values.get(connection.id) ?? connection)
      : connection,
  );
  const changed = (connection: ManagedConnectionContract) => {
    setUpdates((current) => ({
      source: input.mcpConnections,
      values: new Map(
        current?.source === input.mcpConnections ? current.values : [],
      ).set(connection.id, connection),
    }));
  };
  const renderConnect = (context: ConnectContext) => {
    const finish = (callback: () => void) => () => {
      setSelected(null);
      setEditing(false);
      callback();
    };
    const props = {
      ...context,
      projectId,
      onBack: finish(context.onBack),
      onClose: finish(context.onClose),
      onConnected: finish(context.onConnected),
    };
    if (context.capability.key === "webhooks") {
      return context.method.type === "popup" ? (
        <OAuthConnectStep {...props} returnTo={pathname} />
      ) : (
        <TokenConnectStep
          key={`${context.row.key}:${context.method.id}`}
          {...props}
          initialGitUrl={projectGitUrl}
        />
      );
    }
    if (!canManageMcp) {
      return (
        <Stack spacing={1} sx={{ p: 3 }}>
          <Alert severity="info">
            Managing MCP credentials requires secrets access.
          </Alert>
          <Button onClick={props.onBack}>Back</Button>
        </Stack>
      );
    }
    const targets = context.capability.targets.flatMap((target) =>
      target.type === "mcp" ? [target.connection] : [],
    );
    const connection = selected
      ? targets.find((target) => target.id === selected)
      : targets.length === 1
        ? targets[0]
        : undefined;
    if (targets.length > 1 && !connection) {
      return (
        <Stack spacing={1} sx={{ p: 3 }}>
          <Alert severity="info">
            Choose the account to reconnect from its details.
          </Alert>
          <Button onClick={props.onBack}>Back</Button>
        </Stack>
      );
    }
    const oauthHttp = isOAuthHttpConnection(connection) ? connection : null;
    if (oauthHttp && !editing) {
      return (
        <HttpOAuthConnectStep
          key={oauthHttp.id}
          {...props}
          connection={oauthHttp}
        />
      );
    }
    if (
      connection?.kind === "http" &&
      (context.method.type === "apiKey" || oauthHttp)
    ) {
      return (
        <HttpConnectionForm
          key={connection.id}
          projectId={projectId}
          connection={connection}
          renderOperationsActions={(seam) => (
            <OpenApiImport projectId={projectId} seam={seam} />
          )}
          onClose={props.onClose}
          onSaved={() => {
            router.refresh();
          }}
          onDone={props.onConnected}
        />
      );
    }
    if (context.method.type === "apiKey") {
      return context.capability.connector ? (
        <KeyConnectStep
          key={`${context.row.key}:${context.method.id}:${connection?.id ?? "new"}`}
          {...props}
          {...(connection ? { connection } : {})}
        />
      ) : (
        <CustomKeyConnectionBody
          key={connection?.id ?? context.row.key}
          projectId={projectId}
          {...(connection ? { connection } : {})}
          onClose={props.onClose}
          onSaved={() => {
            router.refresh();
            props.onConnected();
          }}
        />
      );
    }
    return (
      <McpOAuthConnectStep
        key={`${context.row.key}:${selected ?? "new"}`}
        {...props}
        {...(connection ? { connection } : {})}
      />
    );
  };
  return (
    <Stack spacing={2}>
      {notice ? (
        <Alert
          severity={notice.severity}
          onClose={() => {
            setNotice(null);
          }}
        >
          {notice.text}
        </Alert>
      ) : null}
      <ConnectionsList
        {...input}
        mcpConnections={connections}
        canWrite={canWrite}
        renderConnect={renderConnect}
        renderCustomConnection={
          canManageMcp
            ? (context) => (
                <CustomMcpConnectStep {...context} projectId={projectId} />
              )
            : undefined
        }
        renderCapabilityDetails={(context) => (
          <Stack spacing={1}>
            {context.capability.targets.some(
              (target) =>
                target.type === "integration" || target.type === "slack",
            ) ? (
              <IntegrationCapabilityDetails
                projectId={projectId}
                capability={context.capability}
                canWrite={canWrite}
                automations={input.automations}
                stepGrants={stepGrants}
                onDisconnected={setNotice}
              />
            ) : null}
            <McpCapabilityDetails
              {...context}
              projectId={projectId}
              canListTools={canListTools}
            />
            {context.capability.targets.map((target) =>
              target.type === "mcp" ? (
                <ConnectionStatusCard
                  key={target.connection.id}
                  connection={target.connection}
                  removalUrl={
                    presets.find(
                      (preset) => preset.key === target.connection.preset,
                    )?.removalUrl ?? null
                  }
                  canManage={false}
                  onConnect={null}
                  onReconnect={null}
                  onDisconnect={() => {}}
                  keyDetails={
                    target.connection.key
                      ? {
                          methodLabel: target.connection.key.method,
                          secrets: Object.entries(
                            target.connection.key.fields,
                          ).map(([field, reference]) => ({
                            field,
                            secret: reference.project,
                          })),
                        }
                      : null
                  }
                />
              ) : null,
            )}
          </Stack>
        )}
        renderCapabilityActions={({ capability, onConnect }) =>
          canManageMcp ? (
            <Stack spacing={1}>
              {capability.targets.map((target) =>
                target.type === "mcp" ? (
                  <Stack key={target.connection.id} spacing={1}>
                    <McpConnectionActions
                      projectId={projectId}
                      connection={target.connection}
                      onChange={changed}
                      {...(!target.connection.key &&
                      !target.connection.suppliedClient
                        ? {
                            onReconnect: (
                              connection: ManagedConnectionContract,
                            ) => {
                              const method = capability.methods.find(
                                (item) => item.type === "popup",
                              );
                              if (!method) return;
                              setSelected(connection.id);
                              setEditing(false);
                              onConnect(method);
                            },
                          }
                        : {})}
                    />
                    {(target.connection.key ||
                      isOAuthHttpConnection(target.connection)) &&
                    !target.connection.suppliedClient ? (
                      <Button
                        onClick={() => {
                          const method = capability.methods.find((item) =>
                            target.connection.key
                              ? item.type === "apiKey" &&
                                item.id === target.connection.key.method
                              : item.type === "popup",
                          );
                          if (!method) return;
                          setSelected(target.connection.id);
                          setEditing(!target.connection.key);
                          onConnect(method);
                        }}
                      >
                        {definitionChanged(target.connection)
                          ? `Approve and reconnect ${target.connection.name}`
                          : target.connection.kind === "http"
                            ? `Edit ${target.connection.name}`
                            : `Change key for ${target.connection.name}`}
                      </Button>
                    ) : null}
                  </Stack>
                ) : null,
              )}
            </Stack>
          ) : null
        }
      />
    </Stack>
  );
}
