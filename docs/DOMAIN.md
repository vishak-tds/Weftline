# How it works

## Engine (`src/engine`)
In-memory tables with indexes. A transaction commits fully or changes nothing. Changed rows go to IndexedDB and to other open windows.

## Commands (`src/domain/core.ts`)
`execute` checks the role, validates input, runs the change, writes the audit line. Commands check unit access and period locks themselves.

## Ledgers (`src/domain/ledgers`)
- **Stock**: append-only moves by item, lot, package, location and owner. Balances are a projection kept in the same transaction; issues are valued at weighted average; party-owned goods carry no value.
- **Accounts**: balanced vouchers; balances by entity, account and month are a projection. Posting keys (`inv.yarn`, `debtors`) find accounts, so renaming one breaks nothing.
- Tests recompute both ledgers from scratch and compare, including after 400 random movements.

## Modules
| Module | State |
|---|---|
| Overview, daily reports, masters, approvals, settings, assistant (11 kinds of question) | Milestone 1 |
| Sales, product development, procurement, inventory | Milestone 2 |
| Spinning, weaving, knitting, floor app | Milestone 3 |
| Processing, garments, quality | Milestone 4 |
| Planning and T&A, job work, costing | Milestone 5 |
| Dispatch, export, accounts, GST and TDS | Milestone 6 |
| HR, payroll, maintenance, utilities | Milestone 7 |
| Reports, console, portals, tour | Milestone 8 |

## Daily report
One per unit, date and shift. Efficiency is weighted by machines running. Alerts: efficiency below the department floor, rejects above the ceiling, output under 94% of target, a shift missing for yesterday, machines in maintenance.

## Calculations (`src/domain/textile/calc.ts`)
English count to tex, metric count and denier; warp and weft weight, GSM and cover factor; loom and ring output; tightness factor; four-point score; ΔE76. Each is tested against a worked example.
