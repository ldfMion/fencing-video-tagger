# Fencing Video Tagger

This project is a personal tool that is not currently not deployed for public access. I run it locally using videos in a folder in my laptop. Its purpose is for me to analyze my fencing videos to better understand my fencing or scount opponents. It also allows me to collect and calculate fencing statistics that I use in these analyses. 

The app's design is focused in looking pleasing with controls that make taking actions very quickly, including keyboard shortcuts. The app design is also inspired by Linear in its UX but with more expressive colors.

# Repository Guidelines

## Project Structure & Module Organization
This is a Next.js 16 App Router project for tagging and analyzing fencing bouts. Route entry points live in `app/`, including the main library page at `app/page.tsx`, bout detail pages in `app/bouts/[id]/page.tsx`, and fencer views in `app/fencers/[name]/page.tsx`. 

Reusable UI lives in `components/`, with base shadcn/Radix primitives under `components/ui/`. Shared state and behavior belong in `hooks/` and `contexts/`. Domain logic, schemas, scoring, and constants belong in `lib/`. Static assets live in `public/`, and one-off utilities such as CSV import scripts live in `scripts/`.

Having a clean architecture and code structure is of utmost importance in this project.

## Build, Test, and Development Commands
- `pnpm dev`: start the local dev server on `http://localhost:3000`.
- `pnpm build`: create the production build and catch build-time regressions.
- `pnpm start`: serve the production build locally.
- `pnpm lint`: run ESLint with the Next.js + TypeScript config.
- `pnpm import-csv`: run `scripts/import-csv.ts` for spreadsheet-based data import.

Use `pnpm` consistently; the lockfile and workspace config are already committed.

## Coding Style & Naming Conventions
- Prefer a functional typescript coding style. 
- Keep the code modularized.
- Create temporary variables with descriptive names, keep functions short, and give functions descriptive names even if they get long.
- Do not duplicate scoring or styling rules in components. Reuse `lib/score.ts`, `lib/constants.ts`, and the UI primitives in `components/ui/`. Prefer small client components and colocate route-specific logic with the route. 
- Do not hadn roll components, always import them from ShadCn. If there is any UI you want to create, first check ShadCn for any components that would fit the use case.
- Reduce duplicated code as much as possible. Similar UIs should be using shared components.

## Testing Guidelines
There is no dedicated test suite configured yet. For now, treat `pnpm lint` and `pnpm exec tsc --noEmit` as the required checks before opening a PR. Do not rely on `pnpm build` in sandboxed environments for routine validation in this repo, because it will fail on blocked Google Fonts fetches. 

## Build Environment Notes
`pnpm build` is expected to fail inside restricted sandboxes that cannot reach external Google Fonts URLs. In this repo, that shows up as `next/font` fetch failures for fonts such as `Geist`, `Geist Mono`, or `IBM Plex Sans`, and it should be treated as an environment/network limitation rather than an application build regression. Do not keep retrying `pnpm build` during normal validation unless the environment has external font access.

## Commit & Pull Request Guidelines
Recent commits use short, imperative summaries such as `added some charts` and `imported bouts from spreadsheet`. Keep commit messages brief, descriptive, and focused on one change.

PRs should explain the user-visible behavior change, note any data-model or localStorage impact, and include screenshots or short recordings for UI updates. Link the related issue when applicable and list the commands you ran to validate the change.

Before committing or when making a pull request, check if the changes require any modification to AGENTS.md and apply it.

## Local Video Library Notes
`VIDEO_LIBRARY_ROOT` must point to a locally readable directory. Avoid protected macOS locations such as `~/Library/Mobile Documents/...` unless the running Node/Next.js process has permission to read them. If the route handlers cannot read the directory or file, persisted attached videos will fail after reload even if temporary blob playback worked earlier.

## Team Relay Notes
Team matches live in `team_matches`; each of the nine legs is a normal bout linked by `teamRelay.matchId` and `teamRelay.leg`. Keep team A on the left (slots 1–3) and team B on the right (slots 4–6), including pairings printed in reverse on paper score sheets.

The score sheet accepts cumulative team scores and stores each leg's **local** result in `session.result`. Use `computeBoutScore(session)` for bout results and individual records; use `computeScore(tags)` for tagged-touch analysis. Recorded results can exceed the number of tagged touches when analysis is partial. Never copy inherited team points or synthetic touches into a fencer's tags. Untagged, unrecorded relay legs are excluded from individual bout history.

Create, save, import, and delete matches with their nine bouts atomically. JSON backups include `teamMatches`; CSV ZIPs include `team-matches.csv`. A team match owns one library attachment in `team_matches.video`. Relay bouts inherit it when read and must not persist or change separate attachments. Timestamps are relative to the full match video.

Relay lineup inputs share `NameCombobox` with regular fencer inputs and query the same fencer catalog. Team suggestions come from saved team matches. Apply substitutions through `substituteRelayFencer`, which changes one slot from a specified leg onward in a transaction; never reassign tagged or recorded legs or rewrite the starting roster.

Team query keys live in `lib/query-keys.ts`; team query/mutation hooks live in `hooks/use-team-matches.ts`, with cache synchronization in `lib/team-match-cache.ts`. Score-sheet form conversions live in `lib/relay-score-sheet.ts`. Repository transaction helpers live in `bout-persistence.ts` and `team-match-persistence.ts`; callers retain ownership of the outer transaction.

## Media Debugging
This app has two playback paths:
- temporary playback: in-tab `blob:` URL only
- persisted playback: `/api/videos/[sessionId]` route handler

If a video works before reload but fails after reload, debug the persisted route path first, not the player UI. Check:
- `GET /api/video-library`
- `HEAD` or `GET /api/videos/[sessionId]?...`
- `.next/dev/logs/next-development.log`

Treat browser "video format not supported" as possibly meaning a bad server response or unreadable file, not only an actual codec problem.

## UI Verification Notes
For tagging-page UI changes, verify on a laptop-height viewport with a real bout that has a video loaded. Short viewports are the main failure case for overflow, clipped controls, and form/player overlap.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
