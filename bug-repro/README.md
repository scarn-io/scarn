# bug-repro

bug-repro helps a coding agent reproduce a bug and hand back evidence. It works for web apps, command-line tools, APIs and libraries.

It has two parts:

- **A skill**: instructions that tell the agent how to try the bug, what counts as evidence and what to keep out of it.
- **A command**, `bug-repro`: films a scripted reproduction and turns the result into a web page you can share.

> **This is early.** Nothing is published yet: there is no npm package, no ready-made image to pull and no public Dev Container Feature. For now, you build it from a checkout.

## What you get

- `result.json`: whether the bug was reproduced, the steps, what happened, the likely cause, and a summary short enough to post on the issue.
- Evidence: a transcript for a simple command or API bug, or a video with screenshots when seeing the bug matters.
- A failing test, when the agent can write one.
- An HTML report with all of this. It is a folder you can open locally or host anywhere.

<!-- TODO: add a sample video and a link to a sample report here. -->

_Sample video and report: coming soon._

## Quick start

You need Docker. From the root of this repo, build the image:

```sh
docker build -f docker/Dockerfile -t bug-repro:dev .
```

Then open a shell in it, with your project mounted:

```sh
docker run --rm -it --init --ipc=host -v "/path/to/your/project:/workspace" -w /workspace bug-repro:dev bash
bug-repro doctor
```

The image has Node 24, Chromium, ffmpeg, ttyd and `bug-repro`. It runs as the `vscode` user. It doesn't include a coding agent or your project's own tools.

### Add it to an existing dev container

If your project already has a dev container based on Debian 12 or 13, or Ubuntu 22.04 or 24.04, you can add the tools to it as a local Feature.

1. Copy `features/src/bug-repro` from this repo to `.devcontainer/bug-repro` in your project.
2. From the root of this repo, pack the source into that folder:

   ```sh
   tar -czf /path/to/your/project/.devcontainer/bug-repro/source.tar.gz \
     --exclude node_modules --exclude .git -C .. "$(basename "$PWD")"
   ```

3. Add the Feature to your `devcontainer.json`, then rebuild the container:

   ```json
   "features": {
     "./bug-repro": { "source": "source.tar.gz" }
   }
   ```

The Feature uses your container's Node if it is version 22 or newer. Otherwise it installs its own copy and leaves yours as the default.

`source` is needed for now. Its default is a release that doesn't exist yet.

## Use it with a coding agent

The agent has to run somewhere `bug-repro` works, such as inside the container above.

In the image and the Feature, the skill is in `/usr/local/share/bug-repro/skill/reproduce-bug`. Link it into the folder your agent loads skills from. For Claude Code:

```sh
mkdir -p ~/.claude/skills
ln -s /usr/local/share/bug-repro/skill/reproduce-bug ~/.claude/skills/reproduce-bug
```

If you copy the skill instead, use `cp -RL`. Its reference files are links to other files in this repo.

Then ask the agent something like "Reproduce this bug: ..." and paste the issue.

### Write a guide for your repo

The guide tells the agent how to start your app, sign in and add test data, so it doesn't have to work that out. Copy [docs/repro-guide-template.md](docs/repro-guide-template.md) to `.bug-repro/guide.md` in your project and fill it in. The skill reads it first. Use test accounts only, never real credentials.

## Commands

| Command                                         | What it does                                       |
| ----------------------------------------------- | -------------------------------------------------- |
| `bug-repro doctor`                              | Checks that the browser, ffmpeg and ttyd are ready |
| `bug-repro record <script.mjs> --out <folder>`  | Runs a recording script and makes the video        |
| `bug-repro compose <folder>`                    | Makes the video again without rerunning the script |
| `bug-repro report <result.json> --out <folder>` | Checks the result and builds the HTML report       |

`record` exits with 0 if the bug is present, 1 if it isn't and 2 if the script broke.

- [How to write a recording script](docs/recording-scripts.md)
- [The format of `result.json`](src/result.mjs)
- [The skill](skill/reproduce-bug/SKILL.md)

## Privacy

Treat every report as public, and look through it before you share it. `bug-repro` doesn't upload the report anywhere. Your coding agent has its own rules about what it sends to its provider.

**Scanned:** the text in the report, including transcripts and logs.

- If something looks like a secret, such as an API key, token or private key, no report is built.
- If something looks like personal data, such as an email address or a home folder with a user name, you get a warning and the report is still built.

The scan looks for known patterns. It will miss some secrets and most personal data, such as people's names.

**Not scanned:** screenshots and video. Look through these yourself.

**Left out of the report:** the likely cause, the recording script and the failing test, because they may contain private code. They are still in your work folder. If your code is public, `bug-repro report --include-code` adds them, and scans them like the rest.

## Limits

- The agent can be wrong. Check the evidence, not just the status.
- Recording scripts run with your permissions. Read a script before you run one from someone else.
- The browser is Chromium only.
- The tools run on Linux, on amd64 and arm64. The image is large: about 3.6 GB on disk.
- The skill's reference files are symbolic links, which Git on Windows may not check out correctly.

## License

[Apache-2.0](LICENSE)
