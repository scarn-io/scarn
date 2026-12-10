"use client";

import { useState } from "react";
import {
  Alert,
  Button,
  Card,
  CardContent,
  Stack,
  Typography,
} from "@mui/material";
import type { ProjectChatDefaults } from "@scarn/core/conversations/chat-config/contracts/chat-defaults-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { parseApiError } from "@/app/_lib/api-error";
import { useHasProjectPermission } from "@/components/project-route-context";
import { useProjectEnvironments } from "@/components/tasks/use-project-environments";
import { ChatConfigFormSections } from "./chat-config-form-sections";
import {
  chatDefaultsFormError,
  toChatDefaultsForm,
  toChatDefaultsLayer,
  type ChatDefaultsForm,
} from "./project-chat-defaults-form";
import { useChatConcurrencyGroups } from "./use-chat-concurrency-groups";

const INHERITOR_LABELS: Record<
  ProjectChatDefaults["inheritedBy"][number]["kind"],
  string
> = {
  web: "chats started on the web",
};

const SAVE_FALLBACK = "Couldn't save the chat defaults. Try again.";

/**
 * Project settings "Chat defaults": the chat config every new chat starts
 * from — prompt, environment, git, concurrency, timeout and work item tools.
 * Members without `settings:write` see the values read-only.
 */
export function ProjectChatDefaultsPanel({
  projectId,
  initialChatDefaults,
}: {
  projectId: string;
  initialChatDefaults: ProjectChatDefaults;
}) {
  const canEdit = useHasProjectPermission("settings:write");
  const environments = useProjectEnvironments(projectId);
  const groups = useChatConcurrencyGroups(projectId);
  const [inheritedBy, setInheritedBy] = useState(
    initialChatDefaults.inheritedBy,
  );
  const [form, setForm] = useState(() =>
    toChatDefaultsForm(initialChatDefaults.effective),
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const disabled = !canEdit || isSaving;

  const update = (patch: Partial<ChatDefaultsForm>) => {
    setSuccessMessage(null);
    setForm((current) => ({ ...current, ...patch }));
  };

  const save = () => {
    const formError = chatDefaultsFormError(form);
    if (formError) {
      setError(formError);
      return;
    }
    setError(null);
    setSuccessMessage(null);
    setIsSaving(true);
    void getBrowserScarnApiClient()
      .api.projects({ projectId })
      ["chat-defaults"].patch({ chatDefaults: toChatDefaultsLayer(form) })
      .then(({ data, error: apiError }) => {
        if (apiError) {
          setError(parseApiError(apiError, SAVE_FALLBACK));
          return;
        }
        setForm(toChatDefaultsForm(data.effective));
        setInheritedBy(data.inheritedBy);
        setSuccessMessage("Saved the chat defaults.");
      })
      .catch(() => {
        setError(SAVE_FALLBACK);
      })
      .finally(() => {
        setIsSaving(false);
      });
  };

  const inheritors = inheritedBy.map(({ kind }) => INHERITOR_LABELS[kind]);

  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {inheritors.length > 0
          ? `Used by ${inheritors.join(", ")}. `
          : "No chats use these defaults yet. "}
        Changes apply to new conversations only.
      </Typography>
      {successMessage ? (
        <Alert severity="success">{successMessage}</Alert>
      ) : null}
      {error ? <Alert severity="error">{error}</Alert> : null}
      {canEdit ? null : (
        <Alert severity="info">
          Only project admins can change the chat defaults.
        </Alert>
      )}
      <Card variant="outlined">
        <CardContent>
          <ChatConfigFormSections
            form={form}
            update={update}
            disabled={disabled}
            environments={environments}
            groups={groups}
          />
        </CardContent>
      </Card>
      {canEdit ? (
        <Stack direction="row" justifyContent="flex-end">
          <Button variant="contained" disabled={isSaving} onClick={save}>
            {isSaving ? "Saving…" : "Save chat defaults"}
          </Button>
        </Stack>
      ) : null}
    </Stack>
  );
}
