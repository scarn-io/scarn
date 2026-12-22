import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cleanup, render } from "@testing-library/react";
import { installDom } from "@/tests/support/install-dom";

const { formatBytes, formatCount, UsageMetric } =
  await import("./usage-metric");
const { ProjectStoreUsage } = await import("./project-store-usage");

describe("UsageMetric", () => {
  beforeEach(() => {
    installDom();
  });

  afterEach(() => {
    cleanup();
  });

  test("shows current against the limit with a percentage and bar", () => {
    const view = render(
      <UsageMetric
        label="Entries"
        current={250}
        limit={1000}
        format={formatCount}
      />,
    );

    expect(
      view.getByText(`250 / ${(1000).toLocaleString()} (25%)`),
    ).toBeTruthy();
    expect(
      view.getByRole("progressbar", { name: "Entries usage" }),
    ).toBeTruthy();
  });

  test("shows no limit and no bar when the limit is null", () => {
    const view = render(
      <UsageMetric
        label="Storage"
        current={2048}
        limit={null}
        format={formatBytes}
      />,
    );

    expect(view.getByText("2.0 KiB (no limit)")).toBeTruthy();
    expect(view.queryAllByRole("progressbar")).toHaveLength(0);
  });
});

describe("ProjectStoreUsage", () => {
  beforeEach(() => {
    installDom();
  });

  afterEach(() => {
    cleanup();
  });

  test("bars entries against the project cap and bytes against the org cap", () => {
    const view = render(
      <ProjectStoreUsage
        usage={{
          entries: 50,
          bytes: 1024 ** 2,
          limits: { maxEntries: 100, maxStorageBytes: 4 * 1024 ** 2 },
        }}
      />,
    );

    expect(view.getByText("50 / 100 (50%)")).toBeTruthy();
    expect(view.getByText("1.0 MiB / 4.0 MiB (25%)")).toBeTruthy();
    expect(view.getAllByRole("progressbar")).toHaveLength(2);
    expect(view.getByText(/shared with your organization/)).toBeTruthy();
  });

  test("shows no limit on an unlimited plan", () => {
    const view = render(
      <ProjectStoreUsage
        usage={{
          entries: 50,
          bytes: 512,
          limits: { maxEntries: null, maxStorageBytes: null },
        }}
      />,
    );

    expect(view.getByText("50 (no limit)")).toBeTruthy();
    expect(view.getByText("512 B (no limit)")).toBeTruthy();
    expect(view.queryAllByRole("progressbar")).toHaveLength(0);
  });
});
