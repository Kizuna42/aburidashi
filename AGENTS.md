# Aburidashi — agent notes

Read `docs/DESIGN.md` first; it is the contract. Types: `packages/core/src/types.ts`.

- Current state, owner decisions and backlog: `docs/STATUS.md` (read when resuming; update it when you finish a piece of work).
- Why the product exists, who it is for, monetization path: `docs/PRODUCT.md` (read before changing scope).

## Commands

- install: `pnpm install` (network; in the Claude sandbox npm fails TLS — run outside the sandbox)
- unit tests: `pnpm --filter @aburidashi/core test` (Vitest, Node)
- library and CLI: `packages/aburidashi`; its tests build the bundle first (`pnpm --filter aburidashi test`)
- installed package: `packages/aburidashi/test/smoke.mjs` (CI runs it on the packed tarball on every platform)
- typecheck: `pnpm typecheck` (TypeScript 7 `tsc`)
- lint/format: `pnpm lint` / `pnpm format` (Biome)
- samples: `pnpm fixtures` (regenerates `apps/web/public/samples`; deterministic, commit the output)
- benchmark: `pnpm bench` runs the built CLI on `benchmark/cases` and rewrites `RESULTS.md`; read `benchmark/README.md`
  first. Never change a case or the scoring rule to make a detector pass
- dev: `pnpm dev`; build: `pnpm build`; e2e: `pnpm e2e` (Chromium must run outside the sandbox)
- benchmark: `pnpm bench` (rewrites `benchmark/RESULTS.md`; run it on a commit of `main` after a detector change)
- all: `pnpm verify`
- e2e against production: `pnpm --filter @aburidashi/web e2e:live`
- release to npm: `docs/DESIGN.md` §9.3. Pushing a `v*` tag starts it, so do that only when asked.
- deploy: `pnpm deploy` (publishes to the live site; run only when asked, then run e2e:live)

## Rules

- `packages/core` stays DOM-free (no `document`, `window`, `DOMParser`); it must run in Node and Workers.
- No network calls anywhere except same-origin static assets. No analytics. No new runtime dependencies
  without updating DESIGN.md.
- Keep signatures in the stub files; if a contract must change, update DESIGN.md in the same change.
- Japanese text handling: never flag full-width spaces, full-width ASCII, IVS after Han ideographs, ruby-sized
  (≥ 4 pt) text.
- After a change to a workflow, run `actionlint` and `zizmor .github/`. Pin every action by its full commit SHA.
- The package is not on npm yet. Documents must say so until it is; `docs/STATUS.md` lists what to change then.
- `README.md` and `README.ja.md` have the same content. Paste command output from a real run.
- Tests accompany every detector: at least one positive and one negative (no-false-positive) case.

## Pitfalls

- Direct pushes to `main` are blocked by a hook. Work on a branch, open a PR, and merge after CI passes.
- `e2e/parity.spec.ts` compares Chromium with the built command, so run `pnpm build` before `pnpm e2e`.
- CI scans every pull request with the built command. Files that hide text on purpose must be in a directory that the
  `--exclude` options in `ci.yml` name, or `verify` fails.
- Dependabot does not update the container image digest in `ci.yml`.
- E2E runs on Linux in CI; font metrics differ from macOS, so check layout assertions against CI, not only locally.
