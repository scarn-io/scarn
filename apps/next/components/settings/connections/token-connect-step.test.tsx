import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";
import type { ConnectContext } from "./connection-dialog";
import type { TokenCredentialForm } from "@/components/integrations/token-credential-form";
import { fixtureId } from "./connections-model.fixtures";

installDom();
const { render, fireEvent, cleanup, waitFor } =
  await import("@testing-library/react");
let credentialProps: Parameters<typeof TokenCredentialForm>[0];
const post = mock((body: object) =>
  Promise.resolve({ data: body, error: null }),
);
const refresh = mock(() => undefined);
void mock.module("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: { projects: () => ({ integrations: { post } }) },
  }),
}));
void mock.module("@/components/integrations/token-credential-form", () => ({
  TokenCredentialForm: (props: Parameters<typeof TokenCredentialForm>[0]) => {
    credentialProps = props;
    return (
      <form aria-label="Token form">
        <button
          type="button"
          disabled={!props.ready}
          onClick={() => {
            props.onVerified({
              credential: { secretId: fixtureId(4) },
              connection: { method: "saved", name: "Saved" },
              account: "user",
              repo: { id: 4, fullName: "acme/repo" },
            });
          }}
        >
          Verify
        </button>
      </form>
    );
  },
}));
const { TokenConnectStep } = await import("./token-connect-step");
const done = mock(() => undefined);
const context = (id: string): ConnectContext => ({
  row: {
    key: id,
    label: id,
    accounts: [],
    capabilities: [],
    source: "catalog",
    flags: [],
  },
  capability: {
    key: "webhooks",
    purpose: "",
    methods: [],
    state: "off",
    summary: "",
    signsInWith: "",
    details: [],
    action: null,
    targets: [],
  },
  method: {
    id,
    type: "apiKey",
    label: id,
    fields: [],
    warning: "Webhooks are off with a token.",
  },
  onBack: () => undefined,
  onClose: () => undefined,
  onConnected: done,
});
beforeEach(() => {
  post.mockClear();
  refresh.mockClear();
  done.mockClear();
});
afterEach(cleanup);

test("GitHub checked repository scope saves, warning becomes error, Done returns", async () => {
  const view = render(
    <TokenConnectStep
      {...context("github_token")}
      projectId="project"
      initialGitUrl="https://github.com/acme/repo"
    />,
  );
  expect(credentialProps.platform).toBe("github");
  expect(view.container.querySelectorAll("form")).toHaveLength(1);
  expect(view.queryByRole("dialog")).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Verify" }));
  await waitFor(() => {
    expect(view.getByRole("button", { name: "Done" })).toBeTruthy();
  });
  expect(post).toHaveBeenCalledWith({
    kind: "github_token",
    externalScope: { repos: [{ id: 4, fullName: "acme/repo" }] },
  });
  expect(view.getByRole("alert").className).toContain("standardError");
  expect(refresh).toHaveBeenCalledTimes(1);
  fireEvent.click(view.getByRole("button", { name: "Done" }));
  expect(done).toHaveBeenCalledTimes(1);
});

test("Jira requires valid HTTPS site and project keys, posts scope not token", async () => {
  const view = render(
    <TokenConnectStep
      {...context("jira")}
      projectId="project"
      initialGitUrl=""
    />,
  );
  expect(credentialProps.ready).toBe(false);
  fireEvent.change(view.getByLabelText(/Jira site URL/), {
    target: { value: "https://acme.atlassian.net" },
  });
  fireEvent.change(view.getByLabelText(/Project keys/), {
    target: { value: "123" },
  });
  expect(credentialProps.ready).toBe(false);
  fireEvent.change(view.getByLabelText(/Project keys/), {
    target: { value: "abc, def" },
  });
  expect(credentialProps.ready).toBe(true);
  fireEvent.click(view.getByRole("button", { name: "Verify" }));
  await waitFor(() => {
    expect(post).toHaveBeenCalledTimes(1);
  });
  expect(post).toHaveBeenCalledWith({
    kind: "jira",
    externalScope: {
      baseUrl: "https://acme.atlassian.net",
      projectKeys: ["ABC", "DEF"],
    },
  });
});

test("Bitbucket rejects another host and posts parsed repository after verification", async () => {
  const view = render(
    <TokenConnectStep
      {...context("bitbucket")}
      projectId="project"
      initialGitUrl="https://github.com/acme/repo"
    />,
  );
  expect(credentialProps.ready).toBe(false);
  fireEvent.change(view.getByLabelText(/Repository URL/), {
    target: { value: "https://bitbucket.org/acme/repo" },
  });
  fireEvent.click(view.getByRole("button", { name: "Verify" }));
  await waitFor(() => {
    expect(post).toHaveBeenCalledTimes(1);
  });
  expect(post).toHaveBeenCalledWith({
    kind: "bitbucket",
    externalScope: {
      repos: [{ workspace: "acme", slug: "repo", fullName: "acme/repo" }],
    },
  });
});
