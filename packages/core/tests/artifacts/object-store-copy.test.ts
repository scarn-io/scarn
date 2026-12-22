import { describe, expect } from "bun:test";
import { gzipSync } from "node:zlib";
import {
  CopyObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import { concurrentTest } from "tests/utils";
import { InMemoryObjectStore } from "@/artifacts/infra/in-memory-object-store";
import { S3ObjectStore } from "@/artifacts/infra/s3-object-store";

const CONFIG = {
  bucket: "scarn-test",
  region: "us-east-1",
  endpoint: undefined,
  accessKeyId: "key",
  secretAccessKey: "secret",
  forcePathStyle: true,
};

type StubObject = {
  body: Uint8Array;
  contentType?: string;
  contentEncoding?: string;
};

/** A stub S3 API over a key map that records the commands it receives. */
const stubS3 = (objects: Map<string, StubObject>) => {
  const sent: string[] = [];
  const notFound = () =>
    Object.assign(new Error("NotFound"), { name: "NotFound" });
  // eslint-disable-next-line local/no-unknown-parameter-type
  const send = (command: unknown): Promise<unknown> => {
    sent.push((command as object).constructor.name);
    if (command instanceof HeadObjectCommand) {
      const object = objects.get(command.input.Key ?? "");
      return object
        ? Promise.resolve({
            ContentLength: object.body.byteLength,
            ContentType: object.contentType,
            ContentEncoding: object.contentEncoding,
          })
        : Promise.reject(notFound());
    }
    if (command instanceof GetObjectCommand) {
      const object = objects.get(command.input.Key ?? "");
      return object
        ? Promise.resolve({
            Body: { transformToByteArray: () => Promise.resolve(object.body) },
            ContentType: object.contentType,
            ContentEncoding: object.contentEncoding,
          })
        : Promise.reject(notFound());
    }
    if (command instanceof PutObjectCommand) {
      objects.set(command.input.Key ?? "", {
        body: command.input.Body as Uint8Array,
        ...(command.input.ContentType
          ? { contentType: command.input.ContentType }
          : {}),
      });
      return Promise.resolve({});
    }
    if (command instanceof CopyObjectCommand) {
      const sourceKey = decodeURIComponent(
        (command.input.CopySource ?? "").slice(`${CONFIG.bucket}/`.length),
      );
      const object = objects.get(sourceKey);
      if (!object) {
        return Promise.reject(notFound());
      }
      objects.set(command.input.Key ?? "", { ...object });
      return Promise.resolve({});
    }
    return Promise.reject(new Error("Unexpected command"));
  };
  return { client: { send } as unknown as S3Client, sent };
};

const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

describe("InMemoryObjectStore.copyObject", () => {
  concurrentTest(
    "copies raw and gzip-stored objects as plain bytes",
    async () => {
      const store = new InMemoryObjectStore();
      await store.putObject({ key: "raw", body: "hello", contentType: "a/b" });
      await store.putObject({
        key: "gz",
        body: "z".repeat(500),
        compress: true,
      });

      expect(await store.copyObject("raw", "raw-copy")).toEqual({
        sizeBytes: 5,
        contentType: "a/b",
      });
      expect(await store.copyObject("gz", "gz-copy")).toEqual({
        sizeBytes: 500,
        contentType: undefined,
      });
      expect(await store.headObject("gz-copy")).toEqual({
        sizeBytes: 500,
        contentType: undefined,
      });
      expect(text((await store.getObject("raw-copy"))?.body)).toBe("hello");
      expect(await store.copyObject("missing", "x")).toBeNull();
    },
  );
});

describe("S3ObjectStore.copyObject", () => {
  concurrentTest("copies a raw object server-side", async () => {
    const objects = new Map<string, StubObject>([
      [
        "artifacts/p/r/a b.html",
        { body: new TextEncoder().encode("<p>"), contentType: "text/html" },
      ],
    ]);
    const s3 = stubS3(objects);
    const store = new S3ObjectStore(CONFIG, s3.client);

    expect(
      await store.copyObject("artifacts/p/r/a b.html", "files/p/f/u"),
    ).toEqual({ sizeBytes: 3, contentType: "text/html" });
    expect(s3.sent).toEqual(["HeadObjectCommand", "CopyObjectCommand"]);
    expect(text(objects.get("files/p/f/u")?.body)).toBe("<p>");
  });

  concurrentTest(
    "rewrites a gzip-stored object decompressed instead of copying it",
    async () => {
      const objects = new Map<string, StubObject>([
        [
          "logs/x",
          {
            body: gzipSync(new TextEncoder().encode("line\n".repeat(50))),
            contentType: "text/plain",
            contentEncoding: "gzip",
          },
        ],
      ]);
      const s3 = stubS3(objects);
      const store = new S3ObjectStore(CONFIG, s3.client);

      expect(await store.copyObject("logs/x", "files/p/f/u")).toEqual({
        sizeBytes: 250,
        contentType: "text/plain",
      });
      expect(s3.sent).not.toContain("CopyObjectCommand");
      const copy = objects.get("files/p/f/u");
      expect(copy?.contentEncoding).toBeUndefined();
      expect(text(copy?.body)).toBe("line\n".repeat(50));
    },
  );

  concurrentTest("returns null when the source is missing", async () => {
    const store = new S3ObjectStore(CONFIG, stubS3(new Map()).client);
    expect(await store.copyObject("nope", "files/p/f/u")).toBeNull();
  });
});
