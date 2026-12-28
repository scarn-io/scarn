import { describe, expect, test } from "bun:test";
import {
  Env,
  isEnvPart,
  isEnvRef,
  normalizeEnv,
  reviveEnvRef,
} from "../src/definitions/steps";

const roundTrip = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe("Env.template", () => {
  test("keeps the literal text and the Env.* values between it", () => {
    const token = Env.secret("VENDOR_TOKEN");
    const value = Env.template`Bearer ${token}`;
    expect(value).toEqual({
      kind: "template",
      strings: ["Bearer ", ""],
      values: [token],
    });
    expect(isEnvRef(value)).toBe(true);
    expect(isEnvPart(value)).toBe(false);
  });

  test("refuses a value that isn't an Env.value, Env.inherit or Env.secret", () => {
    expect(
      () =>
        Env.template`Bearer ${"literal" as unknown as ReturnType<typeof Env.secret>}`,
    ).toThrow(
      /Env.template: \$\{\} #1 must be an Env.value, Env.inherit or Env.secret/,
    );
    expect(
      () =>
        Env.template`x ${Env.basic(Env.secret("A"), Env.secret("B")) as unknown as ReturnType<typeof Env.secret>}`,
    ).toThrow(/not an Env.basic/);
  });

  test("refuses a strings list that doesn't fit its values", () => {
    expect(() => Env.template(["a"], Env.secret("A"))).toThrow(
      /one more string than values/,
    );
  });
});

describe("Env.basic", () => {
  test("holds the user and password values", () => {
    const user = Env.inherit({ from: "VENDOR_USER" });
    const pass = Env.secret("VENDOR_PASS");
    expect(Env.basic(user, pass)).toEqual({ kind: "basic", user, pass });
  });

  test("refuses a plain string", () => {
    expect(() =>
      Env.basic(
        "me" as unknown as ReturnType<typeof Env.secret>,
        Env.secret("P"),
      ),
    ).toThrow(
      /Env.basic: user must be an Env.value, Env.inherit or Env.secret, not the string "me"/,
    );
  });
});

describe("reviveEnvRef", () => {
  test("rebuilds a template and its values after JSON", () => {
    const original = Env.template`Bearer ${Env.secret("T")} ${Env.inherit({ from: "R" })}`;
    const revived = reviveEnvRef(roundTrip(original));
    expect(isEnvRef(revived)).toBe(true);
    expect(revived).toEqual(original);
    expect(revived.values.every((part) => isEnvPart(part))).toBe(true);
  });

  test("rebuilds a basic value and its parts after JSON", () => {
    const original = Env.basic(Env.inherit({ from: "U" }), Env.secret("P"));
    const revived = reviveEnvRef(roundTrip(original));
    expect(isEnvRef(revived)).toBe(true);
    expect(isEnvPart(revived.user)).toBe(true);
    expect(isEnvPart(revived.pass)).toBe(true);
    expect(revived).toEqual(original);
  });
});

describe("normalizeEnv", () => {
  test("refuses Env.template and Env.basic in a step's vars", () => {
    expect(() =>
      normalizeEnv({
        AUTH: Env.template`Bearer ${Env.secret("T")}` as unknown as string,
      }),
    ).toThrow(/Env.template is only for a connector's headers/);
  });
});
