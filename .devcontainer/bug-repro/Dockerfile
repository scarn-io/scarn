# Built with the repo root as context, so it can copy bug-repro/.
FROM mcr.microsoft.com/devcontainers/base:bookworm

# Keep in step with `packageManager` in package.json.
ARG BUN_VERSION=1.5.0

RUN curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \
    && apt-get install -y nodejs \
    && rm -rf /var/lib/apt/lists/*

# The worker clones the repo as the host user; the container reads it as root.
RUN git config --system --add safe.directory "*"

RUN curl -fsSL https://bun.sh/install | env BUN_INSTALL=/usr/local bash -s "bun-v${BUN_VERSION}"

# Its own Postgres, with the database that app.env names.
RUN install -d /usr/share/postgresql-common/pgdg \
    && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
    && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends postgresql-17 postgresql-17-pgvector \
    && rm -rf /var/lib/apt/lists/*

RUN pg_conftool 17 main set port 6429 \
    && pg_ctlcluster 17 main start \
    && runuser -u postgres -- psql -c "ALTER USER postgres PASSWORD 'postgres'" \
    && runuser -u postgres -- createdb scarn \
    && pg_ctlcluster 17 main stop

ENV PLAYWRIGHT_BROWSERS_PATH=/usr/local/ms-playwright

COPY bug-repro/package.json bug-repro/package-lock.json /usr/local/share/bug-repro/
COPY bug-repro/features/src/bug-repro/install.sh /tmp/bug-repro-install/
RUN sh /tmp/bug-repro-install/install.sh --in-place && rm -r /tmp/bug-repro-install
COPY bug-repro/docs /usr/local/share/bug-repro/docs
COPY bug-repro/skill /usr/local/share/bug-repro/skill
COPY bug-repro/src /usr/local/share/bug-repro/src

# Playwright MCP looks for Chrome or its own browser build. A fixed path lets
# the pipeline point it at this one on any architecture.
RUN npm install -g @playwright/mcp@0.0.76 \
    && ln -s "$(ls -d /usr/local/ms-playwright/chromium-*/chrome-linux*/chrome)" /usr/local/bin/bug-repro-chromium
