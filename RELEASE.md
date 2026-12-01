# Foundry Module Release (Simple Pipeline)

Foundry needs a **public** repo; your main repo (rollsight) stays private. The public repo is **rollsight-integrations**. Manifest uses raw GitHub (no CDN cache). Publishing the assets and posting the version to Foundry's package directory are separate required release steps.

## Install manifest URL (for Foundry)

Use this when installing or updating the module in Foundry:

```
https://raw.githubusercontent.com/RollSight/rollsight-integrations/main/rollsight-integration/module.json
```

Foundry fetches the manifest and zip from the **public** repo `RollSight/rollsight-integrations`.

## How to release a new Foundry version

From the repo root:

```bash
./foundry_module/release.sh
```

That script:

1. Bumps the patch version in `module.json` (e.g. 1.0.2 → 1.0.3)
2. Builds `foundry_module/rollsight-integration.zip`
3. Subtree-pushes only **foundry_module/** to **rollsight-integrations** (public repo has VTT code only — see PUBLIC_REPO_SETUP.md for one-time cleanup)
4. Optionally pushes to **origin** (your private rollsight repo) to keep it in sync
5. Creates a GitHub release with the zip on **rollsight-integrations** (if `gh` is installed), or prints manual steps

**Non-interactive:** `./foundry_module/release.sh -y` skips the "Commit and push? (y/n)" prompt.

**Without GitHub CLI:** After the script pushes, create a release on the **public** repo: https://github.com/RollSight/rollsight-integrations/releases/new — tag `vX.Y.Z`, upload `foundry_module/rollsight-integration.zip`.

## Required Foundry directory version posting

After the tested assets are public, complete the [central Foundry package
checklist](../docs/PIPELINE.md#foundry-package-updates-are-part-of-every-module-release)
for **every new module version**. The release script does not post this record.

1. With owner release authorization, sign in to https://foundryvtt.com/me/packages
   and manage the existing `rollsight-integration` package. Do not submit a duplicate
   package for an update. A genuinely new module needs its own submission/approval.
2. Post the exact released version. Carefully fill out and verify the immutable
   tagged manifest URL, release-notes URL and minimum/verified Foundry versions.
   Use the published tag's manifest, for example
   `https://raw.githubusercontent.com/RollSight/rollsight-integrations/vX.Y.Z/rollsight-integration/module.json`,
   after verifying it resolves to the intended version and tested ZIP.
3. Verify the public package listing, then installation/update and relevant roll
   delivery inside Foundry. Record the version/record ID, source SHA, ZIP hash,
   URLs, posting time and acceptance evidence. Keep pending/deferred checks visible.
   Protect any private release token; never include it in logs or screenshots.

Foundry Support confirmed on October 26, 2026 that posting a version makes it
available for installation inside Foundry and posts a release announcement to
Foundry's Discord. GitHub publication alone is not completion of directory
distribution. If the module is unchanged in a desktop release, record its existing
version rather than publishing an artificial update.

## First-time setup

- **Remote `rollsight-integrations`:** Add the public repo if needed: `git remote add rollsight-integrations https://github.com/RollSight/rollsight-integrations.git`
- **Public repo VTT-only (one-time):** If the public repo currently has the full dicecam tree, run the one-time steps in **foundry_module/PUBLIC_REPO_SETUP.md** so only the Foundry module (and release tooling) is on the public repo. After that, `release.sh` uses subtree push so only VTT code is pushed.
- **GitHub CLI (`gh`):** Install and `gh auth login` so the script can create releases on the public repo. Optional; you can create releases in the browser instead.

## Summary

| Before | After |
|--------|--------|
| Push to origin, then push to rollsight-integrations by hand | Script publishes assets; required Foundry directory posting follows |
| Manifest from jsDelivr, cache issues | Manifest from raw GitHub (rollsight-integrations main) |
| Bump version, build zip, commit, push, create release, upload zip by hand | `./foundry_module/release.sh` (or `-y`), then complete the Packages checklist |

**Why two repos?** Foundry (and users) need a **public** repo to fetch the manifest and zip. Your main repo (rollsight) stays **private**. The release script pushes to the public repo and creates the release there.
