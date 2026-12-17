"use client";

import { useCallback, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Alert, Button, Stack, Typography } from "@mui/material";
import type {
  CustomKeyConnectionContract,
  ManagedConnectionContract,
  ManagedConnectionPresetContract,
  ManagedKeyConnectionContract,
  ManagedOAuthCallbackError,
  ProjectConnectorContract,
} from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { parseApiError } from "@/app/_lib/api-error";
import { useHasProjectPermission } from "@/components/project-route-context";
import { redirectToUrl } from "./full-page-redirect";
import { managedOAuthCallbackErrorMessage } from "./project-mcp-connection-messages";
import {
  ProjectMcpConnectionCard,
  type Flash,
  type SaveKeyHandler,
} from "./project-mcp-connection-card";
import { ProjectMcpConnectorRow } from "./project-mcp-connector-row";
import { StartConnectionDialog } from "./project-mcp-connections-dialogs";
import { CustomKeyConnectionDialog } from "./project-mcp-custom-key-connection";
import {
  saveKeyConnection,
  type SaveKeyInput,
} from "./project-mcp-key-connection";

/**
 * The connections a connector's place in the catalog shows: those created
 * from it, or (for a connector with a preset) pointing at its MCP URL.
 */
const connectionsFor = (
  connector: ProjectConnectorContract,
  connections: ManagedConnectionContract[],
  presets: ManagedConnectionPresetContract[],
): ManagedConnectionContract[] => {
  const resource = presets.find(
    (preset) => preset.key === connector.id,
  )?.resource;
  return connections.filter(
    (connection) =>
      connection.preset === connector.id ||
      (connection.preset === null && connection.resource === resource),
  );
};

/**
 * Project settings "MCP connections": every catalog connector in order. A
 * connector the project is connected to shows its connection's card; one it
 * isn't shows a row with its sign-in methods and a Connect action (a local
 * connector says to set it up on each machine). Custom connections, made
 * from the CLI or as custom key connections here, follow the catalog.
 * Admins (`secrets:write`) connect,
 * confirm, reconnect and disconnect; other members see the status
 * read-only. Adding or changing a custom key connection also needs
 * `settings:write`: it sends project secrets to a URL the admin types. No
 * token ever reaches this component; a key pasted into a dialog is saved as
 * a project secret and then dropped.
 *
 * `presets` supplies each preset's provider removal link; `callbackError` is
 * the safe code the OAuth callback put on `?error=`.
 */
