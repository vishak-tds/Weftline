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
| Spinning, weaving, knitting, production area, floor app, 11 more kinds of question | Milestone 3, built |
| Processing, garments, quality, 7 more kinds of question | Milestone 4, built |
| Planning and T&A, job work, costing | Milestone 5 |
| Dispatch, export, accounts, GST and TDS | Milestone 6 |
| HR, payroll, maintenance, utilities | Milestone 7 |
| Reports, console, portals, tour | Milestone 8 |

## Daily report
One per unit, date and shift. Efficiency is weighted by machines running. Alerts: efficiency below the department floor, rejects above the ceiling, output under 94% of target, a shift missing for yesterday, machines in maintenance.

## Calculations (`src/domain/textile/calc.ts`)
English count to tex, metric count and denier; warp and weft weight, GSM and cover factor; loom and ring output; tightness factor; four-point score; ΔE76; ΔE CMC(2:1) and the 5-5-5 shade band. Milestone 4 adds, beside their modules: dye and chemical need for a weight of cloth, cloth weight from width and GSM, AQL sample and accept numbers, pieces an hour for a line, and people spread over operations by standard minutes. Each is tested against a worked example (the CMC figures were worked by hand from the published equations).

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
Eight PDF documents, Excel and CSV for every list, filled Excel sheets read back (order matrix, packing list, count), labels in two sizes. Tests open the PDFs with another library, re-import the Excel files and decode the barcodes. Milestone 3 adds the laydown sheet, warp set card and roll inspection report.

## Making (`src/domain/production`)
- **One engine for every step** (`postProduction`): material leaves stock at its weighted average, the goods made take that value less the share lost, plus the item's making cost. Weight in must equal weight out plus waste. The voucher moves value between stock accounts in the same step.
- Each step names the packages it used and made, so a roll traces back through beam, warp set, yarn bags, laydown and bales. Loose stock is used before labelled packages.
- An entry can be **taken back** only while everything it made is still where it was put.
- Places in a unit (yarn store, beam store, floor, grey godown, waste) are set per unit in Settings, Units and locations, "Used for".
- Shifts A, B, C from 06:00; the garment factory works one general shift, G, from 09:00 with lunch from one to two. The night shift belongs to the day it began. A clock-in up to an hour early counts for the shift about to start; one left open for 16 hours counts as a forgotten clock-out.

## Spinning (`src/domain/spinning`)
- **Laydown**: bales are chosen per fibre in proportion to what is left of each lot, then swapped until micronaire is nearest the target. Each bale's figures come from its own test, else its lot's, else the variety's.
- **Stages**: blowroom, carding, breaker drawing, combing, finisher drawing, speed frame, ring, autoconing, entered machine by machine per shift. The ring frame screen shows grams a spindle a shift, efficiency and end breaks for 1,000 spindle hours (above the house limit is looked at).
- A laydown outside the mixing's limits needs a reason. **Spin lot** follows one mixing to one yarn. Realisation is yarn packed against fibre laid; waste is weighed by kind. Lab tests are judged against house limits (shown as such, not a published standard).
- **Packing** puts cones into bags with labels; yarn goes to weaving and knitting by stock transfer.

## Weaving (`src/domain/weaving`)
- **Warping** takes warp yarn into a set; **sizing** turns the set into beams and records the size taken up. Two-ply warp is beamed without size.
- **Looms**: a beam is planned for a loom, then gaited. Picks are entered per loom and shift; metres follow from picks per inch. **Doffing** cuts rolls off; the last roll of a beam takes what is left, and a beam with under 60 kg left counts as finished.
- **Live shed** is simulated: no loom sensors exist in a demo, so running, stopping and speed are worked out from each loom's last shift. Open stoppages and machine status are real records. The screen says so.
- **Grey inspection** uses four-point scoring per 100 square yards. Grades A up to 8 points and B up to 14 are this company's own limits. A roll can be put on hold.

## Knitting (`src/domain/knitting`)
- A **programme** names the cloth, yarn shares, loop length, GSM, roll weight and machines. Each machine's full-speed output comes from its diameter, gauge, feeders and speed.
- Yarn is issued from the godown to the floor; rolls are taken off machine by machine; yarn used against cloth made gives the realisation. Knit rolls are inspected by weight, and their length is worked out from it.

