# Design

The look follows the language of Md Foysal's Mediora dashboard (sky header, folder tabs, large light figures, tick meters, assistant column). Layouts, artwork, code and content are original.

## Frame
- `Page` (`src/ui/page.tsx`) draws every screen. **Hub**: tall header, artwork, tall folder tabs, assistant column. **Work**: compact header so data gets the space.
- The active folder tab is the same colour as the sheet and joins it with curved corners.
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

## Keyboard
Ctrl+K search, Enter next field, Ctrl+S save, Esc close, skip link, visible focus. Reduced motion turns every animation off.
