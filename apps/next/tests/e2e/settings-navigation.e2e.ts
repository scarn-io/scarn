import { expect, test, type Page } from "@playwright/test";
import { projectRoutePath } from "./models/pages/project-route";
import { InvitePage } from "./models/pages/invite-page";
import { createSecondUserContext } from "./support/create-logged-in-context";
import { goToPage } from "./support/go-to-page";
import { apiPost, createProject } from "./support/seed";

const sections = [
  { label: "General", path: "", content: "Automations" },
  { label: "Members", path: "/members", content: "Collaborators" },
  { label: "Connections", path: "/connections", content: "Connections" },
  { label: "Secrets", path: "/secrets", content: "Secrets" },
  { label: "Storage", path: "/storage", content: "Active share links" },
  { label: "Deliveries", path: "/deliveries", content: "Deliveries" },
] as const;

async function settingsPath(page: Page) {
  const project = await createProject(page, {
    name: `Settings navigation ${crypto.randomUUID()}`,
    description: "Real settings routes and responsive navigation.",
  });
  return `${projectRoutePath(project.location)}/settings`;
}

for (const mobile of [false, true]) {
  test(`${mobile ? "mobile tabs" : "desktop compact sidebar"} navigate every section and support browser Back`, async ({
    page,
  }) => {
    test.slow();
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const base = await settingsPath(page);
    await page.goto(base);
    const desktop = page.getByRole("navigation", {
      name: "Settings sections",
      includeHidden: true,
    });
    const tabs = page.getByRole("tablist", {
      name: "Settings sections",
      includeHidden: true,
    });
    await expect(mobile ? tabs : desktop).toBeVisible();
    await expect(mobile ? desktop : tabs).toBeHidden();
    if (!mobile) {
      const mainNav = page.getByRole("navigation", {
        name: "Main",
        exact: true,
      });
      await expect(
        mainNav.getByRole("button", { name: "Expand sidebar" }),
      ).toBeVisible();
      await expect(mainNav).toHaveCSS("width", "56px");
    }
    for (const section of sections) {
      const item = (mobile ? tabs : desktop).getByRole(
        mobile ? "tab" : "link",
        {
          name: section.label,
          exact: true,
        },
      );
      await item.click();
      await expect(page).toHaveURL(`${base}${section.path}`);
      await expect(item).toHaveAttribute("aria-current", "page");
      if (mobile) await expect(item).toHaveAttribute("aria-selected", "true");
      await expectSection(page, section.content);
    }
    await page.goBack();
    await expect(page).toHaveURL(`${base}/storage`);
    await expectSection(page, "Active share links");
    await expect(
      (mobile ? tabs : desktop).getByRole(mobile ? "tab" : "link", {
        name: "Storage",
        exact: true,
      }),
    ).toHaveAttribute("aria-current", "page");
  });
}

