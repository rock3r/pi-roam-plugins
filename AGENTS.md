# Agent instructions

## Changes go through pull requests

- Never commit directly to `main`. Make a feature branch, push it, open a pull request, and merge it there.
- Before every push (and before merging), run the project quality gate on the PR head:
  - `npm run check` (tsc, Biome, and `pi-roam plugin check`)
  - `npm test`
  - Use Node 26.15.1 or newer: `pi-roam plugin check` refuses older Node versions.
- Babysit every PR with the **babysit-pr** skill until its watcher reports `stop_ready_to_merge` (CI green, automated review clean, zero unresolved blocking review threads, and `MERGEABLE`). While a review bot (Codex, PR-AF) is running, do not push or merge; batch fixes into one push after the quality gate passes.
- When ready, squash-merge the PR with `--delete-branch`, then clean up the local branch/worktree (and pull `main`). Never merge with failing checks or unresolved review comments; if the watcher stops on a non-ready condition (exhausted retries, non-retryable failure, merge conflict, blocked review, timeout), stop and report to the person.
