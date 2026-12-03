# Licences

Rule: shipped packages MIT, Apache-2.0, BSD or ISC; fonts OFL. Development tools may differ if they are never shipped.

## Shipped
| Package | Version | Licence | Used for |
|---|---|---|---|
| @fontsource-variable/figtree | 5.3.0 | OFL-1.1 | Text face |
| @fontsource-variable/outfit | 5.3.0 | OFL-1.1 | Headings and figures |
| @tanstack/react-virtual | 3.14.31 | MIT | Long lists |
| cmdk | 1.1.1 | MIT | Ctrl+K palette |
| idb-keyval | 6.3.0 | Apache-2.0 | Browser storage |
| lucide-react | 1.87.0 | ISC | Icons |
| next | 16.5.0 | MIT | Framework |
| radix-ui | 1.8.1 | MIT | Dialogs, popovers, switches |
| react | 19.3.1 | MIT | Framework |
| react-dom | 19.3.1 | MIT | Framework |
| zod | 4.6.7 | MIT | Input checks |

Packages these bring in are MIT, ISC, BSD-3-Clause, 0BSD or Apache-2.0, with two exceptions that Next.js itself installs: `caniuse-lite` (CC-BY-4.0, browser data used at build time) and the `sharp` binary (LGPL libvips, used only by the image optimiser, which is switched off).

## Development only
| Package | Version | Licence |
|---|---|---|
| @axe-core/playwright | 4.14.1 | MPL-2.0 |
| @playwright/test | 1.65.2 | Apache-2.0 |
| @tailwindcss/postcss | 4.3.5 | MIT |
| @types/node | 24.19.4 | MIT |
| @types/react | 19.3.3 | MIT |
| @types/react-dom | 19.3.0 | MIT |
| eslint | 9.39.5 | MIT |
| eslint-config-next | 16.5.0 | MIT |
| sharp | 0.35.6 | Apache-2.0 |
| tailwindcss | 4.3.5 | MIT |
| tsx | 4.23.15 | MIT |
| typescript | 5.9.3 | Apache-2.0 |
| vitest | 5.1.2 | MIT |

## Artwork
`public/art/*.webp`: generated for this project with Google Gemini image generation (no names, brands or reference images in the prompts), background removed by `scripts/art.mjs`. The logo mark is drawn in code.
