# RemoteDesk brand guide

Status: phase 0. The source of truth for the colours is `apps/desktop/renderer/src/styles.scss`.

## 1. Character of the brand

RemoteDesk is a tool of a programming teacher who helps a student right on the student's computer. The student may be a
beginner and nervous about remote control, so the brand is:

- **calm and friendly**: a warm teal instead of "corporate blue";
- **transparent**: it is always visible that a session is on and who controls;
- **about learning and code**: the mark has the console prompt `>_`;
- **unlike** TeamViewer (a blue double arrow), AnyDesk (a red-orange rhombus) and RustDesk (blue). We do not use blue as the
  main colour, rhombuses or double arrows.

## 2. The mark

Files:

| File                                       | Purpose                                              |
| ------------------------------------------ | ---------------------------------------------------- |
| `apps/desktop/renderer/public/favicon.svg` | App icon / mark (16–64 px), toolbar, favicon         |
| `apps/desktop/renderer/public/logo.svg`    | The full logo: the mark + the wordmark "RemoteDesk"  |
| `apps/desktop/build/icon.svg`              | Source of the 1024×1024 icon for packaging (ico/icns/png) |

**Concept.** A teal tile with rounded corners → a white "screen" inside → on the screen the console prompt `>_` (code,
learning) → an amber mouse cursor "enters" the screen from the bottom right and goes beyond its frame. The cursor is the
hand of the teacher who helps; its amber is the same as in the indicator of an active session, so the mark itself hints:
"when you see amber, you are being controlled".

Geometry (a 64×64 grid): the tile `rx=14`; the screen 46×34, `rx=6`, stroke 4; `>_` stroke 4 with round caps; the cursor with
an outer stroke of 1.5 px in the colour of the tile (it separates the cursor from the white frame of the screen).
At 16 px the strokes become ≈1 px and stay readable.

`icon.svg` differs from `favicon.svg` only in a soft vertical gradient of the tile (`#14857C → #0B5F58`): at large sizes a
flat tile looks empty. When generating `.ico` for 16/24/32 px, prefer rasterizing `favicon.svg` (a flat colour is sharper).

**The wordmark** in `logo.svg` is set in a system font (`<text>`): "Remote" in the colour of the text, "Desk" in the brand
teal; the colours switch with `prefers-color-scheme`. If the logo is needed outside the app (README, website, social
networks), where the system Segoe UI may be missing, export a PNG on Windows or convert the text to outlines.

## 3. Palette

The theme is Angular Material M3 (`mat.theme`); the palettes were generated with
`ng generate @angular/material:theme-color` from two seed colours:

- **Primary seed `#0F766E`** (teal): calm, trust, a "green light"; not blue.
- **Tertiary seed `#E89B2A`** (amber): attention without alarm; tied to the session indicator.

Secondary, neutral and neutral-variant were derived by the generator from primary (slightly teal greys).

### Main roles (`--mat-sys-*`)

| Role                 | Light theme  | Dark theme  |
| -------------------- | ------------ | ----------- |
| primary              | `#006A63`    | `#80D5CB`   |
| on-primary           | `#FFFFFF`    | `#003733`   |
| primary-container    | `#9CF2E8`    | `#00504A`   |
| tertiary             | `#855400`    | `#FFB95E`   |
| on-tertiary          | `#FFFFFF`    | `#472A00`   |
| surface              | `#F7FAF8`    | `#101414`   |
| on-surface           | `#181C1C`    | `#E0E3E1`   |
| on-surface-variant   | `#3E4947`    | `#BDC9C6`   |
| error                | `#BA1A1A`    | `#FFB4AB`   |

### Brand tokens outside M3 (CSS custom properties on `html`)

| Token                      | Value                          | Purpose                                      |
| -------------------------- | ------------------------------ | -------------------------------------------- |
| `--rd-brand`               | `light-dark(#0F766E, #80D5CB)` | Only brand elements (mark, accent)           |
| `--rd-session-accent`      | `#F5A524` (in both themes)     | Frame/banner "session is active"             |
| `--rd-on-session-accent`   | `#2A1700`                      | Text/icons on the amber background           |
| `--rd-session-accent-edge` | `#2A1700`                      | Dark edge of the frame (contrast on light)   |
| `--rd-session-frame-width` | `6px`                          | Width of the amber frame                     |

Tile of the mark: `#0F766E`; cursor in the mark: `#F5A524`.

### Contrast (WCAG 2.x)

