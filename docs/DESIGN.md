# Design

The look follows the language of Md Foysal's Mediora dashboard (sky header, folder tabs, large light figures, tick meters, assistant column). Layouts, artwork, code and content are original.

## Frame
- `Page` (`src/ui/page.tsx`) draws every screen. **Hub**: tall header, artwork, tall folder tabs, assistant column. **Work**: compact header so data gets the space.
- The active folder tab is the same colour as the sheet and joins it with curved corners.
- **Area page** (`AreaPage`): the folder tabs are the screens of one area (Orders, Supply, Stock). Each area has a hub with its own artwork: folded cloth and spools, crates and cones, shelves of rolls.
- A record with many parts (order, receipt, count) has its own page. A short one (inquiry, transfer, gate pass) opens in a drawer over its list, so the place in the list is kept. Both have an address that can be shared.
- Top bar: logo, centred labelled navigation, search, notices, assistant, account. Below 1280 px the navigation moves to the bottom of the screen.
- Cards: white, 24 px corners, icon and title, round arrow button, large light figure with a status mark.

## Colour
- `data-dept` sets `--deep`, `--mid`, `--light`, `--dink`, `--sheet` (`src/app/globals.css`). Text on the sky is white on deep (5.5:1 or better) or dark ink on frosted white.
- Status never changes with the department: good `#1f8f5f`, warn `#c98a1b`, bad `#c8423b`, always with an icon and words.
- Chart series, in fixed order: `#3a6fd0 #c07f22 #14907f #8a4fc0 #c4743a`. Checked for colour-blind separation with the dataviz validator.

## Type
Outfit 300 for figures and titles, Figtree for text. `tnum` in columns. Nothing below 12 px except marks inside charts (11.5 px).

## Charts (`src/ui/charts.tsx`)
Tick bar, tick histogram with goal marks, tick rows, line with crosshair, ranked bars, gauge, machine wall. Hover, touch and arrow keys all read values; histograms and lines also have a table view. One axis only.

## Signature screens
Order 360 (cover by material, samples, buying), weave and peg plan editor, offers side by side, bale to carton trace, labels with a true picture of the code. The trace fits the width and gives a list to read as well.

Milestone 3: laydown planner (bales chosen and their spread against the mixing's limits), live loom shed (a wall of looms, each with its state in a letter and words as well as colour, and lists of the longest stops and beams running out), four-point roll strip (each fault where it lies on the roll, taller for more points, with the points listed), production overview. Each floor has its own header tint: raw cotton for spinning, indigo for weaving, peacock for knitting.

Milestone 4: shade panel (each check a mark on a ΔE scale with the pass and strip lines, its shape saying the result as well as its colour; a red-green by yellow-blue plot of which way each batch is off; bands made), machine plan (a bar for each batch on each machine, hour by hour), batch card (route steps as a progress line with time and machine), bundle board (a column for each stage, bundles chosen and moved together), hourly board (line by hour, each cell the pieces made and the share of its target in figures, so colour is never the only sign), line balance (people per operation against the pace), four-point map (each fault where it lies across and along the roll). Processing is tinted madder and garments aubergine; quality keeps the group tint because it works across every floor. Marks in these charts take focus one by one and read out their values; the chart around them is a labelled group, not one picture.

Milestone 5: capacity plan (weekly load against capacity as tick bars, over 85% and over 100% marked in words as well as colour, with a table view; a Gantt of each order's stages with the first plan as a dashed outline and a line for today), order profit (planned and current margin as two marks on one line for each order, change written beside it), cost variance (over plan to the right of a centre line, under to the left, each with its amount in words), job work ageing (bars by age with a table view). Planning, job work and costing keep the group and office tints: they work across the floors.

## Floor app
Phone first, one task per screen, tiles at least 60 px tall, few words. The unit, shift and time sit in the header. A wide window shows the same screens centred. Error messages say what to do ("Your place is not known. Say why.").

## Lists
One line per row and one status per row: when something is wrong the wrong thing is the status ("Out, 7 days late"). Below 768 px a row becomes a card.

## Keyboard
Ctrl+K search, Enter next field, Ctrl+S save, Esc close, skip link, visible focus. Reduced motion turns every animation off.
