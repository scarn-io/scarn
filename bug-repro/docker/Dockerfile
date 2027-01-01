# Build from the repo root: docker build -f docker/Dockerfile -t bug-repro:dev .
FROM mcr.microsoft.com/devcontainers/base:bookworm

ENV PLAYWRIGHT_BROWSERS_PATH=/usr/local/ms-playwright

COPY package.json package-lock.json /usr/local/share/bug-repro/
RUN --mount=type=bind,source=features/src/bug-repro,target=/mnt/feature \
  /mnt/feature/install.sh --in-place

COPY LICENSE README.md /usr/local/share/bug-repro/
COPY docs /usr/local/share/bug-repro/docs
COPY skill /usr/local/share/bug-repro/skill
COPY src /usr/local/share/bug-repro/src

USER vscode