| Pair                                         | Contrast     | Result                            |
| -------------------------------------------- | ------------ | --------------------------------- |
| on-surface on surface (light)                | 16.4:1       | AA/AAA                            |
| on-surface on surface (dark)                 | 14.4:1       | AA/AAA                            |
| on-surface-variant on surface (light/dark)   | 8.9 / 10.9:1 | AA/AAA                            |
| primary as text on surface (light)           | 6.2:1        | AA                                |
| primary as text on surface (dark)            | 10.9:1       | AA/AAA                            |
| on-primary on primary (light/dark)           | 6.5 / 7.7:1  | AA                                |
| on-tertiary on tertiary (light/dark)         | 6.4 / 7.7:1  | AA                                |
| white on the tile of the mark `#0F766E`      | 5.5:1        | AA                                |
| `#2A1700` on `#F5A524` (text of the banner)  | 8.4:1        | AA/AAA                            |
| `#F5A524` on black / dark surface            | 10.3 / 9.1:1 | ≥3:1 for non-text ✔               |
| `#F5A524` on white                           | 2.0:1        | ✘ on its own → needs a dark edge  |
| the tile `#0F766E` on dark surface           | 3.4:1        | ≥3:1 for non-text ✔               |

Conclusion: amber is **never used as the colour of text** or as the only colour of a frame on a light background, only
together with the dark edge `--rd-session-accent-edge`.

## 4. Typography

Only system fonts (a strict CSP, works offline, no Google Fonts/CDN):

- Text (`plain-family`): `Segoe UI Variable`, `Segoe UI`, `system-ui`, `-apple-system`, `sans-serif`.
- Headings/brand (`brand-family`): `Segoe UI Variable Display` first, then the same stack.
- On macOS the stack resolves to SF Pro through `-apple-system`/`system-ui`.
- The scale is the standard M3 one (`--mat-sys-display-*`, `title-*`, `body-*`, `label-*`). Do not set font sizes in pixels in
  components, use `font: var(--mat-sys-…)`.
- The product name in the UI is semibold (600), `title-large`.
- Monospace (connection ID, file paths, code): `'Cascadia Mono', Consolas, 'SF Mono', Menlo, monospace`, set locally in the
  components that need it.
- Remember: ru/uk strings are about 30 % longer than en, so do not fix the width of buttons and labels.

## 5. Rules for using the mark

- The minimum size of the mark is 16 px; of the full logo 120 px in width.
- The clear space around the mark is at least 1/4 of its side (16 units of the 64 grid).
- The mark is always on its own teal tile: it works equally well on a light and on a dark background.
- The toolbar of the app uses the mark (`favicon.svg`) + the name as text from Transloco (`app.name`): the text can be
  translated and is accessible to screen readers, so `logo.svg` with its built-in wordmark is not used in the UI.
- Tray icon (future): a monochrome version of the screen with the cursor; in an active session the cursor is amber.

### Do

- Use the `--mat-sys-*` tokens in all components; the brand `--rd-*` ones only for the brand and the session indicator.
- Check every screen in the light and in the dark theme.
- Keep the proportions and the colours of the mark as in the SVG.

### Don't

- Do not recolour the tile blue, red or orange; do not rotate the mark by 45° (the rhombus is AnyDesk), do not add double
  arrows (TeamViewer).
- Do not use the amber `#F5A524` for ordinary buttons, badges, warnings and links: it is reserved for "the session". For
  errors use `error`, for ordinary accents `primary`/`tertiary`.
- Do not stretch the mark, add shadows/strokes around the tile or put it on busy photos.
- Do not load web fonts.

## 6. Indicator of an active session (student's side)

While the teacher sees the screen or controls it, the student **must** see this, but without a feeling of alarm (it is not
"an error", it is "a lesson is on").

- **A frame along the edge of every captured monitor**: a transparent click-through window on top of all windows; an amber
  band `--rd-session-frame-width` (6 px) `#F5A524` + a dark edge of 1–2 px `#2A1700` on the inside. The edge gives contrast on
  light content, the amber on dark. The colour does not depend on the theme. The frame is on **all** monitors that are shared.
- **A banner at the top centre of the main monitor**: background `#F5A524`, text and icons `#2A1700`, corners 0 0 12px 12px
  (like a "tab" of the frame). Contents: a cursor icon, "{{teacher's name}} is connected", the mode ("Viewing" / "Control"), a
  timer, a **"Disconnect"** button (dark `#2A1700` with white text) and, optionally, "Pause control". The banner can be
  dragged along the top edge, but cannot be hidden while the session is on.
- **Modes**: viewing only is a solid frame; control (mouse/keyboard) is the same frame, with a clear "Control" label and a
  cursor icon on the banner. No blinking; one soft pulse (≤ 2 s) is acceptable when the session starts and when control is
  taken. Respect `prefers-reduced-motion`.
- **No alarm**: no red, no exclamation marks, friendly texts ("Your teacher Anna is helping you. Press Disconnect to stop at
  any moment").
- **Tray**: an icon with an amber cursor during the whole session, an OS notification on connecting and disconnecting.
- **The stop hotkey** (`Ctrl+Alt+Shift+Q`) is shown right on the banner.
- All texts go through Transloco (`en`, `ru`, `uk`), with spare width for ru/uk.