export function ProjectMcpConnectionsPanel({
  projectId,
  initialConnections,
  presets,
  connectors: initialConnectors,
  callbackError,
}: {
  projectId: string;
  initialConnections: ManagedConnectionContract[];
  presets: ManagedConnectionPresetContract[];
  connectors: ProjectConnectorContract[];
  callbackError: ManagedOAuthCallbackError | null;
}) {
  const canManage = useHasProjectPermission("secrets:write");
  const canWriteSettings = useHasProjectPermission("settings:write");
  const canAddCustomKey = canManage && canWriteSettings;
  const canListTools = useHasProjectPermission("executions:write");
  const router = useRouter();
  const pathname = usePathname();
  const [connections, setConnections] = useState(initialConnections);
  const [connectors, setConnectors] = useState(initialConnectors);
  const [adding, setAdding] = useState<ProjectConnectorContract | null>(null);
  const [customKey, setCustomKey] = useState<{
    connection?: ManagedConnectionContract;
  } | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash | null>(
    callbackError
      ? {
          severity: "error",
          text: managedOAuthCallbackErrorMessage(callbackError),
        }
      : null,
  );

  const clearCallbackParams = () => {
    router.replace(pathname, { scroll: false });
  };

  const reload = useCallback(async () => {
    const { data } = await getBrowserScarnApiClient()
      .api.projects({ projectId })
      ["mcp-connections"].get();
    if (Array.isArray(data)) {
      setConnections(data);
    }
  }, [projectId]);

  const replaceConnection = (next: ManagedConnectionContract) => {
    setConnections((current) =>
      current.map((connection) =>
        connection.id === next.id ? next : connection,
      ),
    );
  };

  /** Shows a saved key connection in its card and its connector's details, and refreshes the secrets' "Used by". */
  const applyKeyConnection = (
    connectorId: string,
    saved: ManagedKeyConnectionContract,
  ) => {
    const { method, optionChoices, fields, ...connection } = saved;
    setConnections((current) =>
      current.some((each) => each.id === connection.id)
        ? current.map((each) => (each.id === connection.id ? connection : each))
        : [...current, connection],
    );
    setConnectors((current) =>
      current.map((connector) =>
        connector.id === connectorId
          ? {
              ...connector,
              connection: {
                id: connection.id,
                name: connection.name,
                state: connection.state,
                reasonCode: connection.reasonCode,
                method,
                optionChoices,
                fields,
              },
            }
          : connector,
      ),
    );
    setFlash({
      severity: "success",
      text: `${connection.label} connected. Steps in this project can now use it.`,
    });
    router.refresh();
  };

  /** Shows a saved custom key connection in its card and refreshes the secrets' "Used by". */
  const applyCustomKeyConnection = (
    connection: CustomKeyConnectionContract,
  ) => {
    setConnections((current) =>
      current.some((each) => each.id === connection.id)
        ? current.map((each) => (each.id === connection.id ? connection : each))
        : [...current, connection],
    );
    setCustomKey(null);
    setFlash({
      severity: "success",
      text: `${connection.label} saved. Steps in this project can now use it.`,
    });
    router.refresh();
  };

  /** Saves `connector`'s key connection from the connect dialog; `onDone` closes it. */
  const saveKey = (
    connector: ProjectConnectorContract,
    input: SaveKeyInput,
    handlers: Parameters<SaveKeyHandler>[1],
  ) => {
    handlers.setError(null);
    handlers.setSaving(true);
    void saveKeyConnection(projectId, connector, input)
      .then((result) => {
        if (!result.ok) {
          handlers.setError(result.message);
          return;
        }
        handlers.onDone();
        applyKeyConnection(connector.id, result.connection);
      })
      .catch(() => {
        handlers.setError(
          `Couldn't save the ${connector.label} connection. Try again.`,
        );
      })
      .finally(() => {
        handlers.setSaving(false);
      });
  };

  const startAdding = (connector: ProjectConnectorContract) => {
    setAddError(null);
    setFlash(null);
    setAdding(connector);
  };

  const closeAdding = () => {
    if (isStarting) return;
    setAdding(null);
    setAddError(null);
  };

  const handleAdd = (
    connector: ProjectConnectorContract,
    choices: Record<string, string>,
  ) => {
    const fallback = `Couldn't start connecting to ${connector.label}.`;
    setAddError(null);
    setIsStarting(true);
    void getBrowserScarnApiClient()
      .api.projects({ projectId })
      ["mcp-connections"].post(
        connector.options.length > 0
          ? { preset: connector.id, choices }
          : { preset: connector.id },
      )
      .then(({ data, error }) => {
        if (error) {
          setIsStarting(false);
          setAddError(parseApiError(error, fallback));
          return;
        }
        redirectToUrl(data.authorizationUrl);
      })
      .catch(() => {
        setIsStarting(false);
        setAddError(fallback);
      });
  };

  const renderCard = (
    connection: ManagedConnectionContract,
    connector?: ProjectConnectorContract,
  ) => (
    <ProjectMcpConnectionCard
      key={connection.id}
      projectId={projectId}
      connection={connection}
      connector={connector}
      removalUrl={
        presets.find((preset) => preset.key === connection.preset)
          ?.removalUrl ?? null
      }
      canManage={canManage}
      canListTools={canListTools}
      onChange={replaceConnection}
      onSaveKey={
        connector
          ? (input, handlers) => {
              saveKey(connector, input, handlers);
            }
          : undefined
      }
      onChangeCustomKey={
        connection.preset === null && connection.key !== null && canAddCustomKey
          ? () => {
              setFlash(null);
              setCustomKey({ connection });
            }
          : undefined
      }
      reload={reload}
      onFlash={setFlash}
      onSettled={clearCallbackParams}
    />
  );

  const shown = new Set<string>();
  const catalog = connectors.map((connector) => {
    const own = connectionsFor(connector, connections, presets).filter(
      (connection) => !shown.has(connection.id),
    );
    for (const connection of own) shown.add(connection.id);
    return { connector, own };
  });
  const custom = connections.filter((connection) => !shown.has(connection.id));

  return (
    <Stack spacing={2}>
      {flash ? (
        <Alert
          severity={flash.severity}
          onClose={() => {
            setFlash(null);
            if (callbackError) clearCallbackParams();
          }}
        >
          {flash.text}
        </Alert>
      ) : null}

      {!canManage ? (
        <Alert severity="info">
          Only project admins can add, reconnect or disconnect connections.
        </Alert>
      ) : null}

      {connections.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          This project has no connections yet.
        </Typography>
      ) : null}

      {catalog.map(({ connector, own }) =>
        own.length > 0 ? (
          own.map((connection) => renderCard(connection, connector))
        ) : (
          <ProjectMcpConnectorRow
            key={connector.id}
            connector={connector}
            canManage={canManage}
            onConnect={() => {
              startAdding(connector);
            }}
          />
        ),
      )}

      {custom.map((connection) => renderCard(connection))}

      {canAddCustomKey ? (
        <Button
          variant="outlined"
          sx={{ alignSelf: "flex-start" }}
          onClick={() => {
            setFlash(null);
            setCustomKey({});
          }}
        >
          Add custom key connection
        </Button>
      ) : null}

      {customKey ? (
        <CustomKeyConnectionDialog
          projectId={projectId}
          connection={customKey.connection}
          onClose={() => {
            setCustomKey(null);
          }}
          onSaved={applyCustomKeyConnection}
        />
      ) : null}

      {adding ? (
        <StartConnectionDialog
          label={adding.label}
          kind="connect"
          projectId={projectId}
          connector={adding}
          isSaving={isStarting}
          errorMessage={addError}
          onClose={closeAdding}
          onConfirm={(choices) => {
            handleAdd(adding, choices);
          }}
          onSaveKey={(input) => {
            saveKey(adding, input, {
              setSaving: setIsStarting,
              setError: setAddError,
              onDone: () => {
                setAdding(null);
              },
            });
          }}
        />
      ) : null}
    </Stack>
  );
}
