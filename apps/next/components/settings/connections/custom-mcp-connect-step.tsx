"use client";

import { useState } from "react";
import { Alert, Button, Stack, Typography } from "@mui/material";
import { useRouter } from "next/navigation";
import { CustomKeyConnectionBody } from "../project-mcp-custom-key-connection";
import type { CustomConnectContext } from "./connection-dialog";
import { DialogHeader } from "./dialog-chrome";
import { HttpConnectionForm } from "./http-connection-form";
import { OpenApiImport } from "./http-openapi-import";

/** Custom setup stays inside ConnectionDialog; browser OAuth creation is not yet exposed by the API. */
export function CustomMcpConnectStep({
  projectId,
  onBack,
  onClose,
  onConnected,
}: CustomConnectContext & { projectId: string }) {
  const [method, setMethod] = useState<"headers" | "oauth" | "http" | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const router = useRouter();
  if (method === "http") {
    return (
      <HttpConnectionForm
        projectId={projectId}
        renderOperationsActions={(seam) => (
          <OpenApiImport projectId={projectId} seam={seam} />
        )}
        onClose={() => {
          setMethod(null);
        }}
        onSaved={() => {
          router.refresh();
        }}
        onDone={onConnected}
      />
    );
  }
  if (method === "headers") {
    return (
      <>
        <CustomKeyConnectionBody
          projectId={projectId}
          onClose={onClose}
          onSavingChange={setSaving}
          onSaved={() => {
            router.refresh();
            onConnected();
          }}
        />
        <Button
          color="inherit"
          disabled={saving}
          onClick={() => {
            setMethod(null);
          }}
          sx={{ m: 2 }}
        >
          Back
        </Button>
      </>
    );
  }
  return (
    <>
      <DialogHeader title="Add a custom connection" onClose={onClose} />
      <Stack spacing={2} sx={{ p: 3 }}>
        {method === "oauth" ? (
          <Alert severity="info">
            Custom MCP OAuth servers must currently be connected from the Scarn
            CLI. Browser sign-in is available for catalog servers and for
            reconnecting existing custom servers without a supplied client.
          </Alert>
        ) : (
          <>
            <Typography variant="body2">
              Connect an MCP server, choosing how it authenticates, or a plain
              HTTP API. Key values are stored as project secrets.
            </Typography>
            <Button
              variant="outlined"
              onClick={() => {
                setMethod("oauth");
              }}
            >
              OAuth
            </Button>
            <Button
              variant="outlined"
              onClick={() => {
                setMethod("headers");
              }}
            >
              Headers
            </Button>
            <Button
              variant="outlined"
              onClick={() => {
                setMethod("http");
              }}
            >
              HTTP API
            </Button>
          </>
        )}
        <Button
          color="inherit"
          onClick={
            method
              ? () => {
                  setMethod(null);
                }
              : onBack
          }
        >
          Back
        </Button>
      </Stack>
    </>
  );
}
