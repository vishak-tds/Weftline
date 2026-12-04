# Licences

Rule: shipped packages MIT, Apache-2.0, BSD or ISC; fonts OFL. Development tools may differ if they are never shipped.

## Shipped
| Package | Version | Licence | Used for |
|---|---|---|---|
| @fontsource-variable/figtree | 5.3.0 | OFL-1.1 | Text face |
| @fontsource-variable/outfit | 5.3.0 | OFL-1.1 | Headings and figures |
| @tanstack/react-virtual | 3.14.31 | MIT | Long lists |
| @zxing/browser | 0.2.1 | MIT | Reading codes by camera |
| @zxing/library | 0.23.0 | Apache-2.0 | Reading codes from a picture |
| bwip-js | 4.11.4 | MIT | Barcodes and QR codes |
| cmdk | 1.1.1 | MIT | Ctrl+K palette |
| idb-keyval | 6.3.0 | Apache-2.0 | Browser storage |
| jspdf | 4.2.1 | MIT | PDF files |
| jspdf-autotable | 5.0.9 | MIT | Tables in PDF files |
| lucide-react | 1.87.0 | ISC | Icons |
| next | 16.5.0 | MIT | Framework |
| radix-ui | 1.8.1 | MIT | Dialogs, popovers, switches |
| react | 19.3.1 | MIT | Framework |
| react-dom | 19.3.1 | MIT | Framework |
| read-excel-file | 9.3.20 | MIT | Reading Excel files |
| write-excel-file | 4.1.1 | MIT | Writing Excel files |
| zod | 4.6.7 | MIT | Input checks |
| Figtree (`public/fonts/*.ttf`) | – | OFL-1.1 | Text in PDF files; licence text beside the fonts |

`dompurify` (brought in by jspdf) is offered under MPL-2.0 or Apache-2.0; it is used here under Apache-2.0.

Three packages carry a choice or a pair of licences: `@zxing/text-encoding` (Unlicense or Apache-2.0, used under Apache-2.0), `rgbcolor` (MIT or its own note, used under MIT) and `pako` (MIT and Zlib, both permissive; Zlib is not on the list above and is noted here for the owner). `graceful-fs` (BlueOak-1.0.0, permissive) is installed by read-excel-file for Node only and does not reach the browser.

Other packages these bring in are MIT, ISC, BSD-3-Clause, 0BSD or Apache-2.0, with two exceptions that Next.js itself installs: `caniuse-lite` (CC-BY-4.0, browser data used at build time) and the `sharp` binary (LGPL libvips, used only by the image optimiser, which is switched off).

## Development only
| Package | Version | Licence |
|---|---|---|
| @axe-core/playwright | 4.14.1 | MPL-2.0 |
| @expo-google-fonts/figtree | 0.4.1 | MIT (code), OFL-1.1 (fonts) |
| @playwright/test | 1.65.2 | Apache-2.0 |
| @tailwindcss/postcss | 4.3.5 | MIT |
| @types/node | 24.19.4 | MIT |
| @types/react | 19.3.3 | MIT |
| @types/react-dom | 19.3.0 | MIT |
| eslint | 9.39.5 | MIT |
| eslint-config-next | 16.5.0 | MIT |
| pdfjs-dist | 6.5.438 | Apache-2.0 |
| sharp | 0.35.6 | Apache-2.0 |
| tailwindcss | 4.3.5 | MIT |
| tsx | 4.23.15 | MIT |
| typescript | 5.9.3 | Apache-2.0 |
| vitest | 5.1.2 | MIT |

## Artwork
`public/art/*.webp`: generated for this project with Google Gemini image generation (no names, brands or reference images in the prompts), background removed by `scripts/art.mjs` and edges trimmed by `scripts/art-trim.mjs`. The logo mark is drawn in code.
