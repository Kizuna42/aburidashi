# Aburidashi — agent notes

Read `docs/DESIGN.md` first; it is the contract. Types: `packages/core/src/types.ts`.

## Commands

- install: `pnpm install` (network; in the Claude sandbox npm fails TLS — run outside the sandbox)
- unit tests: `pnpm --filter @aburidashi/core test` (Vitest, Node)
- typecheck: `pnpm typecheck` (TypeScript 7 `tsc`)
- lint/format: `pnpm lint` / `pnpm format` (Biome)
- samples: `pnpm fixtures` (regenerates `apps/web/public/samples`; deterministic, commit the output)
- dev: `pnpm dev`; build: `pnpm build`; e2e: `pnpm e2e` (Chromium must run outside the sandbox)
- all: `pnpm verify`

## Rules

- `packages/core` stays DOM-free (no `document`, `window`, `DOMParser`); it must run in Node and Workers.
- No network calls anywhere except same-origin static assets. No analytics. No new runtime dependencies
  without updating DESIGN.md.
- Keep signatures in the stub files; if a contract must change, update DESIGN.md in the same change.
- Japanese text handling: never flag full-width spaces, full-width ASCII, IVS after Han ideographs, ruby-sized
  (≥ 4 pt) text.
- Tests accompany every detector: at least one positive and one negative (no-false-positive) case.
