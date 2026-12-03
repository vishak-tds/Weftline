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
| M1 | Only changed rows are stored in IndexedDB | The 1.4 MB seed stays a cacheable file; reset is instant |
| M1 | A new seed version offers a fresh start instead of migrating | It is a demo; silent migration could show wrong figures |
| M1 | Departments are ranked by distance from their own floor, never by raw efficiency | 65% is good on a sewing line and poor on a ring frame |
| M1 | Group chart for "share of target" starts at 80%, and says so on the card | From zero, daily differences cannot be seen |
| M1 | axe-core (MPL-2.0) used in tests only | Not shipped with the product |
| M1 | Next.js image optimiser switched off | Artwork is already sized; keeps the LGPL libvips binary out of the running app |
| M1 | Navigation sits at the bottom below 1280 px | Five labelled areas no longer fit beside the search and assistant buttons |
| M1 | A notice asking for a decision disappears once the decision is made | Otherwise old requests look unread; the Approvals screen keeps the history |
