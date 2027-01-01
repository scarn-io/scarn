#!/bin/sh
# Installs bug-repro and its tools. Used by both the Dev Container Feature and
# docker/Dockerfile. With --in-place, the package is already in $APP.
set -eu

NODE_VERSION=24.24.0
TTYD_VERSION=1.7.7
APP=/usr/local/share/bug-repro
BROWSERS=/usr/local/ms-playwright

fail() {
  echo "bug-repro: $*" >&2
  exit 1
}

cd "$(dirname "$0")"

[ "$(id -u)" = 0 ] || fail "install.sh must run as root."

. /etc/os-release
case "$ID:${VERSION_ID:-}" in
  debian:12 | debian:13 | ubuntu:22.04 | ubuntu:24.04) ;;
  *) fail "${PRETTY_NAME:-$ID} is not supported. Use Debian 12 or 13, or Ubuntu 22.04 or 24.04." ;;
esac

case "$(dpkg --print-architecture)" in
  amd64)
    node_arch=x64
    node_sha256=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17
    ttyd_arch=x86_64
    ttyd_sha256=8a217c968aba172e0dbf3f34447218dc015bc4d5e59bf51db2f2cd12b7be4f55
    ;;
  arm64)
    node_arch=arm64
    node_sha256=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31
    ttyd_arch=aarch64
    ttyd_sha256=b38acadd89d1d396a0f5649aa52c539edbad07f4bc7348b27b4f4b7219dd4165
    ;;
  *) fail "$(dpkg --print-architecture) is not supported. Use amd64 or arm64." ;;
esac

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

download() {
  curl -fsSL --retry 3 -o "$2" "$1" || fail "Could not download $1"
}

verify() {
  echo "$2  $1" | sha256sum -c - >/dev/null || fail "Wrong checksum for $1"
}

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  ca-certificates curl ffmpeg fonts-dejavu-core xz-utils

if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null; then
  # An older Node belongs to the project, so ours goes beside it, off PATH.
  prefix=/usr/local
  if command -v node >/dev/null; then prefix=/usr/local/share/bug-repro-node; fi
  mkdir -p "$prefix"
  download "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$node_arch.tar.xz" "$tmp/node.tar.xz"
  verify "$tmp/node.tar.xz" "$node_sha256"
  tar -xJf "$tmp/node.tar.xz" -C "$prefix" --strip-components=1 --no-same-owner \
    --exclude='*/README.md' --exclude='*/CHANGELOG.md' --exclude='*/LICENSE'
  PATH="$prefix/bin:$PATH"
fi
node_path=$(readlink -f "$(command -v node)")

download "https://github.com/tsl0922/ttyd/releases/download/$TTYD_VERSION/ttyd.$ttyd_arch" "$tmp/ttyd"
verify "$tmp/ttyd" "$ttyd_sha256"
install -m 0755 "$tmp/ttyd" /usr/local/bin/ttyd

if [ "${1:-}" != --in-place ]; then
  : "${SOURCE:?Set SOURCE to a .tar.gz of the bug-repro repo}"
  case "$SOURCE" in
    https://*)
      curl -fsSL --retry 3 -o "$tmp/source.tar.gz" "$SOURCE" ||
        fail "Could not download $SOURCE. If there is no release yet, set the \"source\" option (see the README)."
      ;;
    *)
      [ -f "$SOURCE" ] || fail "No file $SOURCE in the Feature folder ($PWD)."
      cp "$SOURCE" "$tmp/source.tar.gz"
      ;;
  esac
  rm -rf "$APP"
  mkdir -p "$APP"
  tar -xzf "$tmp/source.tar.gz" -C "$APP" --strip-components=1 --no-same-owner
  [ -f "$APP/src/cli.mjs" ] || fail "$SOURCE does not hold the bug-repro repo in one top folder."
fi

export npm_config_cache="$tmp/npm"
(cd "$APP" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
chmod -R a+rX "$APP"

export PLAYWRIGHT_BROWSERS_PATH="$BROWSERS"
node "$APP/node_modules/playwright/cli.js" install --with-deps --no-progress chromium
# Lets a project's own Playwright add its browser version as a normal user.
chmod 1777 "$BROWSERS" "$BROWSERS/.links"

cat >/usr/local/bin/bug-repro <<EOF
#!/bin/sh
export PLAYWRIGHT_BROWSERS_PATH=$BROWSERS
exec "$node_path" $APP/src/cli.mjs "\$@"
EOF
chmod 0755 /usr/local/bin/bug-repro

rm -rf /var/lib/apt/lists/*
