import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Serves one local bare repository over HTTPS with Basic auth, through
 * `git http-backend`, so a container's `git push` to it needs a credential
 * (the git credential relay's, under `gitCredentials: "auto"`). Every request
 * without the expected credential gets a 401 challenge. The certificate is
 * self-signed, so clients must skip verification.
 */
export class HttpsGitBackend {
  /** Outcome of each request's credential check; the credential is never kept. */
  readonly authOutcomes: ("missing" | "accepted" | "rejected")[] = [];
  private server: ReturnType<typeof Bun.serve> | null = null;
  private certDir: string | null = null;

  constructor(
    private readonly bareRepoDir: string,
    private readonly expected: { username: string; password: string },
  ) {}

  /** The URL path the repository is served at. */
  get repoPath(): string {
    return `/${path.basename(this.bareRepoDir)}`;
  }

  async start(hostname: string): Promise<number> {
    this.certDir = await mkdtemp(path.join(os.tmpdir(), "scarn-git-tls-"));
    const keyPath = path.join(this.certDir, "key.pem");
    const certPath = path.join(this.certDir, "cert.pem");
    await execFileAsync("openssl", [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=host.docker.internal",
      "-keyout",
      keyPath,
      "-out",
      certPath,
    ]);
    const expectedAuthorization = `Basic ${Buffer.from(
      `${this.expected.username}:${this.expected.password}`,
    ).toString("base64")}`;
    this.server = Bun.serve({
      hostname,
      port: 0,
      tls: {
        key: await Bun.file(keyPath).text(),
        cert: await Bun.file(certPath).text(),
      },
      fetch: async (request) => {
        const authorization = request.headers.get("authorization");
        const outcome =
          authorization === null
            ? "missing"
            : authorization === expectedAuthorization
              ? "accepted"
              : "rejected";
        this.authOutcomes.push(outcome);
        if (outcome !== "accepted") {
          return new Response("authentication required\n", {
            status: 401,
            headers: { "WWW-Authenticate": 'Basic realm="integration"' },
          });
        }
        return await this.httpBackend(request);
      },
    });
    const port = this.server.port;
    if (port === undefined) {
      throw new Error("https git backend did not bind a port");
    }
    return port;
  }

  async stop(): Promise<void> {
    await this.server?.stop(true);
    this.server = null;
    if (this.certDir !== null) {
      await rm(this.certDir, { recursive: true, force: true });
      this.certDir = null;
    }
  }

  private async httpBackend(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const body = new Uint8Array(await request.arrayBuffer());
    const child = Bun.spawn(["git", "http-backend"], {
      env: {
        PATH: process.env["PATH"] ?? "",
        GIT_PROJECT_ROOT: path.dirname(this.bareRepoDir),
        GIT_HTTP_EXPORT_ALL: "1",
        REMOTE_USER: this.expected.username,
        REQUEST_METHOD: request.method,
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.replace(/^\?/u, ""),
        CONTENT_TYPE: request.headers.get("content-type") ?? "",
        CONTENT_LENGTH: String(body.byteLength),
        HTTP_CONTENT_ENCODING: request.headers.get("content-encoding") ?? "",
      },
      stdin: body,
      stdout: "pipe",
      stderr: "pipe",
    });
    const output = Buffer.from(await new Response(child.stdout).arrayBuffer());
    await child.exited;
    const split = output.indexOf("\r\n\r\n");
    const headerText = output.subarray(0, split).toString("utf8");
    const headers = new Headers();
    let status = 200;
    for (const line of headerText.split("\r\n")) {
      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const name = line.slice(0, colon).trim();
      const value = line.slice(colon + 1).trim();
      if (name.toLowerCase() === "status") status = Number(value.slice(0, 3));
      else headers.append(name, value);
    }
    return new Response(output.subarray(split + 4), { status, headers });
  }
}
