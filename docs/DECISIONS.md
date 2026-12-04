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
