#!/bin/bash
# Bhron fork: monthly update from upstream Handy, run on this Mac by
# ~/Library/LaunchAgents/org.bhron.handy-update.plist.
#
#   1. Merge upstream main (cjpais/Handy) into the fork branch, in a scratch
#      worktree so the ~/Handy checkout is never touched.
#   2. Lint, type-check and run the Rust tests.
#   3. Build Handy.app signed with the Developer ID (so macOS keeps the
#      Accessibility grant across updates), updater locked off.
#   4. Push the fork branch (fast-forward only), install into /Applications
#      and relaunch Handy.
#
# A conflict or failed check stops it: nothing is pushed or installed, and a
# notification says where the log is. Resolve by hand in ~/Handy, then run
# this again (or wait for next month).
#
# Run now:   scripts/fork-update.sh        (add --force to rebuild with no upstream changes)
# Logs:      ~/Library/Logs/handy-fork-update.log
set -euo pipefail

REPO="${HANDY_REPO:-$HOME/Handy}"
BRANCH="${HANDY_FORK_BRANCH:-feat/local-text-formatting}"
FORK_REMOTE=community # Bhron-LLC/Handy
UPSTREAM_REMOTE=origin # cjpais/Handy
IDENTITY="${HANDY_SIGNING_IDENTITY:-Developer ID Application: Bhron, LLC (9Y9WU7573A)}"
CACHE="$HOME/Library/Caches/handy-fork-update"
WORKTREE="$CACHE/worktree"
BACKUP="$HOME/Library/Application Support/Handy Native Formatting/previous"
LOG="$HOME/Library/Logs/handy-fork-update.log"
FORCE=0
[[ "${1:-}" == "--force" ]] && FORCE=1

export PATH="$HOME/.bun/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export CARGO_TARGET_DIR="$CACHE/target" # kept between runs, so builds are incremental
export CMAKE_POLICY_VERSION_MINIMUM=3.5

mkdir -p "$CACHE" "$(dirname "$LOG")"
exec >>"$LOG" 2>&1
echo
echo "=== $(date '+%Y-%m-%d %H:%M:%S') Handy fork update ==="

notify() {
  /usr/bin/osascript -e "display notification \"$2\" with title \"$1\"" || true
}
fail() {
  echo "FAILED: $1"
  notify "Handy update stopped" "$1 Nothing was installed. Log: ~/Library/Logs/handy-fork-update.log"
  exit 1
}

if ! mkdir "$CACHE/lock" 2>/dev/null; then
  echo "Another update is running; exiting."
  exit 0
fi
cleanup() {
  git -C "$REPO" worktree remove --force "$WORKTREE" 2>/dev/null || rm -rf "$WORKTREE"
  git -C "$REPO" worktree prune || true
  rmdir "$CACHE/lock" 2>/dev/null || true
}
trap cleanup EXIT

git -C "$REPO" fetch --quiet "$UPSTREAM_REMOTE" main || fail "Couldn't fetch upstream Handy."
git -C "$REPO" fetch --quiet "$FORK_REMOTE" "$BRANCH" || fail "Couldn't fetch the fork branch."
upstream="$UPSTREAM_REMOTE/main"
fork="$FORK_REMOTE/$BRANCH"

if git -C "$REPO" merge-base --is-ancestor "$upstream" "$fork" && [[ $FORCE == 0 ]]; then
  echo "Already includes upstream $(git -C "$REPO" rev-parse --short "$upstream"); nothing to do."
  exit 0
fi
echo "Upstream: $(git -C "$REPO" log -1 --format='%h %s' "$upstream")"
echo "New upstream commits: $(git -C "$REPO" rev-list --count "$fork..$upstream")"

rm -rf "$WORKTREE"
git -C "$REPO" worktree prune
git -C "$REPO" worktree add --quiet --detach "$WORKTREE" "$fork"
cd "$WORKTREE"

if ! git merge --no-edit --quiet "$upstream" -m "Merge upstream Handy $(git describe --tags --abbrev=0 "$upstream" 2>/dev/null || echo main) into the fork"; then
  conflicts=$(git diff --name-only --diff-filter=U | tr '\n' ' ')
  git merge --abort || true
  fail "Upstream changes conflict with the fork in: $conflicts"
fi

echo "--- checks"
bun install --frozen-lockfile || fail "bun install failed."
bun run lint || fail "Lint failed after the merge."
bun run build || fail "The frontend didn't build after the merge."
(cd src-tauri && cargo test --lib --quiet) || fail "Rust tests failed after the merge."

echo "--- build"
APPLE_SIGNING_IDENTITY="$IDENTITY" HANDY_BUILD_DISABLE_UPDATER=1 \
  bun tauri build --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}' ||
  fail "The release build failed."
app="$CARGO_TARGET_DIR/release/bundle/macos/Handy.app"
codesign --verify --deep --strict "$app" || fail "The new build's signature didn't verify."
version=$(defaults read "$app/Contents/Info.plist" CFBundleShortVersionString)

echo "--- push"
# Plain push: refused (and nothing installed) if the branch moved meanwhile.
git push --quiet "$FORK_REMOTE" "HEAD:refs/heads/$BRANCH" || fail "Couldn't push the merged fork branch."

echo "--- install $version"
running=0
if pgrep -x handy >/dev/null; then
  running=1
  /usr/bin/osascript -e 'quit app "Handy"' || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -x handy >/dev/null || break; sleep 1; done
  pkill -x handy || true
fi
if [[ -d /Applications/Handy.app ]]; then
  rm -rf "$BACKUP"
  mkdir -p "$(dirname "$BACKUP")"
  mv /Applications/Handy.app "$BACKUP"
fi
ditto "$app" /Applications/Handy.app
[[ $running == 1 ]] && open /Applications/Handy.app

echo "Installed Handy $version ($(git rev-parse --short HEAD)). Previous app: $BACKUP"
notify "Handy updated to $version" "Merged the latest upstream Handy with your fork."
