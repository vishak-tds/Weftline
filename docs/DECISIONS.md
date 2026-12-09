# Decisions

## From the owner (planning, December 2026)
| Topic | Decision |
|---|---|
| Product | SaaS for many companies, delivered as a demo: every module and feature, no backend database |
| Scope | Spinning, weaving and knitting, processing, garments and made-ups; own manufacturing, job work, export. India first |
| Finance | Full books and Tally export, chosen per company |
| People | Full HR and payroll |
| Portals | Buyer, job worker, supplier |
| Demo | Live and saved in the browser, with reset; one fictional vertical group; desktop and phone floor screens |
| Assistant | Fixed rules on live demo data |
| Outputs | Real PDFs, Excel/CSV, barcode and QR labels, Tally XML, GSTR JSON; government links simulated |
| Design | Mediora style by Md Foysal, as original work; header colour by department; generated 3D textile artwork |
| Names | Weftline; Nilvaya Textiles (fictional). One web search each found no clash; that is not a trademark check |
| Way of working | Local git, one commit per milestone after approval, stop for review after each milestone. Run locally, deploy later |

## Made while building
| When | Decision | Why |
|---|---|---|
| M1 | Own list, form and SVG chart components instead of TanStack Table, react-hook-form and Recharts | One look, less code to ship, no second way of doing the same thing. TanStack Virtual is kept for long lists |
| M1 | Figtree for text, Outfit for headings and figures, both served locally | Figtree has ₹ and tabular figures. Outfit has no ₹, so that one sign falls back to Figtree. Works offline |
| M1 | Only changed rows are stored in IndexedDB | The seed (2.9 MB, 0.3 MB compressed) stays a cacheable file; reset is instant |
| M1 | A new seed version offers a fresh start instead of migrating | It is a demo; silent migration could show wrong figures |
| M1 | Departments are ranked by distance from their own floor, never by raw efficiency | 65% is good on a sewing line and poor on a ring frame |
| M1 | Group chart for "share of target" starts at 80%, and says so on the card | From zero, daily differences cannot be seen |
| M1 | axe-core (MPL-2.0) used in tests only | Not shipped with the product |
| M1 | Next.js image optimiser switched off | Artwork is already sized; keeps the LGPL libvips binary out of the running app |
| M1 | Navigation sits at the bottom below 1280 px | Five labelled areas no longer fit beside the search and assistant buttons |
| M1 | A notice asking for a decision disappears once the decision is made | Otherwise old requests look unread; the Approvals screen keeps the history |
| M2 | A goods receipt posts stock and the voucher in one step, against "goods received, bill awaited" | The supplier's bill comes with finance in milestone 6; until then every receipt still balances |
| M2 | Rejected goods never enter our stock or books; a return of them has no voucher | They stay the supplier's property until they go back |
| M2 | Goods received against a purchase order for a sales order are held for that order at once | Nobody else can issue them by mistake |
| M2 | The administrator can look at orders, supply and stock but not act in them | Entries belong to the people who answer for them; the MD approves and does not post |
| M2 | An indent always needs a yes from purchase, or from the MD if purchase raised it | Nobody approves their own request |
| M2 | Supplier offers are compared after freight and the worth of the credit given, at 10% a year | Stated on the screen as an assumption for this demo |
| M2 | Material need is one level down (cloth and trims for a garment, grey for finished cloth, yarn for grey) with planning allowances for loss | Full multi-level planning comes with milestone 5 |
| M2 | Cloth pictures show the weave with equal thread widths, and say so | It shows the pattern, not the hand of the cloth |
| M2 | A weave has up to 24 shafts and repeats within 200 ends and picks | Enough for dobby; jacquard is out of scope |
| M2 | Label codes are our own running numbers in Code 128 and QR, not GS1 | GS1 needs a company prefix the demo does not have |
| M2 | PDF text uses Figtree embedded in the file | The built-in PDF fonts have no ₹ |
| M2 | Pieces, cones, dozens, sets and boxes show whole numbers; kg and metres show two decimals | "24,480.00 pcs" reads wrongly |
| M2 | Stock ages are counted from the opening day, because production does not use stock yet | Real ages follow once milestones 3 and 4 consume it |
| M3 | Every making step goes through one engine that weighs in against out and posts the stock voucher | One rule for valuation and loss in all departments; processing and garments reuse it in milestone 4 |
| M3 | Warping and sizing give the same yarn back, so no making cost is added there | Making cost is added only where one item becomes another (fibre to yarn, yarn to cloth) |
| M3 | Four-point grades (A to 8, B to 14 points per 100 sq yd) and the spinning lab and end-break limits are the company's own, and the screens say so | The four-point method is published (Cotton Incorporated, after ASTM D5430); grade limits are set by each mill and buyer |
| M3 | The live loom shed is worked out from each loom's last shift | A demo has no loom sensors; stoppages and machine status shown there are real records |
| M3 | The demo clock stands still within a day, so the floor enters minutes for a stoppage that is over | A live clock would make every stop zero minutes long |
| M3 | Location on the floor app is checked against the unit's boundary with 50 m allowed; "At the gate, demo" stands in for a real position | Camera and location need HTTPS on a phone; the demo must work on a laptop |
| M3 | Floor photos are stored small (up to 90 KB) inside the record | No file store in a demo; the record and its photo stay together |
| M3 | A night-shift clock-in belongs to the day the shift began; up to an hour early counts for the next shift | Matches how mills count shifts; an early arrival is not put on the shift that is ending |
| M3 | The seed file is stored by column | Half the size of plain rows (4.2 MB now), so first load stays quick as the seed grows |
| M3 | A switched-off module's screens say so when opened by address, not only drop out of the menu | Switching off must hide a module everywhere; Production stays while any of its screens is on |
| M3 | The page marks itself while changes are still being written to the browser's storage | Tests wait for it before a reload. Changes are batched for 40 ms, so closing the tab within that time can lose the last change |
| M3 | In the seed, the weaving floor warps yarn from the group's own spinning first | So rolls woven in the demo trace back to bales; bought and opening yarn fills in when it runs short |
| M4 | Shade passes at CMC(2:1) 1.00, is topped up above that and stripped above 3.00; these are house figures and the screens say so | Buyers set their own tolerance, often tighter; CMC(2:1) is the textile standard measure (ISO 105-J03 works from it) |
| M4 | Stentering, sanforising and compacting are refused until the shade passes; the wash-off may come first | Once the cloth is set its colour cannot be put right; the shade is read after the wash-off, as mills do |
| M4 | Rolls carry a 5-5-5 shade band from the last shade check, and a lay takes rolls of one band; opening stock with no band counts as its own band | Mixed bands give garments with panels of different shade |
| M4 | Making cost in garments is added a tenth at cutting and the rest as good pieces are packed | Cut work in progress carries some cost; rejects do not carry the full making cost |
| M4 | The garment factory works one general shift, G, 09:00 to 18:00 with lunch from one to two | That is how sewing floors run; the shift rules from milestone 3 handle it |
| M4 | The supervisor enters an hour on the hourly board once it is over; the target so far counts hours the floor has entered | A part hour cannot be judged; hours nobody has entered yet should not make every line look behind |
| M4 | A quality hold takes order claims off the goods and gives them back on release, not on rejection | Held goods cannot be issued to anyone; an order whose goods are rejected needs other goods |
| M4 | The AQL table is ISO 2859-1 as widely published, not checked against a licensed copy; arrows take the pointed-to letter's whole plan | The standard is sold under licence; the screen says to check the buyer's own manual |
| M4 | Effluent limits are from a parliamentary answer and a news report, shown as not verified | The gazette notification itself could not be read; a state board's consent may be tighter |
| M4 | Charts with marks that take focus are a labelled group, each mark a labelled image | A chart marked as one picture cannot hold parts a keyboard user can reach |
| M4 | The seed finishes each day by events that check what has already happened, so a day can be finished twice with no change | "Advance a day" and the seed share the code; running it again must not post twice |
| M5 | The bill of materials is worked out from the masters and tech packs each time, not stored | One place for each figure; a change to the weave or the tech pack shows at once in planning and costing |
| M5 | Capacity is the targets on the daily reports, not machine counts | The targets are what each floor already plans to; they move when the floor changes |
| M5 | Load counts only what the material plan says is left to make | Otherwise goods in stock would fill the capacity chart and the two screens would disagree |
| M5 | Material an order can take from stock when it is planned is ticked as covered | A date for yarn already in the store would only ever show late |
| M5 | A delay can be passed down the plan with one switch, and the first plan stays beside the new one | Planners need to see how far an order has slipped from what was promised |
| M5 | Job work charges go to "goods received, bill awaited" when the goods come back, and the job worker's bill clears it | The cloth carries its full cost the day it arrives; the bill can come later, as with a purchase |
| M5 | Loss beyond the job worker's allowance is valued at our cost and taken off their bill | That is the usual term in job work contracts; the allowance is set on each job order |
| M5 | What a job order still has out is counted from its own challans, not from lot balances at the job worker | Two orders can draw on the same lot |
| M5 | Order profit sets floor cost against the plan's floor cost, and adds overheads, finance and commission at the plan's rate | The floor does not book office costs; comparing like with like keeps the margin honest until the books arrive in milestone 6 |
| M5 | The seeded order prices give garment margins of 40 to 50% on floor cost | Known: prices were set in milestone 2 before costing existed. Can be rebalanced if the owner wants more usual figures |
| M5 | Counted goods come out of stock whole in the material plan | A part-used cone of thread does not cover a new one |
