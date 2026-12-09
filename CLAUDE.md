@AGENTS.md

# Weftline: textile ERP demo

Multi-tenant textile ERP, fibre to shipment. Delivered as a demo with **no backend database**: data is generated, loaded into memory, and changes are saved in the browser. Owner: Tangerine Designs Studio. Read `docs/DECISIONS.md` first; the design rules are in `docs/DESIGN.md`, how the modules work in `docs/DOMAIN.md`.

## Commands
`npm run dev` (port 3200) · `npm test` · `npm run typecheck` · `npm run lint` · `npm run seed` · `npm run build` · `npm run e2e` (builds, serves on 3210, uses the installed Edge)

## Rules
- Work in milestones (8 in all). **Stop for the owner's review after each one**; commit only after they approve it. Local git only: no remote, no deploy, unless told.
- Product and demo-company names appear only in `src/config/brand.ts`.
- **Commands are the only way to change data** (`src/domain/**/commands.ts`, built with `command()`, run with `execute`/`useRun`). Screens use commands and queries, never `db.tx`. In a command object `run` comes before `summary` and `ref`, or types are lost.
- Numbers are whole: money in paise, quantities in thousandths, percentages in basis points (`src/engine/num.ts`). Never use floats for either ledger. Show quantities with `fmtQu(q, uom)` so counted units stay whole.
- Every record carries `tenantId`. Period locks, unit access and role permissions are checked inside the command.
- Every making step posts through `postProduction` (`src/domain/production/post.ts`): weight in equals weight out plus waste, and it names the packages used and made so Trace keeps working. Unit places come from `placeFor` (`src/domain/org/places.ts`), never a fixed location id.
- To change several address values at once use `useSetParams` (`src/ui/parts.tsx`); two `useParam` setters in a row overwrite each other.
- A module above `BUILT_MILESTONE` in `src/config/modules.ts` stays out of navigation. Every screen is registered in `src/config/screens.ts`; that list drives navigation, Ctrl+K, access and the screen tests. Record pages, drawers and forms go in `e2e/pages.ts`, with a person whose role may act on them.
- Statutory rates are never written from memory. Check the official source in the milestone that needs it, store source and date, log it in `docs/STATUTORY.md`, otherwise show "not verified".
- Seed comes from running real commands (`src/seed`). After changing anything the seed uses, run `npm run seed`; the version in `src/seed/version.ts` changes and open browsers offer a fresh start.
- Seed day events (`src/seed/finish.ts` and the floor events) check what has already happened before acting, so finishing a day twice changes nothing; a test checks it. Never post at a time later than the event's own moment.
- Run one Playwright run at a time: two at once run this machine out of memory and crash Edge. `npm run seed` deletes the seed file a running test server is serving.
- Shipped dependencies: MIT, Apache-2.0, BSD or ISC; fonts OFL. Log each in `docs/licences.md`. Copy no AGPL or GPL code. `D:\Claude\Orbis` may be read and copied from, never edited.
- Government, bank and filing steps are simulated and labelled as such.
- Status is never shown by colour alone; text meets 4.5:1; every chart has a table view or written values.
- Plain English in the interface: short sentences, no jargon a mill manager would not use.

## Before calling a milestone done
Tests, typecheck, lint, build, e2e all pass; looked at in the browser at 1440, 1280 and 390 px; seed extended; docs updated; report says what was tested and what is missing.
