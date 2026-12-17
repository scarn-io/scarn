import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { UserSecretContract } from "@scarn/core/secrets/secret/contracts/secret-contracts";
import {
  UserSecretsPanel,
  apiState,
  buildKey,
  cleanup,
  fireEvent,
  render,
  resetApiState,
  waitFor,
  within,
} from "./api-keys-panel-test-support";

const buildUserSecret = (
  overrides: Partial<Omit<UserSecretContract, "kind">> = {},
) =>
  buildKey({
    id: "0198f2c4-0000-7000-8000-0000000000a1",
    kind: "user_secret",
    name: "DATADOG_API_KEY",
    lastFour: "dd12",
    expiresAt: null,
    lastUsedAt: null,
    ...overrides,
  });

describe("UserSecretsPanel", () => {
  beforeEach(() => {
    resetApiState();
  });

  afterEach(() => {
    cleanup();
  });

  test("lists only user secrets, with name, last four and last used", async () => {
    apiState.listResult = {
      data: [
        buildUserSecret({ lastUsedAt: "2026-06-02T00:00:00.000Z" }),
        buildKey(),
      ],
      error: null,
    };
    const view = render(<UserSecretsPanel />);

    const row = await view.findByRole("row", {
      name: /Secret DATADOG_API_KEY/,
    });
    expect(within(row).getByText("••••dd12")).toBeTruthy();
    expect(within(row).queryByText("Never")).toBeNull();
    expect(view.queryByText("Work Jira")).toBeNull();
    expect(apiState.listCalls).toEqual([{ query: { kind: "user_secret" } }]);
  });

  test("shows an empty state when there are none", async () => {
    const view = render(<UserSecretsPanel />);

    expect(await view.findByText("No secrets yet.")).toBeTruthy();
  });

  test("adding posts a user_secret, lists it, and never shows the value", async () => {
    const created = buildUserSecret({ name: "MY_TOKEN", lastFour: "wxyz" });
    apiState.createResult = { data: created, error: null };
    const view = render(<UserSecretsPanel />);
    await view.findByText("No secrets yet.");

    fireEvent.click(view.getByRole("button", { name: "Add secret" }));
    const dialog = view.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: " MY_TOKEN " },
    });
    const value = within(dialog).getByLabelText("Value");
    expect(value.getAttribute("type")).toBe("password");
    fireEvent.change(value, { target: { value: "top-secret-wxyz" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save secret" }),
    );

    await view.findByRole("row", { name: /Secret MY_TOKEN/ });
    expect(apiState.createCalls).toEqual([
      { kind: "user_secret", name: "MY_TOKEN", value: "top-secret-wxyz" },
    ]);
    expect(view.container.textContent).not.toContain("top-secret");
    expect(view.getByText("Saved MY_TOKEN.")).toBeTruthy();
  });

  test("a failed save keeps the dialog open with the API's message", async () => {
    apiState.createResult = {
      data: null,
      error: {
        status: 409,
        value: {
          status: 409,
          code: "SECRET_NAME_TAKEN",
          detail: "You already have a secret with that name.",
        },
      },
    };
    const view = render(<UserSecretsPanel />);
    await view.findByText("No secrets yet.");

    fireEvent.click(view.getByRole("button", { name: "Add secret" }));
    const dialog = view.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "TAKEN" },
    });
    fireEvent.change(within(dialog).getByLabelText("Value"), {
      target: { value: "v" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save secret" }),
    );

    expect(
      await within(dialog).findByText(
        "You already have a secret with that name.",
      ),
    ).toBeTruthy();
  });

  test("renaming sends { name } and updates the row", async () => {
    const secret = buildUserSecret();
    apiState.listResult = { data: [secret], error: null };
    apiState.renameResult = {
      data: { ...secret, name: "RENAMED" },
      error: null,
    };
    const view = render(<UserSecretsPanel />);
    await view.findByRole("row", { name: /Secret DATADOG_API_KEY/ });

    fireEvent.click(
      view.getByRole("button", { name: "Rename DATADOG_API_KEY" }),
    );
    const dialog = view.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "RENAMED" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));

    await view.findByRole("row", { name: /Secret RENAMED/ });
    expect(apiState.renameCalls).toEqual([
      { secretId: secret.id, body: { name: "RENAMED" } },
    ]);
  });

  test("delete asks for confirmation before removing it", async () => {
    const secret = buildUserSecret();
    apiState.listResult = { data: [secret], error: null };
    const view = render(<UserSecretsPanel />);
    await view.findByRole("row", { name: /Secret DATADOG_API_KEY/ });

    fireEvent.click(
      view.getByRole("button", { name: "Delete DATADOG_API_KEY" }),
    );
    const dialog = view.getByRole("dialog");
    expect(within(dialog).getByText("Delete DATADOG_API_KEY?")).toBeTruthy();
    expect(apiState.deleteCalls).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(
        view.queryByRole("row", { name: /Secret DATADOG_API_KEY/ }),
      ).toBeNull();
    });
    expect(apiState.deleteCalls).toEqual([secret.id]);
  });
});