## Production area and floor app
- **Production** (`/make`): overview of the five floors, entries, stoppages, breakdowns, quality notes, clock-ins and a textile calculator. "Fill from the floor" fills a daily report from what the floor entered for that shift.
- **Floor app** (`/floor`, phone first): clock in and out, take rolls or doffs, record a process step or a line's hour, stop and start a machine, report a breakdown or a quality fault with a photo, issue yarn, scan a label, approve requests. Location is checked against the unit's boundary with 50 m allowed; in the demo "At the gate, demo" stands in for a real position. Photos are stored small inside the record.
- Breakdowns go to maintenance, who take them up and close them with what was done and the minutes the machine stood.

## Processing (`src/domain/processing`)
- **Route** by cloth: knits go in rope on soft flow (R-KDY), woven dyes and prints open width (R-WDY, R-WPR). The last step of every route is finished inspection, done roll by roll after the batch.
- **Batch card**: planned on a dyeing machine and time (the machine plan shows it as a bar), started by taking grey rolls in from the grey store, then each step is recorded in route order with its machine and time.
- **Recipe**: lines in % on the weight of cloth (dyes, scaled from lab to bulk) or grams a litre of liquor (chemicals). It comes from the approved lab dip. The **dye kitchen** weighs the recipe out of the store onto the floor before the dyeing step; a top-up can only follow a shade check that asked for one.
- **Shade check**: L*a*b* read against the approved lab dip, else the shade card. CMC(2:1) up to 1.00 passes (house tolerance); above 3.00 the batch is stripped and dyed again; between, it is topped up. The check can only follow a colour step. **Stentering, sanforising and compacting wait for a passed shade**, because the colour cannot be put right once the cloth is set; the wash-off comes before the reading.
- **Finishing**: the batch comes off as finished rolls with measured width, GSM and shrinkage. Finished weight cannot exceed grey weight, and more than 20% lost points to a wrong entry. Dyes and chemicals add cost, not weight.
- **Finished inspection** grades each roll by four points and moves it to the finished store; each roll carries its shade band.
- **Effluent plant**: water drawn, treated and reused, and the outlet readings per day, against limits shown as not verified (see `STATUTORY.md`).

## Garments (`src/domain/garments`)
- **Lay**: style, order, colour, size ratio, plies and the rolls. The rolls must be from one shade band (opening stock with no band recorded counts as its own band). Each ply runs the marker plus 4 cm at each end.
- **Cut**: the rolls become numbered bundles, size by size; what is left of the cloth is cutting waste. A tenth of the making cost is added here, the rest as good pieces are packed.
- **Bundle tracking**: cut, waiting → on the line → sewn → checked → packed. Every move names the bundles, so a carton traces back through bundles, rolls, batch and grey to the loom.
- **Line balance**: a line's people are spread over the style's operations by standard minutes (from the issued tech pack), at least one each. **Hourly target** = people × 60 × target efficiency ÷ minutes a piece.
- **Hourly board**: the supervisor enters each hour once it is over, with faults. The target so far counts the hours the floor has entered, so a line that missed an hour the others entered shows behind, but hours not yet entered by anyone count against no one. An hour entered as nothing counts as not entered, on the board and in the targets.
- **Checking** records rework and rejects by fault. **Packing** puts good pieces of one style and colour into ratio or solid cartons for one order, using trims and packing from the tech pack; rejects go to the waste store.

## Quality (`src/domain/quality`)
- **Plans** say what is checked at each stage, how often and the limits; **checks** record readings against a plan.
- **Four-point map** shows where each fault lies on a roll. **Final inspection** draws a sample from a carton lot by AQL (ISO 2859-1, normal, general level II, as widely published; not checked against a licensed copy). A code letter given as an arrow in the table takes that letter's plan, sample size included.
- **Fabric laboratory**: fastness, shrinkage and strength results; one failed result fails the report.
- **Non-conformance**: open → being put right → to be checked → closed. Someone other than the owner checks the action.
- **Holds** move goods to the unit's hold store, where they cannot be issued. A hold takes any order's claim off the goods; release gives the claim back (if the order is still open), rejection sends the goods to the waste store and does not.
- **Certificates** (site or product) warn two months before they end. **Buyer complaints**: open → looking into it → answered → closed, with the claim and what was settled.
