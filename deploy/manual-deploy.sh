#!/usr/bin/env bash
# =============================================================================
# manual-deploy.sh — build a commit of the docs and publish dist/ to the web
# root, bypassing (or re-running) the post-receive hook.
#
# Two modes:
#
#   On the VPS itself (syncs to a local directory):
#     deploy/manual-deploy.sh local  [--ref main] [--source PATH_OR_URL]
#
#   From your workstation over SSH (builds locally, rsyncs dist/ to the VPS):
#     deploy/manual-deploy.sh remote USER@HOST [--ref main] [--source PATH_OR_URL]
#
# Options
#   --ref REF        Branch, tag or commit to build. Default: main.
#                    Run `git fetch` first and use e.g. `--ref origin/main` if
#                    your local `main` may be stale. Any audited commit SHA
#                    works too (this is how you roll back without a push).
#   --source SRC     Git repository to build from. Default: the repository this
#                    script lives in. On the production server, point it
#                    at the bare repo, e.g. ~/repos/cookies.git
#   --web-root DIR   Target directory. Default: /var/www/cookies (or $WEB_ROOT).
#   --dry-run        Build, then show what rsync WOULD change; publish nothing.
#
# Environment overrides: WEB_ROOT, BUILD_DIR, SITE_URL, RSYNC_CHMOD, SSH_OPTS,
#   FNM_PATH (default: ~/.local/share/fnm).
#
# Node.js comes from fnm (not apt/brew). The build uses the version pinned in
# the repo's .node-version, installing it with fnm if it is missing. Set up fnm
# once on the machine that builds (your workstation for `remote`, the VPS for
# `local`):
#   curl -fsSL https://fnm.vercel.app/install | bash
#   fnm install 26 && fnm default 26
#
# Remote mode needs: SSH access as a user that can write to the web root on
# the server, and rsync installed on BOTH machines. With the README's setup only
# `git` owns the web root and it accepts Git commands only, so run `local` mode
# on the server as `git` instead (sudo -u git -H bash -c '...').
# =============================================================================
set -Eeuo pipefail

usage() { sed -n '3,38p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }
log()   { printf '[manual-deploy] %s\n' "$*"; }
die()   { log "ERROR: $*"; exit 1; }

trap 'log "FAILED (exit $?) — see output above."' ERR

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"

MODE="${1:-}"; shift || true
REMOTE_HOST=""
case "$MODE" in
  local) ;;
  remote) REMOTE_HOST="${1:-}"; shift || true
          [[ -n "$REMOTE_HOST" && "$REMOTE_HOST" != --* ]] || die "remote mode needs USER@HOST" ;;
  -h|--help) usage 0 ;;
  *) usage 1 ;;
esac

REF="main"
SOURCE=""
WEB_ROOT="${WEB_ROOT:-/var/www/cookies}"
DRY_RUN=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --ref)      REF="${2:?}"; shift 2 ;;
    --source)   SOURCE="${2:?}"; shift 2 ;;
    --web-root) WEB_ROOT="${2:?}"; shift 2 ;;
    --dry-run)  DRY_RUN=1; shift ;;
    -h|--help)  usage 0 ;;
    *) die "unknown option: $1" ;;
  esac
done

export SITE_URL="${SITE_URL:-https://cookies.hyperlk.com}"
RSYNC_CHMOD="${RSYNC_CHMOD:-D755,F644}"
SSH_OPTS="${SSH_OPTS:-}"

for cmd in git rsync; do command -v "$cmd" >/dev/null || die "'$cmd' not found in PATH"; done

# Load fnm explicitly; don't rely on whatever `node` happens to be on PATH.
FNM_PATH="${FNM_PATH:-$HOME/.local/share/fnm}"
export FNM_DIR="${FNM_DIR:-$FNM_PATH}"
[[ -d "$FNM_PATH" ]] && export PATH="$FNM_PATH:$PATH"
command -v fnm >/dev/null \
  || die "fnm not found in $FNM_PATH or PATH. Install: curl -fsSL https://fnm.vercel.app/install | bash && fnm install 26 && fnm default 26"
set +u # fnm's generated shell code is not written for `set -u`
eval "$(fnm env --use-on-cd --shell bash)"
set -u

# Default source: the repository containing this script.
if [[ -z "$SOURCE" ]]; then
  SOURCE="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel 2>/dev/null)" \
    || die "not inside a git checkout; pass --source"
fi

# Resolve REF to an exact commit in the SOURCE repo (works for bare repos,
# remote-tracking refs like origin/main, tags and SHAs).
if [[ -d "$SOURCE" ]]; then
  REV="$(git -C "$SOURCE" rev-parse --verify --quiet "$REF^{commit}")" \
    || die "ref '$REF' not found in $SOURCE"
else
  REV="" # remote URL: resolved after cloning
fi

# Build in a private temporary directory (never the live web root).
BUILD_DIR="${BUILD_DIR:-${TMPDIR:-/tmp}}"
mkdir -p "$BUILD_DIR"
WORK="$(mktemp -d "$BUILD_DIR/docs-manual.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

log "Cloning $SOURCE"
git clone --quiet --no-checkout "$SOURCE" "$WORK/src"
if [[ -z "$REV" ]]; then
  REV="$(git -C "$WORK/src" rev-parse --verify --quiet "origin/$REF^{commit}" \
      || git -C "$WORK/src" rev-parse --verify --quiet "$REF^{commit}")" \
    || die "ref '$REF' not found in $SOURCE"
fi
git -C "$WORK/src" -c advice.detachedHead=false checkout --quiet --force "$REV"
log "Building $(git -C "$WORK/src" log -1 --format='%h %s (%an, %ad)' --date=short)"

cd "$WORK/src"
[[ -f .node-version ]] || die ".node-version missing in ${REV:0:12} — refusing to guess the Node version"
log "Activating Node $(<.node-version) from .node-version with fnm"
fnm use --install-if-missing
log "Using node $(node -v), npm $(npm -v) ($(command -v node))"
if [[ -f bun.lock || -f bun.lockb ]]; then
  bun install --frozen-lockfile && bun run build
elif [[ -f pnpm-lock.yaml ]]; then
  pnpm install --frozen-lockfile && pnpm run build
elif [[ -f package-lock.json ]]; then
  npm ci --no-audit --no-fund && npm run build
else
  die "no lockfile committed"
fi

[[ -f dist/index.html ]] || die "dist/index.html missing after build — nothing published"

RSYNC_ARGS=(-a --delete --delay-updates --chmod="$RSYNC_CHMOD")
(( DRY_RUN )) && RSYNC_ARGS+=(--dry-run --itemize-changes)

if [[ "$MODE" == local ]]; then
  mkdir -p "$WEB_ROOT"
  log "Syncing dist/ -> $WEB_ROOT"
  rsync "${RSYNC_ARGS[@]}" dist/ "$WEB_ROOT/"
else
  log "Syncing dist/ -> $REMOTE_HOST:$WEB_ROOT"
  # shellcheck disable=SC2086 # SSH_OPTS is intentionally word-split
  rsync "${RSYNC_ARGS[@]}" -e "ssh $SSH_OPTS" dist/ "$REMOTE_HOST:$WEB_ROOT/"
fi

if (( DRY_RUN )); then
  log "Dry run complete — nothing published."
else
  log "Published ${REV:0:12} ($REF) to ${REMOTE_HOST:+$REMOTE_HOST:}$WEB_ROOT"
fi
