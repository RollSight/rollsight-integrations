#!/usr/bin/env bash
# One-command Foundry module release: bump version, build zip, push to public repo, create GitHub release.
# Foundry needs a PUBLIC repo (rollsight-integrations). Your main repo (rollsight) stays private.
# Run from repo root: ./foundry_module/release.sh
# Requires: git, zip, remote "rollsight-integrations", and optionally `gh` for creating the release.

set -e

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODULE_JSON="${REPO_ROOT}/foundry_module/rollsight-integration/module.json"
BUILD_SCRIPT="${REPO_ROOT}/foundry_module/build-release-zip.sh"
ZIP_PATH="${REPO_ROOT}/foundry_module/rollsight-integration.zip"
RELEASE_NOTES_FILE="${REPO_ROOT}/foundry_module/RELEASE_NOTES.md"

if [ ! -f "$MODULE_JSON" ]; then
  echo "Error: module.json not found at $MODULE_JSON"
  exit 1
fi

# Read current version (e.g. "1.0.2")
CURRENT=$(grep '"version"' "$MODULE_JSON" | sed -E 's/.*"([0-9]+\.[0-9]+\.[0-9]+)".*/\1/')
if [ -z "$CURRENT" ]; then
  echo "Error: could not read version from module.json"
  exit 1
fi

# A coordinated release must reuse the exact reviewed module, including its
# download URL. --prepared-sha256 DIGEST skips the bump and rebuild only.
if [ "${1:-}" = "--prepared-sha256" ]; then
  python3 "$REPO_ROOT/foundry_module/verify-release-zip.py" "${2:-}"
  NEW_VERSION="$CURRENT"
  shift 2
else
  NEW_VERSION="${CURRENT%.*}.$(( ${CURRENT##*.} + 1 ))"
  echo "Foundry module release: ${CURRENT} -> ${NEW_VERSION}"
  python3 - "$MODULE_JSON" "$NEW_VERSION" <<'PYTHON'
import json, pathlib, sys
path, version = pathlib.Path(sys.argv[1]), sys.argv[2]
manifest = json.loads(path.read_text(encoding='utf-8'))
manifest['version'] = version
manifest['download'] = f'https://github.com/RollSight/rollsight-integrations/releases/download/v{version}/rollsight-integration.zip'
path.write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
PYTHON
  "$BUILD_SCRIPT"
fi

# Build release notes (append to RELEASE_NOTES.md)
RELEASE_DATE="$(date +%Y-%m-%d)"
LAST_RELEASE_COMMIT=$(git log -1 --grep "Release Foundry module v" --format="%H" 2>/dev/null || true)
if [ -n "$LAST_RELEASE_COMMIT" ]; then
  CHANGE_RANGE="${LAST_RELEASE_COMMIT}..HEAD"
else
  CHANGE_RANGE="HEAD"
fi

# Collect changes limited to Foundry module files
CHANGES=$(git log --oneline $CHANGE_RANGE -- \
  foundry_module/rollsight-integration \
  foundry_module/*.md \
  foundry_module/*.sh 2>/dev/null || true)

if [ -z "$CHANGES" ]; then
  CHANGES="(no Foundry module changes detected)"
fi

{
  echo "## v${NEW_VERSION} - ${RELEASE_DATE}"
  echo ""
  echo "$CHANGES" | sed -E 's/^/- /'
  echo ""
} >> "$RELEASE_NOTES_FILE"

# Create a notes file for the GitHub release
RELEASE_NOTES_TMP="$(mktemp)"
{
  echo "## Changes"
  echo ""
  echo "$CHANGES" | sed -E 's/^/- /'
  echo ""
  echo "## Install"
  echo ""
  echo "Manifest: https://raw.githubusercontent.com/RollSight/rollsight-integrations/main/rollsight-integration/module.json"
  echo ""
} > "$RELEASE_NOTES_TMP"

# Commit and push
cd "$REPO_ROOT"
git add foundry_module/rollsight-integration "$RELEASE_NOTES_FILE"
git status --short
if [ "$1" != "-y" ] && [ "$1" != "--yes" ]; then
  echo "Commit and push Foundry module v${NEW_VERSION}? (y/n)"
  read -r CONFIRM
  if [ "$CONFIRM" != "y" ] && [ "$CONFIRM" != "Y" ]; then
    echo "Aborted before commit. Review staged manifest and release notes."
    exit 0
  fi
fi
git commit -m "Release Foundry module v${NEW_VERSION}"

# Push only foundry_module subtree to public repo (VTT integrations only).
# If this fails (e.g. first time), run the one-time setup in PUBLIC_REPO_SETUP.md.
echo "Pushing to rollsight-integrations (public, foundry_module only)..."
git subtree push rollsight-integrations main --prefix=foundry_module

# Optionally push to private repo to keep in sync
if git remote get-url origin &>/dev/null; then
  echo "Pushing to origin (private)..."
  git push origin main 2>/dev/null || echo "  (origin push skipped or failed - OK if private)"
fi

# Create GitHub release on the PUBLIC repo (Foundry downloads from here)
if command -v gh &>/dev/null; then
  echo "Creating GitHub release v${NEW_VERSION} on rollsight-integrations..."
  gh release create "v${NEW_VERSION}" "$ZIP_PATH" \
    --repo RollSight/rollsight-integrations \
    --title "Foundry module v${NEW_VERSION}" \
    --notes-file "$RELEASE_NOTES_TMP"
  echo "GitHub assets published. Foundry directory version posting remains required."
else
  echo "GitHub CLI (gh) not installed. Create release manually on the PUBLIC repo:"
  echo "  1. Go to https://github.com/RollSight/rollsight-integrations/releases/new"
  echo "  2. Tag: v${NEW_VERSION}  Title: Foundry module v${NEW_VERSION}"
  echo "  3. Upload: ${ZIP_PATH}"
  echo "  4. Publish"
  echo "  Manifest URL: https://raw.githubusercontent.com/RollSight/rollsight-integrations/main/rollsight-integration/module.json"
fi

echo "Required before marking Foundry distribution complete:"
echo "  Sign in to https://foundryvtt.com/me/packages and post v${NEW_VERSION} on the existing rollsight-integration package."
echo "  Verify the tagged manifest, release notes, compatibility, public listing and in-Foundry update."
echo "  Posting announces the release to Foundry Discord; use the owner's release authorization."
echo "  Record evidence and pending checks; keep private release tokens out of logs/screenshots."
echo "  Checklist: foundry_module/RELEASE.md and docs/PIPELINE.md"

# Cleanup
rm -f "$RELEASE_NOTES_TMP"
