/** The cron and timezone helpers schedule rules and the scheduler use. */
import { describe, expect, test } from "bun:test";
import {
  cronExpressionError,
  latestCronTimeAtOrBefore,
  nextCronTime,
  timezoneError,
} from "../../src/automations";

describe("cron and timezone checks", () => {
  test.each([
    "*/15 * * * *",
    "0 9 * * MON-FRI",
    "0 0 1 JAN *",
    "@daily",
    "@Hourly",
  ])("accepts %p", (cron) => {
    expect(cronExpressionError(cron)).toBeNull();
  });

  test.each([
    ["0 */15 * * * *", "no seconds field"],
    ["0 0 ? * *", "day of month"],
    ["0 0 L * *", "day of month"],
    ["0 0 15W * *", "day of month"],
    ["0 0 * * 1#2", "day of week"],
    ["61 * * * *", "minute"],
    ["@reboot", "isn't a cron alias"],
    ["* * *", "has 3 fields"],
  ])("rejects %p", (cron, message) => {
    expect(cronExpressionError(cron)).toContain(message);
  });

  test("timezones are IANA names", () => {
    expect(timezoneError("UTC")).toBeNull();
    expect(timezoneError("America/Argentina/Buenos_Aires")).toBeNull();
    expect(timezoneError("Mars/Olympus_Mons")).toContain("IANA");
    expect(timezoneError("")).toContain("IANA");
  });

  test("nextCronTime is strictly after and reads the timezone", () => {
    const at = new Date("2026-01-01T00:15:00.000Z");
    expect(nextCronTime("*/15 * * * *", "UTC", at)?.toISOString()).toBe(
      "2026-01-01T00:30:00.000Z",
    );
    expect(nextCronTime("@daily", "Europe/Stockholm", at)?.toISOString()).toBe(
      "2026-01-01T23:00:00.000Z",
    );
  });

  test("latestCronTimeAtOrBefore includes the instant itself and reads the timezone", () => {
    const at = new Date("2026-01-01T00:15:00.000Z");
    expect(
      latestCronTimeAtOrBefore("*/15 * * * *", "UTC", at)?.toISOString(),
    ).toBe("2026-01-01T00:15:00.000Z");
    expect(
      latestCronTimeAtOrBefore(
        "*/15 * * * *",
        "UTC",
        new Date("2026-01-01T00:14:59.999Z"),
      )?.toISOString(),
    ).toBe("2026-01-01T00:00:00.000Z");
    expect(
      latestCronTimeAtOrBefore(
        "0 9 * * *",
        "America/New_York",
        at,
      )?.toISOString(),
    ).toBe("2025-12-31T14:00:00.000Z");
  });
});