test("connection picker and service dialog preserve push, replace and Back URL state", async ({
  page,
}) => {
  const base = await settingsPath(page);
  const connections = `${base}/connections`;
  await page.goto(base);
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("link", { name: "Connections", exact: true })
    .click();
  await page.getByRole("link", { name: "Add connection" }).click();
  const picker = page.getByRole("dialog", {
    name: "Add connection to project",
  });
  await expect(picker).toBeVisible();
  await expect(page).toHaveURL(`${connections}?service=add`);
  await picker.getByRole("button", { name: /Notion Tools/u }).click();
  const service = page.getByRole("dialog", { name: "Connect Notion" });
  await expect(service).toBeVisible();
  await expect(page).toHaveURL(
    `${connections}?service=notion&connectionCapability=tools&connectionFrom=pick`,
  );
  await page.goBack();
  await expect(page).toHaveURL(`${connections}?service=add`);
  await expect(picker).toBeVisible();
  await page.goForward();
  await expect(service).toBeVisible();
  await service.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(`${connections}?service=add`);
  await expect(picker).toBeVisible();
  await page.goBack();
  await expect(service).toBeVisible();
  await expect(page).toHaveURL(
    `${connections}?service=notion&connectionCapability=tools&connectionFrom=pick`,
  );
  await service.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).toHaveURL(connections);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(`${connections}?service=add`);
  await expect(picker).toBeVisible();
  await picker.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).toHaveURL(connections);
  await page.goBack();
  await expect(page).toHaveURL(connections);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a read-only member cannot mutate settings and can still read Deliveries", async ({
  browser,
  page,
}) => {
  test.slow();
  const project = await createProject(page, {
    name: "Read-only settings e2e",
    description: "Built-in read role settings permissions.",
  });
  const { inviteUrl } = await apiPost<{ inviteUrl: string }>(
    page,
    `/projects/${project.id}/invites`,
    { restriction: "any_authenticated_user", role: "read" },
  );
  const reader = await createSecondUserContext(browser);
  try {
    await (await goToPage(reader.page, InvitePage, inviteUrl)).accept();
    const base = `${projectRoutePath(project.location)}/settings`;
    for (const section of sections) {
      await reader.page.goto(`${base}${section.path}`);
      if (section.label === "Members") {
        await expect(
          reader.page.getByRole("main").getByRole("alert"),
        ).toHaveText("Only project admins can invite collaborators.");
      } else {
        await expectSection(reader.page, section.content);
      }
      await expect(
        reader.page.getByRole("main").getByRole("button", {
          name: /^(Save|Save defaults|Invite Collaborator|Add secret|Delete|Revoke|Remove)/u,
        }),
      ).toHaveCount(0);
    }
    await expect(
      reader.page.getByRole("group", { name: "Delivery filters" }),
    ).toBeVisible();
    await reader.page.goto(`${base}/connections?service=add`);
    const denied = reader.page.getByRole("dialog", { name: "Connections" });
    await expect(denied).toContainText(
      "You do not have permission to add connections.",
    );
    await expect(
      reader.page.getByRole("link", { name: "Add connection" }),
    ).toHaveCount(0);
    await reader.page.goto(
      `${base}/connections?service=notion&connectionCapability=tools&connectionFrom=pick`,
    );
    const details = reader.page.getByRole("dialog", {
      name: "Notion",
      exact: true,
    });
    await expect(details).toBeVisible();
    await expect(
      details.getByRole("button", { name: /Connect|Disconnect|Reconnect/u }),
    ).toHaveCount(0);
  } finally {
    await reader.context.close();
  }
});

async function expectSection(page: Page, content: string) {
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { name: content, exact: true }).last(),
  ).toBeVisible();
  switch (content) {
    case "Automations":
      await expect(
        main.getByText("No automations", { exact: true }),
      ).toBeVisible();
      break;
    case "Collaborators":
      await expect(
        main.getByRole("list", { name: "Project members" }),
      ).toBeVisible();
      break;
    case "Connections":
      await expect(main.getByRole("alert")).toContainText(
        "Nothing connected yet.",
      );
      break;
    case "Secrets":
      await expect(
        main.getByText("No secrets yet.", { exact: true }),
      ).toBeVisible();
      break;
    case "Active share links":
      await expect(
        main.locator('a[href$="/settings/files?path=/runs"]'),
      ).toHaveText("Files");
      await expect(
        main.getByText("No active share links.", { exact: true }),
      ).toBeVisible();
      break;
    case "Deliveries":
      await expect(
        main.getByRole("group", { name: "Delivery filters" }),
      ).toBeVisible();
      await expect(
        main.getByText("No deliveries", { exact: true }),
      ).toBeVisible();
      break;
    default:
      throw new Error(`Missing loaded-content assertion for ${content}`);
  }
}

for (const section of sections) {
  test(`direct ${section.label} URL loads its selected settings section`, async ({
    page,
  }) => {
    const base = await settingsPath(page);
    await page.goto(`${base}${section.path}`);
    const nav = page.getByRole("navigation", { name: "Settings sections" });
    await expect(nav).toBeVisible();
    await expect(
      nav.getByRole("link", { name: section.label, exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    await expectSection(page, section.content);
  });
}
