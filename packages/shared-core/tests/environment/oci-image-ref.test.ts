import { describe, expect, test } from "bun:test";
import {
  MAX_OCI_IMAGE_NAME_LENGTH,
  ociImageRefSchema,
} from "../../src/environment";

const digest = `sha256:${"a".repeat(64)}`;

describe("ociImageRefSchema", () => {
  test.each([
    "ubuntu",
    "ubuntu:24.04",
    "library/ubuntu",
    "ghcr.io/a/b:1",
    `a/b@${digest}`,
    `ghcr.io/acme/tools:1.2@${digest}`,
    "localhost:5000/x:y",
    "localhost/x",
    "registry.example.com:443/team/app_name/sub-dir:v1.0-rc_1",
    "my--image",
  ])("accepts %s", (ref) => {
    const result = ociImageRefSchema.safeParse(ref);
    expect(result.success).toBe(true);
    expect(result.data).toBe(ref);
  });

  test.each([
    "",
    " ",
    "ubuntu ",
    "ubu ntu",
    "ubuntu\n",
    "Ubuntu",
    "ghcr.io/Acme/tools",
    "ghcr.io//tools",
    "a//b",
    "//ubuntu",
    "ubuntu/",
    "ubuntu:",
    "ubuntu:-tag",
    "ubuntu@sha256:abc",
    "ubuntu@",
    `ubuntu:${"t".repeat(129)}`,
    "-ubuntu",
    "ubuntu-",
    "ubuntu..x",
  ])("rejects %j", (ref) => {
    expect(ociImageRefSchema.safeParse(ref).success).toBe(false);
  });

  test("rejects a name longer than the limit", () => {
    const name = `a/${"b".repeat(MAX_OCI_IMAGE_NAME_LENGTH)}`;
    expect(ociImageRefSchema.safeParse(name).success).toBe(false);
    expect(
      ociImageRefSchema.safeParse(
        `a/${"b".repeat(MAX_OCI_IMAGE_NAME_LENGTH - 2)}`,
      ).success,
    ).toBe(true);
  });
});
