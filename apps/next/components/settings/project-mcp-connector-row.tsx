"use client";

import {
  Button,
  Card,
  CardActions,
  CardContent,
  Chip,
  Stack,
  Typography,
} from "@mui/material";
import type { ProjectConnectorContract } from "@scarn/api/frontend-contracts";
import {
  connectorMethodLabel,
  connectorMethodUnavailableText,
} from "./project-mcp-connections-dialogs";
import { MachineOverridesNote } from "./project-mcp-machine-overrides-note";

/**
 * A catalog connector the project has no connection to: what it is, the
 * sign-in methods it offers (unavailable ones say why) and a Connect action
 * for admins. A local connector can't use a connection, so it says to set it
 * up on each machine instead.
 */
export function ProjectMcpConnectorRow({
  connector,
  canManage,
  onConnect,
}: {
  connector: ProjectConnectorContract;
  canManage: boolean;
  onConnect: () => void;
}) {
  const { label } = connector;
  const methods = connector.isSetOnEachMachine
    ? []
    : connector.methods.filter((method) => method.type !== "none");
  const canConnect = canManage && methods.length > 0;
  return (
    <Card
      component="section"
      variant="outlined"
      aria-label={`${label} connector`}
    >
      <CardContent>
        <Stack spacing={1}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="subtitle1" fontWeight={600}>
              {label}
            </Typography>
            {connector.isSetOnEachMachine ? (
              <Chip size="small" label="Set on each machine" />
            ) : null}
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {connector.description}
          </Typography>
          {methods.length > 0 ? (
            <Stack
              direction="row"
              spacing={1}
              useFlexGap
              flexWrap="wrap"
              aria-label={`${label} sign-in methods`}
            >
              {methods.map((method) => {
                const unavailable = connectorMethodUnavailableText(method);
                const methodLabel = connectorMethodLabel(method, label);
                return (
                  <Chip
                    key={method.id}
                    size="small"
                    variant="outlined"
                    label={
                      unavailable
                        ? `${methodLabel} · ${unavailable}`
                        : methodLabel
                    }
                    sx={unavailable ? { color: "text.secondary" } : undefined}
                  />
                );
              })}
            </Stack>
          ) : null}
          {connector.isSetOnEachMachine ? (
            <Typography variant="body2" color="text.secondary">
              {label} runs on each machine, so there&apos;s nothing to connect
              here. Set it up where your steps run.
            </Typography>
          ) : null}
          <MachineOverridesNote
            label={label}
            count={connector.machineOverrides}
          />
        </Stack>
      </CardContent>
      {canConnect ? (
        <CardActions sx={{ justifyContent: "flex-end", px: 2, pb: 2 }}>
          <Button variant="outlined" onClick={onConnect}>
            Connect {label}
          </Button>
        </CardActions>
      ) : null}
    </Card>
  );
}
