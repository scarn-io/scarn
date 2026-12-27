"use client";

import {
  Alert,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { ManagedConnectionContract } from "@scarn/api/frontend-contracts";
import {
  HTTP_OAUTH_CALLBACK_PATH,
  HTTP_OAUTH_LOOPBACK_REDIRECT_URI,
  httpOAuthProblems,
} from "@scarn/sdk/connectors";
import { scarnApiUrl } from "@/app/_lib/scarn-api-url";
import {
  KeyFieldInput,
  keyFieldDraftsComplete,
  type KeyFieldDraft,
} from "../project-mcp-key-connection";
import { TemplateRows, rowsFrom, type TemplateRow } from "./http-key-templates";

/**
 * An HTTP connection's OAuth 2 settings (ADR 0040, plan decision 13): the
 * provider's authorize, token and revocation URLs, scopes, extra authorize
 * parameters, and the confidential client Scarn signs in as, whose secret is
 * a project secret. Shows the redirect URIs the provider must allow.
 */

export type HttpAuthKind = "key" | "oauth";

export type OAuthDraft = {
  authorizationUrl: string;
  tokenUrl: string;
  revocationUrl: string;
  scopes: string;
  params: TemplateRow[];
  clientId: string;
  clientSecret: KeyFieldDraft;
};

type SavedOAuth = NonNullable<
  NonNullable<ManagedConnectionContract["http"]>["oauth"]
>;

export const CLIENT_SECRET_FIELD = "client_secret";

export const oauthDraftFrom = (oauth: SavedOAuth | undefined): OAuthDraft => ({
  authorizationUrl: oauth?.authorizationUrl ?? "",
  tokenUrl: oauth?.tokenUrl ?? "",
  revocationUrl: oauth?.revocationUrl ?? "",
  scopes: (oauth?.scopes ?? []).join(" "),
  params: rowsFrom(oauth?.authorizeParams),
  clientId: oauth?.client.clientId ?? "",
  clientSecret: oauth
    ? { source: "existing", secretName: oauth.client.clientSecret.project }
    : { source: "new", secretName: "CLIENT_SECRET", value: "" },
});

const scopeList = (scopes: string): string[] => [
  ...new Set(scopes.split(/[\s,]+/u).filter(Boolean)),
];

/** The draft's settings as the save body takes them, with the client secret's project secret. */
export const oauthBody = (draft: OAuthDraft, clientSecretProject: string) => ({
  authorizationUrl: draft.authorizationUrl.trim(),
  tokenUrl: draft.tokenUrl.trim(),
  ...(draft.revocationUrl.trim()
    ? { revocationUrl: draft.revocationUrl.trim() }
    : {}),
  scopes: scopeList(draft.scopes),
  ...(draft.params.length > 0
    ? {
        authorizeParams: Object.fromEntries(
          draft.params.map((row) => [row.name.trim(), row.template]),
        ),
      }
    : {}),
  client: {
    clientId: draft.clientId.trim(),
    clientSecret: { project: clientSecretProject },
  },
});

/** Problems with the draft's filled-in URLs and its parameters, as the save would report them. */
export const oauthDraftProblems = (draft: OAuthDraft): string[] => {
  const body = oauthBody(draft, "");
  return httpOAuthProblems(body, "").filter(
    (problem) =>
      !problem.startsWith('authorizationUrl ""') &&
      !problem.startsWith('tokenUrl ""'),
  );
};

export const oauthDraftComplete = (
  draft: OAuthDraft,
  secretNames: string[] | null,
): boolean =>
  draft.authorizationUrl.trim() !== "" &&
  draft.tokenUrl.trim() !== "" &&
  draft.clientId.trim() !== "" &&
  draft.params.every((row) => row.name.trim() !== "") &&
  oauthDraftProblems(draft).length === 0 &&
  secretNames !== null &&
  keyFieldDraftsComplete({ [CLIENT_SECRET_FIELD]: draft.clientSecret }, [
    ...secretNames,
  ]);

/** The redirect URI the provider must allow for web sign-ins: Scarn's OAuth callback. */
export const webRedirectUri = (): string => {
  const url = scarnApiUrl(HTTP_OAUTH_CALLBACK_PATH);
  if (!url.startsWith("/")) return url;
  return typeof window === "undefined"
    ? url
    : `${window.location.origin}${url}`;
};

export function HttpAuthChoice({
  value,
  disabled,
  onChange,
}: {
  value: HttpAuthKind;
  disabled: boolean;
  onChange: (value: HttpAuthKind) => void;
}) {
  return (
    <Stack>
      <Typography variant="subtitle2">Sign-in</Typography>
      <RadioGroup
        row
        aria-label="How Scarn signs in to the API"
        value={value}
        onChange={(event) => {
          onChange(event.target.value === "oauth" ? "oauth" : "key");
        }}
      >
        <FormControlLabel
          value="key"
          control={<Radio />}
          label="API key"
          disabled={disabled}
        />
        <FormControlLabel
          value="oauth"
          control={<Radio />}
          label="OAuth 2"
          disabled={disabled}
        />
      </RadioGroup>
    </Stack>
  );
}

export function HttpOAuthSettings({
  draft,
  secretNames,
  disabled,
  onChange,
}: {
  draft: OAuthDraft;
  secretNames: string[] | null;
  disabled: boolean;
  onChange: (draft: OAuthDraft) => void;
}) {
  const problems = oauthDraftProblems(draft);
  const set = (next: Partial<OAuthDraft>) => {
    onChange({ ...draft, ...next });
  };
  const urlField = (
    key: "authorizationUrl" | "tokenUrl" | "revocationUrl",
    label: string,
    helperText: string,
  ) => (
    <TextField
      size="small"
      label={label}
      value={draft[key]}
      disabled={disabled}
      placeholder="https://"
      error={problems.some((problem) => problem.startsWith(`${key} "`))}
      helperText={helperText}
      onChange={(event) => {
        set({ [key]: event.target.value });
      }}
    />
  );
  return (
    <Stack spacing={2} role="group" aria-label="OAuth 2 settings">
      <Alert severity="info">
        Register Scarn with the provider as a confidential web client using the
        authorization code flow, and allow these redirect URIs:{" "}
        <code>{webRedirectUri()}</code> (signing in here) and{" "}
        <code>{HTTP_OAUTH_LOOPBACK_REDIRECT_URI}</code> on any port (signing in
        with <code>scarn connections connect</code>).
      </Alert>
      {urlField(
        "authorizationUrl",
        "Authorize URL",
        "Where you sign in and consent.",
      )}
      {urlField(
        "tokenUrl",
        "Token URL",
        "Where Scarn gets and refreshes tokens.",
      )}
      {urlField(
        "revocationUrl",
        "Revocation URL (optional)",
        "Where Scarn revokes the token when you disconnect.",
      )}
      <TextField
        size="small"
        label="Scopes"
        value={draft.scopes}
        disabled={disabled}
        helperText="Separated by spaces or commas."
        onChange={(event) => {
          set({ scopes: event.target.value });
        }}
      />
      <TemplateRows
        kind="param"
        rows={draft.params}
        disabled={disabled}
        onChange={(params) => {
          set({ params });
        }}
      />
      {problems.length > 0 ? (
        <Typography variant="caption" color="error">
          {problems.join(". ")}
        </Typography>
      ) : null}
      <TextField
        size="small"
        label="Client ID"
        value={draft.clientId}
        disabled={disabled}
        onChange={(event) => {
          set({ clientId: event.target.value });
        }}
      />
      <KeyFieldInput
        field={{ name: "CLIENT_SECRET", label: "Client secret", env: "" }}
        draft={draft.clientSecret}
        secretNames={secretNames}
        disabled={disabled}
        onChange={(clientSecret) => {
          set({ clientSecret });
        }}
      />
    </Stack>
  );
}
