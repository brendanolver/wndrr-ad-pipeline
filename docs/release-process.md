# Release process (agreed with WNDRR)

This is the standard workflow for every development task WNDRR has explicitly requested. `main` deploys to production on Railway, so the checks are not optional. Completing the release is part of the task: do not stop after implementation and do not ask for separate merge or deployment approval when every check passes.

**Standing approval (given 17 Dec 2026).** WNDRR has approved, once and for all, releasing completed changes to the live app without asking each time. After implementing a requested change: run the relevant tests and browser checks, follow this process, release to `main` (Railway deploys it), verify the deployment, confirm that the updated page works, then report what changed and whether it is live. Do not stop at a local build or a draft pull request. Pause only for a genuine blocker, failing checks, an ambiguous conflict or a destructive change that needs its own decision (the list under "Stop and request approval" below).

## Standard workflow

1. Fetch, then check the latest `origin/main` and the relevant remote branches. Create your own feature branch from `origin/main`, in its own worktree (see "Working alongside other people").
2. Implement the requested change (only what was requested).
3. Run the appropriate unit, browser and database tests (`npm test` plus every browser / database suite that touches what changed).
4. Fix any regression the change introduced. The only failures allowed are the known baseline ones (`match-lib` 8, `match-auto` 20, `v4-lib` 2) and suites retired for a removed feature (see the QA notes). Anything new, or any change in those numbers, is a failure.
5. Record the change with `npm run bump -- "Short title" "What changed" ...` (see `docs/versioning.md`).
6. Commit the completed work (the working tree must be clean; never push to `main` from a branch with uncommitted changes).
7. Immediately before releasing, fetch again and check `origin/main` and the relevant remote branches. If `main` moved, merge the latest `main` into the branch, re-run the affected checks, then merge into `main` as a fast-forward. If `main` moves again during the release, repeat this step. Never force-push, never rewrite history.
8. Push `main` to trigger the Railway deployment.
9. Verify the deployment: Railway reports success for that commit, then check the health endpoint and the reported version where the live app is reachable, and confirm that the updated page works.
10. Report the release: what changed, whether it is live, the commit, the version, the test results, the Railway status, and anything that could not be verified (for example the live site, which the build environment may not be able to open). Report deployment success and live UI verification separately.

The automatic workflow applies only to development tasks that were explicitly requested. It is not permission to make unrequested product changes or to start unrelated releases.

## Working alongside other people

Other people, Max among them, work on other parts of the same app at the same time, in their own sessions and working copies. Protect their work:

* Use your own feature branch and your own isolated worktree. Never switch, reset, clean or edit anyone else's working copy (including the main checkout someone else uses), and never move a branch that is checked out there.
* Keep each commit focused on the requested change. Never include unrelated changes or anyone's uncommitted work.
* Check the latest `main` and the relevant remote branches before starting and again immediately before releasing (steps 1 and 7).
* Bring the latest `main` into your branch and re-run the affected checks before merging.
* Preserve other people's changes: never force-push `main`, overwrite their work, or revert changes unrelated to the request.
* Resolve straightforward conflicts yourself when the intended result is clear. When a conflict means choosing between two people's intended behaviours, stop and ask one specific question rather than guessing.

## What the standing approval covers

It covers deploying requested app changes and the non-destructive migrations they need (additive, idempotent schema changes). It does **not** cover deleting production data, sending messages to creators, placing gift orders, booking shipments or publishing ads: each of those needs its own separate request from WNDRR.

## Stop and request approval (do not merge or deploy) when

* a destructive database change is required (anything that alters, deletes or rewrites existing data; additive, idempotent schema changes are fine);
* existing production records may be deleted or overwritten;
* recommendation or financial calculations would change materially beyond the approved scope;
* a critical regression remains unresolved, or a check could not be run;
* the release contains unexpected changes (files or behaviour beyond the request);
* `main` has diverged and cannot be safely fast-forwarded, or the change needs a force-push, a history rewrite, or a conflict that means choosing between two intended behaviours (ask one specific question; straightforward conflicts with a clear intended result are resolved as part of the release);
* the change would write to live ApparelMagic, Shopify or Meta records, or runs a bulk matching / catalogue / production-data job (sending creator messages, placing gift orders, booking shipments and publishing ads always need their own request);
* the production deployment fails and recovery would need a potentially destructive action;
* WNDRR said not to merge this one, or the request is unclear about what should ship. An explicit instruction not to merge or deploy always overrides the standard workflow.

## Branches and deployment

* Only `main` deploys to production (Railway). Pushing a `batchN` development branch to `origin` does not deploy; the Railway trigger is configured in Railway, not in this repository (`railway.json` sets the build and start command only), so confirm it before relying on that.
* Every release records its version with `npm run bump` (see `docs/versioning.md`).

## Always

* Work is never pushed to `main` from a branch with uncommitted changes.
* Security stays as it is: no secrets, tokens or credentials in the repository, commits or reports; tests that write data use a local or isolated database, never production; Meta syncs, matching backlog jobs and writes to live ApparelMagic / Shopify / Meta are never run as part of a release check.
* A one-line summary of what shipped goes back to WNDRR after every merge, including anything that was not verified (for example the live site, which the build environment cannot open).
