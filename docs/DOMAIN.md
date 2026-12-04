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
| Overview, daily reports, masters, approvals, settings, assistant (11 kinds of question) | Milestone 1, built |
| Sales, product development, procurement, inventory, files and labels, 20 more kinds of question | Milestone 2, built |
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

## Orders (`src/domain/sales`, `src/domain/pd`)
- Inquiry → quote → order. A quote with a margin under 8% waits for the finance head. An order is a colour and size matrix; confirming it checks the credit limit (dues in the books plus every open order) and the order value.
- After confirming, an order changes only by **amendment**, which keeps the old and new value; a large one waits for the MD. Cancelling releases held stock and drops open samples.
- Samples run in rounds: options with measured L*a*b* and recipe, courier, the buyer's answer. ΔE is worked out against the shade.
- A weave is threading plus peg plan. The drawdown, longest floats and shaft use are worked out from them and tested. A tech pack is fixed once issued; a change starts a new version.

## Supply (`src/domain/procurement`)
Indent → (request for quotes → award) → purchase order → gate entry → goods receipt → return. Cotton: contract in candies (355.62 kg) with quality limits and monthly deliveries → call-off, which becomes a purchase order at the contract's rate. Test results outside the limits work out the claim.
- Supplier score: on time, accepted and complete, over the orders shown on the screen.
- Reorder: free stock plus what is coming, against the level on the item.

## Stock (`src/domain/inventory`)
- **Lot** is a receipt or batch; **package** is a bale, bag, beam, roll, bundle or carton with its own code. Package links record what went into what; *Trace* walks them both ways.
- Transfers between units sit in transit until received, with shortage written off by reason. Issues take packages or loose quantity at the weighted average. Held stock can be issued only to its order.
- A count freezes the book figure when it starts; a difference needs a reason and a large one waits for the finance head.
- A returnable gate pass stays open until everything is back. It does not move stock.

## Files (`src/outputs`)
Eight PDF documents, Excel and CSV for every list, filled Excel sheets read back (order matrix, packing list, count), labels in two sizes. Tests open the PDFs with another library, re-import the Excel files and decode the barcodes.
