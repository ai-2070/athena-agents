# DESIGN.md: the temple

The app is one building. Every part of the page is a part of a Greek temple, and it does that part's job: the sidebar
holds the page up, the top bar lies across it, a dialog is a small temple of its own, and the Brain is the Pantheon's
rotunda. Ornament sits on the structure (edges, tops, ends, empty rooms); the middle of things, where you read and
press, stays plain. If a detail would sit behind text or compete with a control, it goes.

## Two materials

- **Light is painted marble at noon.** Greek temples were painted: blue triglyphs, a red band under them, gilding. The
  stone is a cool Pentelic white, never cream. Shadows lean to the right, because the light comes from the upper left.
- **Dark is black-gloss pottery.** True black (`#000`) for the page, the sidebar and the map, with incised gold lines,
  bone-white text and a little clay. Surfaces are at most a few steps off black. No texture, no glow.

| Token                                      | Light                             | Dark                              | For                                                 |
| ------------------------------------------ | --------------------------------- | --------------------------------- | --------------------------------------------------- |
| `bg` / `side` / `floor`                    | `#f4f7f9` / `#eef2f5` (both)      | `#000`                            | the page (on marble in light), the map              |
| `panel` / `panel-2` / `raise`              | `#fff` / `#e9eef2` / `#fff`       | `#0a0a08` / `#171510` / `#211e18` | blocks laid on it                                   |
| `ink` / `dim` / `faint`                    | `#16202b` / `#465463` / `#5b6977` | `#f3eee4` / `#b7af9f` / `#958d7d` | text                                                |
| `glyph`                                    | `#1f5fae` Egyptian blue           | `#b08d4a`                         | triglyphs, painted backs of gables                  |
| `taenia`                                   | `#b8432a` red ochre               | `#b4552f` clay                    | the band under a frieze, small bosses               |
| `gilt`                                     | `#a97a1c`                         | `#d6b36a`                         | palmettes, volute eyes, fillets on hover, Greek key |
| `laurel`                                   | `#447048`                         | `#93a763`                         | wreaths                                             |
| `--stone`, `--stone-shade`, `--stone-edge` | white, blue grey, slate           | near black, brown, gold line      | what the drawings are made of (`pantheon.css`)      |

**Paint is not the accent.** `glyph`, `taenia`, `gilt` and `laurel` are ornament and never change. The accent (picked in
Settings > Appearance) is only for what you can press or have picked. Green is on, amber is waiting, red is failed.

## Type

Cinzel (`font-brand`) is carved into headings only: the page title (18px), section titles (16 to 17px), dialog titles,
empty pages, the lanes, the wordmark, the clock. 600, letter-spacing `0.01em`. An item's own name on its page is 20px:
carved for an agent or a routine, Geist for a task's title, which is a sentence you edit. Geist does everything else: labels,
buttons, names, rows, text. Never Cinzel in a control, a label, data or running text, and never below 14px.

## Shape

Cut stone: `rounded-ctl` 3px, `rounded-box` 4px. Round is for what is round: dots, counts, switches, avatars of people.
Pills are small plaques (2px). A ghost button is a dressed block, bevelled at its foot; a primary one is a painted block
with a fine line cut inside its edge. Both go down 1px when pressed. A field is cut into the stone (inset shadow).

## Ornament, and where it may go

| Piece                                          | What it is                                                                       | Where                                                      |
| ---------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `.entablature`, `.frieze`                      | triglyphs, the painted band, pegs (18px)                                         | the top bar; at most once more on a page                   |
| `#nav` shaft, `.nav-capital`, `.nav-base`      | a round fluted column with an Ionic capital and an Attic base                    | the sidebar                                                |
| `.nav-on`                                      | a painted band around the shaft                                                  | the page you are on                                        |
| `<Capital order>`, `.lane-shaft`, `.lane-base` | Doric, Ionic, Corinthian, gilded, broken                                         | lanes: the order says how far a task is                    |
| `<Pediment>`, `.modal::after`                  | gable with palmettes, two steps                                                  | dialogs                                                    |
| `<Temple>` (in `EmptyState`)                   | a temple front, the page's icon in its doorway                                   | a page with nothing in it                                  |
| `<Dome>`                                       | the Pantheon's dome from below: 5 rows of 28 coffers                             | the Brain chat's start, About                              |
| `<Laurel>`                                     | a wreath                                                                         | nothing left to do, something finished                     |
| fillet (`.panel`, `.card`, `.glass-plate`)     | a hairline 3px under the top edge; gold on hover                                 | every card and panel                                       |
| `.meander`, `.tab-indicator`, `hr`             | Greek key, 7px                                                                   | the open tab, a break in a text                            |
| `.dentils`, `.cornice`                         | a row of teeth, 5px                                                              | under a cornice: dialogs, floating windows, sticky bars    |
| `.crepis`                                      | the two steps without the gable                                                  | the Overview's hall, which has a bay for each of its lists |
| `.metope`                                      | a square double frame, its ground tinted in the agent's colour                   | an agent's picture on a card                               |
| `.inlay`                                       | a channel set with coloured stones, one for each agent                           | the strip over the Agents page                             |
| `.shelf-board`                                 | a board with a pile of scrolls on it, one for each agent                         | the Agent library's divisions                              |
| `.paving`, `.ashlar`, `.clamp`                 | a paved floor, cut blocks, and the gold butterfly clamps that hold them together | the automation and workflow builders                       |
| doorway (`web/chat/doorway.tsx`)               | a small temple front with a face in its door                                     | an agent's or a team's empty chat                          |
| accent pots, scheme temples (`look.tsx`)       | six vessels, one for each accent; a temple in each scheme, lit when picked       | Settings > Appearance                                      |

On the Station the same building stands in three dimensions (`web/views/stationtemple.ts`, colours in
`stationpalette.ts`): the Brain sits in the rotunda, cut open toward you like an architect's section, with light falling
through the oculus; each team has a round platform with a Greek key in its colour and a colonnade. Columns between you
and the desks sink to stumps as you turn the map, so nothing hides an agent. In light a slanted ray of sun falls through the oculus and its disc wanders slowly over the
floor. The floor is the Pantheon's, circles and
squares in a grid: inlaid marble in light, hairlines on `#000` in dark. The voxel look keeps its own plain platforms.

The drawings are SVG made by `web/ui/architecture.ts` (React: `web/ui/temple.tsx`, plain DOM: `artEl()`), from the real
proportions: volutes wind in by a fixed ratio, flutes narrow toward a shaft's sides because each covers the same angle,
and the dome's rows are placed by projecting them from the floor. Bands that repeat are CSS in `web/styles/pantheon.css`.
The marble is `public/pantheon/marble.png`, drawn by `bun scripts/build-marble.ts`. All of it is hidden from screen
readers and takes no clicks.

## Keep out

Cream or parchment backgrounds, torn paper, fake Greek lettering, Roman numerals for real numbers, columns as plain
decoration beside content, ornament inside a list row or a button, a second frieze in view, glows.

# The Brain chat

How the Brain chat looks and moves, and why. The Brain chat is the floating window on every page (`web/dock.tsx`),
opened from the "Ask the Brain" button or with Ctrl+K (⌘K), where you talk to the Brain or straight to an agent or team.

This records the finished state of the remake. The glass material and the dropdown are shared with other parts of the
app (the Station side panel, the project menu, the New project dialog); those are noted where they meet this window, and
`AGENTS.md` ("Look") has the app-wide rules.

## Principles

- **Quiet.** One frosted surface, hairline edges, one accent. Nothing glows, nothing is a card inside a card.
- **Compact.** Small type, tight rows, small radii (3px controls, 4px plates and window). The first versions of
  the glass panel were rejected for being too large and too round; the Brain chat follows the corrected sizes.
- **Thin.** Icons are Phosphor Regular, a step stronger than the app's Light, so they hold up on glass.
- **One dropdown.** Every popup menu is the same one (ReUI's DropdownMenu look, on Base UI's Menu).
- **Same in light and dark.** Light is polished white stone, dark is true OLED black; both come from the same tokens.

## Material: thin polished stone

(The class is still called `glass`.)

One shared rule (`components.css`, "glass") gives the window, the Station panel, every `.st-menu` and the New project
dialog the same surface. It remaps the page's colour tokens to see-through ones inside the surface, so everything in it
(fields, buttons, chips) turns into soft plates without being restyled one by one.

| Token (inside the glass)                            | Light                                  | Dark                    |
| --------------------------------------------------- | -------------------------------------- | ----------------------- |
| `--glass-base` (the fill)                           | `#f9fbfd` 94% (dialogs 98.5%)          | black 86% (dialogs 90%) |
| `--glass-sheen` (top-left highlight, 155deg to 38%) | white 75%                              | gold 5%                 |
| `--glass-edge` (1px border)                         | `#a9b8c5`                              | gold 34%                |
| `--glass-spec` (inset top highlight)                | white 95%                              | bone 8%                 |
| `--color-bg`, `-panel`, `-panel-2`, `-raise`        | white, white 80%, blue grey 60%, white | bone 4.5 / 5 / 10 / 14% |
| `--color-line`, `-line-2`                           | deep blue 13% / 24%                    | gold 13% / 26%          |
| `--gold-line` (under the top edge of what floats)   | `gilt` 58%                             | `gilt` 58%              |

- Blur: `backdrop-filter: blur(32px) saturate(170%)` on windows and panels. Menus, suggestions and toasts are solid slabs
  with the gold line, without blur.
- The window uses a **gentler sheen** than the panel (white 50% light, 4.5% dark): it is large and mostly quiet, and a
  stronger one read as a grey band across the header.
- Window shadow: `inset 0 1px 0 spec`, a 1px outer ring (ink 6% light, black 70% dark) and
  `0 40px 90px -24px` (ink 32% light, black 95% dark). Menus use `0 24px 60px -18px`.
- **Fallbacks:** without `backdrop-filter`, or with `prefers-reduced-transparency`, the surface becomes a nearly opaque
  sheet (`#f8fafc` light, `#050402` dark) and the blur is switched off.
- Do not put utility classes like `bg-glass-strong`, `backdrop-blur-*`, `border-line` or `shadow-pop` on the window:
  utilities win over the components layer and would cancel the glass.

## Layout

```
┌──────────────────────────────────────────────┐  window: fixed, centred, 16px from the bottom
│ ⬡ Brain chat                      ▤  ↺  [✕] │  header
│                                              │
│                         ┌──────────────────┐ │  messages (scrolls; soft fade at both ends)
│ Brain  Haiku 5.5        │ your message     │ │
│ The answer sits on the  └──────────────────┘ │
│ glass, no card…                              │
│ ┌──────────────────────────────────────────┐ │  queued messages, attached files, long pastes
│ ┌──────────────────────────────────────────┐ │  composer
│ │ What do you want done?                   │ │
│ │ To The Brain ⌄  ✳ Brain · Haiku 5.5 ⌄  📎 ↑│ │
│ └──────────────────────────────────────────┘ │
└──────────────────────────────────────────────┘
```

- Window: `w-[min(680px,calc(100vw-32px))]`, `h-[min(70vh,640px)]`, `bottom-4`, `rounded-box`, `overflow-hidden`, a row of teeth along its top.
- Horizontal padding is `px-5` (20px); the header and composer drop to `px-4` at 700px wide and under (`max-sm:`).
- Messages: `px-5 pt-4 pb-5`, `gap-6` between messages. A mask fades the list over 12px at the top and 14px at the bottom,
  so what scrolls past the header or the composer melts into the glass instead of being cut. There is no rule under the
  header and none above the composer.

## Typography

The supplied Aegean-blue Athena helmet is the app logo in every theme, including desktop icons and the startup screen. Original images live in `public/brand`; `public/icon.png` is the shared compact mark. The sidebar and About page wordmarks and the Station's clock use locally bundled Cinzel (`font-brand`), inspired by Roman lettering. The rest of the page keeps Geist, chat fonts remain selectable, and code keeps JetBrains Mono.

Geist (the page font) at normal letter-spacing. Chat text uses `font-chat`, which follows Settings > Appearance.

| Where                                                 | Size / weight                              |
| ----------------------------------------------------- | ------------------------------------------ |
| Title "Brain chat"                                    | 17px Cinzel, 600                           |
| Messages                                              | 14px / 1.6                                 |
| Name row (avatar, "Brain", model)                     | name 13px 600; model id 11.5px mono, faint |
| Empty state title / text                              | 18px Cinzel, 600 / 13.5px, 1.55, dim       |
| Example prompts, menu items                           | 13.5px                                     |
| Composer footer ("To", the To button, the model chip) | 12.5px                                     |
| Menu group labels                                     | 12px, 500, faint                           |

## Parts

### Header

Brain icon (17px, dim) and the title on the left. On the right three 26 to 28px icon buttons: MEMORY.md and New
conversation are quiet (no border, tint on hover), Close is bordered like the Station panel's close. Icons are 15 to 16px.

### Messages

- **Yours:** a tablet, right-aligned, max 85% wide: white stone (near-black in dark), `rounded-box`, a hairline border and a
  gold line under its top edge.
- **Answers (the Brain, agents, teams):** no card. A small name row says who wrote them (24px avatar, 13px name, model in
  mono), then the text on the glass. The avatar tile is `bg-accent/10`.
- **Actions the Brain took** ("Made the Social media team", "Handed to …"): light plates, `py-1.5 px-3`, `rounded-ctl`,
  hairline border, `bg-panel`, 13px, with a 13px icon.
- **Agent draft:** the one card that stays (it is a form): hairline accent border at 40%, `bg-panel`.
- Markers the tests look up stay on the elements: `dock-msg`, `user`, `brain`.

### Empty state

The Pantheon's dome from below with the sparkle in its oculus (up to 132px; it takes the room that is left and is gone in
a short window), "Ask the Brain", a short
paragraph (13.5px, dim, max 380px) and three example prompts: _What is everyone working on?_, _Make me a social media
team_, _Write PROJECT.md for this project_. They are quiet plates (`.dock-suggest`: `rounded-ctl`, `bg-panel`, hairline
border, 9px 14px). Clicking one puts it in the box as if typed (the `/` menu and Send see it), focuses the box and puts the
cursor at the end. It does not send.

### Composer

One block on a step (`.dock-composer`): `rounded-box` on top, 1px `line-2` border, white stone, a fillet under its top edge.

- **Text box:** borderless and transparent inside it, `min-h-[56px]`, grows with the text up to `max(160px, 20vh)`,
  padding `12px 14px 4px`.
- **No focus ring on the box** (a deliberate choice). The global `:focus-visible` outline and the field's own ring are both
  off; instead the fillet under the composer's top edge turns gold while the box has the focus. Every other control in the
  row keeps its keyboard focus style.
- **Footer row** (`px-2 pt-1 pb-2`), left to right: the word "To" (12.5px, faint), the **To button**, the **model chip**,
  then on the right the **paperclip** (32px quiet icon button) and **Send** (32px accent button with an up arrow, 16px).
  While something works and the box is empty, Send becomes **Stop** (danger button, square icon).
- The To button and the model chip are both **exactly 28px tall** at 12.5px, with `rounded-ctl`, no border, a transparent
  fill and a panel tint on hover or while their menu is open. (They were mismatched at first; measured in the browser
  after the fix: 28px and 28px.)
- **Narrow screens:** To and the chip wrap onto their own lines; the paperclip and Send stay together on the right.

## Dropdowns

All floating menus share one look (`.st-menu*` in `components.css`), taken from ReUI's DropdownMenu (shadcn's, on Base
UI's Menu): compact rows, a popup with a hairline ring and padding, a tinted highlight, small muted group labels, and a
check on the chosen item. It is dressed in this app's tokens and stone instead of shadcn's.

| Part                          | Value                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Popup                         | a solid slab with the gold line, `padding: 6px 4px 4px`, `rounded-ctl`, 1px line border, `max-height: 480px`, scrolls |
| Item                          | `padding: 6px 8px`, `gap: 8px`, `rounded-ctl`, 13.5px / 20px, 16px icon in the icon colour                            |
| Highlight (hover, arrow keys) | a tint: ink 6% (light) or white 9% (dark), not a grey block; icon goes to ink                                         |
| Group label                   | 12px, 500, faint, `padding: 6px 8px 4px`                                                                              |
| Separator                     | 1px line, `margin: 4px -4px` (runs to the popup's edges)                                                              |
| Chosen item                   | check at the right (14px, accent)                                                                                     |
| Danger item                   | red text, red 12% tint on highlight                                                                                   |
| Disabled                      | 50% opacity, no pointer events                                                                                        |

`web/ui/dropdown.tsx` is the React side: `Dropdown`, `DropdownTrigger`, `DropdownContent`, `DropdownItem`,
`DropdownGroup`, `DropdownLabel`, `DropdownSeparator`, `DropdownRadioGroup`, `DropdownRadioItem`. It is not modal (the page
keeps scrolling), the popup is placed against its trigger with an offset of 6px and 8px of collision padding, and it flips
to the other side when there is no room.

`web/ui/popover.tsx` supplies the same surface and collision handling to anchored pickers, including the routine
mention menu's caret anchor. The project menu uses Base UI's menu while preserving drag and keyboard reordering.

- **To menu** (`TargetMenu` in `dock.tsx`): a radio menu opening upward, `min-w-52`, `max-h-96`. Choices: _The Brain_, _New
  agent from this_, _New team from this_, then an **Agents** group (each with its real badge, not a small emoji) and a
  **Teams** group. The button shows the choice (with the agent's badge) and a thin chevron. The Brain's one-line description
  that used to be in the old select's text lives in the button's tooltip and the empty state.
- **Paperclip menu** (`web/attachmenu.tsx`): _Files…_ and _A folder…_, opening upward and aligned to the right edge,
  `min-w-40`. It is its own small React tree inside the plain-DOM tray, so the tray is told the icon weight
  (`attachTray({ iconWeight })`).
- **Model picker** (`openModelPicker` in `web/models.ts`): **restyled, not rebuilt**. It has provider tabs, an effort row, a
  search box and favourite stars, and about 20 tests on its structure, so it keeps its plain DOM and takes the shared
  surface, rows and group labels.

## Icons

Phosphor, through one name table (`web/phosphor.ts`). The window sets `IconWeightProvider value="regular"` at its root, so
React `Icon`s inside are Regular (the rest of the app is Light). The paperclip is drawn in its own React tree and is passed
the weight. Chevrons are 12px (To button, model chip); header and menu icons 15 to 16px; the Brain icon 17px.

## Motion

Window motion uses transform and opacity. Inline disclosures also animate height so the chat moves with the content. Settings > Appearance > Motion: Reduced (and the system's reduced-motion setting)
turns it off; the programmatic animations check `reducedMotion()` (`web/motion.ts`) and base styles collapse CSS
animations and transitions to about 0ms.

| What                             | How                                                                                                                                                                                                                  | Time / easing                                                                                        |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Window opens**                 | grows out of the "Ask the Brain" button's box (`flipFrom`, with a fade); its sections (header, messages, composer, …) then slide up 10px one after another, so the shape leads and the inside arrives a moment later | 460ms `cubic-bezier(.2,.9,.25,1)`; each section 360ms + 60ms per step, delayed 120ms + 40ms per step |
| **Window closes**                | folds back into the button's box (`flipTo`), then the button slides back in from 92%                                                                                                                                 | 300ms `cubic-bezier(.5,0,.75,0)`; button 260ms                                                       |
| **A message arrives**            | rises 6px while fading in (`rise-in`)                                                                                                                                                                                | 0.22s, `--ease-soft`                                                                                 |
| **To and paperclip menus open**  | opacity 0 to 1 and scale .96 to 1, with a 4px slide from the trigger's side; origin is the trigger (`--transform-origin`)                                                                                            | 0.14s; the transform eases with `--ease-soft`                                                        |
| **To and paperclip menus close** | the reverse, kept on screen until it ends (Base UI waits for the transition)                                                                                                                                         | 0.10s                                                                                                |
| **Model picker opens**           | `menu-pop` keyframe: opacity 0 to 1, scale .97 and a 3px slide (`--menu-dy`), origin top-left (below the chip) or bottom-left (above it)                                                                             | 0.14s, `--ease-soft`                                                                                 |
| **Model picker closes**          | fades and shrinks to .97 (`slideOut`), no clicks while it goes, then removed; removed at once if Motion is Reduced or there are no animations; a 500ms backstop removes it if the animation never ends               | 110ms `cubic-bezier(.5,0,.75,0)`                                                                     |
| **Segmented choices**            | the selected plate slides and resizes from the previous choice; buttons and their keyboard focus stay in place                                                                                                       | 240ms, `--ease-soft`; off with reduced motion                                                        |
| **Tasks and Show the work**      | expand and collapse height with a fade; work stays loaded when closed                                                                                                                                                | 240ms, `ease-in-out`; off with reduced motion                                                        |
| **Show more / Show less**        | grow or fold a long message between its preview height and full height                                                                                                                                               | 240ms, `ease-in-out`; off with reduced motion                                                        |
| Hover and open states            | background and colour transitions                                                                                                                                                                                    | 0.12s (menu items), 0.15s (To button, example prompts)                                               |

Measured in a real browser (frame by frame): each popup goes from opacity 0 to 1 over 6 to 7 frames on the way in, and
spends 5 frames fading out before it is removed 100 to 120ms later.

Base UI popups get the class `dd` (set in `DropdownContent`), which turns off the `menu-pop` keyframe and uses the
`data-starting-style` / `data-ending-style` transitions instead. Plain-DOM menus use `menu-pop` on entry and their
shared dismissal animation on exit.

## Behaviour that goes with the look

- **Esc** closes an open menu and leaves the chat open (the chat's own Esc handler skips while any `.st-menu`,
  `.model-menu` or dialog is open). With nothing open, Esc closes the chat.
- **Keyboard in menus:** opening puts focus on the chosen item; arrows move; Enter picks and closes; focus returns to the
  button. Verified in a real browser (two ArrowDowns then Enter on _The Brain_ lands on _New team_, and the button updates).
- Names for assistive tech: the To button is "Send to", the paperclip "Attach files", Send "Send", Stop "Stop", the header
  buttons "The Brain's MEMORY.md", "New conversation" and "Close".
- The chat's state (target, items, queue) lives in the module; React draws it. Pick a target and the model chip follows it.

## Where it lives

| File                                  | What                                                                                      |
| ------------------------------------- | ----------------------------------------------------------------------------------------- |
| `web/dock.tsx`                        | the window, `TargetMenu`, empty state, message looks (constants at the top), the composer |
| `web/ui/dropdown.tsx`                 | the dropdown component                                                                    |
| `web/attachmenu.tsx`, `web/attach.ts` | the paperclip menu; `attachTray({ iconWeight })`                                          |
| `web/models.ts`                       | the model picker (`openModelPicker`), its exit animation, the model chip                  |
| `web/motion.ts`                       | `flipFrom`, `flipTo`, `slideIn`, `slideOut`, `reducedMotion`                              |
| `web/ui/react.tsx`                    | `Icon`, `IconWeightProvider`                                                              |
| `web/styles/components.css`           | glass, `.st-menu*`, `.dock-composer`, `.dock-target`, `.dock-suggest`                     |
| `web/styles/app.css`                  | `--animate-menu`, `menu-pop`, `rise-in`, `--ease-soft`                                    |

Tests: `tests/web/dock.test.tsx` (example prompts, the To menu, Esc), `dock-reset.test.tsx`, `dropdown.test.tsx` (the
dropdown and the paperclip), `groupD-pickers.test.ts` (the model picker, including waiting for its exit),
`iconweight.test.tsx`.

## Notes on the rest of the app

- Floating dialogs, menus, chat windows, toasts, the approvals drawer and Station overlays use the shared glass material.
  Dialog backdrops do not blur: the dialog itself needs to see the page behind it.
- Flat pages use plates instead of blur. `.glass-plate` gives them a panel fill, a hairline edge, the fillet and a soft
  shadow.
- The Station's integration and engine bars have no surrounding fill or border. Every active integration tile sits on
  the same plate (`bg-ghost`, what the top bar's own controls use) with the brand colour kept for its glyph; a tile
  that is off has no plate at all, and the tile a hovered wire points at takes the brand tint.
- The top bar ends with the usage readout and the clock: the time is set in Cinzel (20px, medium), with the locale's
  day period in the same face (14px, medium). The field the map sits on is pure black in the dark theme
  (`--color-floor`, `#000`).
- The team panel groups members into one inset list instead of stacking separate cards. Member actions sit beside the
  model, leaving names and status more room; Setup uses flat sections separated by hairlines.
- The sidebar groups engine and connection status above a compact Status / Limits switch. Its list scrolls vertically;
  the switch stays at the bottom, and the project and address do not need horizontal scrolling. X and Reddit remain in
  Connections, not in the sidebar.
- Settings sections share the Section and Row layout. Programs and Outbox use the same layout.
- Actions, marks and surfaces are components, not class strings: `Button`, `ButtonLink`, `IconButton`
  (`web/ui/button.tsx`), `Pill`, `Badge`, `Dot`, `Chip` (`web/ui/marks.tsx`), `Plate`, `PlateSection`, `PlateLink`
  (`web/ui/surface.tsx`), and `domButton`, `domButtonLink`, `domIconButton`, `domPill`, `domBadge`, `domDot`, `domChip`
  (`web/ui/dom.ts`) where a page still builds its own DOM. Their look lives in `web/ui/classes.ts` as utilities, beside
  the theme's new `shadow-raised` token.
- The old names (`btn ghost small`, `pill ok`, `dot busy`, `chip`, `badge`, `icon-btn`) stay on the elements as bare
  markers — nothing styles them — so tests and code that find elements by them keep working. Styling a control from the
  outside is what the components exist to stop.
- Markdown, chat messages and tool calls, the Station and the glass material stay CSS: they set out documents and
  canvases, not controls.
- In Connections > Accounts, Reddit accounts and their one-time setup appear together at the end.
- The agent editor groups identity and model before knowledge and memory; knowledge and MEMORY.md share a plate with a
  divider. Clicking the agent's avatar opens an offline emoji picker. Model suggestions use the shared glass menu.
- The routine editor pairs its monospace instructions with Schedule, then places Runs across the page below. Run now
  sits beside Save; history uses compact status rows, aligned actions and formatted results without nested boxes.
- Agent and team chats use one composer with controls below the text; answers sit directly on the window.
- The full agent chat keeps the agent and conversation list in a quiet attached sidebar. Its empty state offers
  suggestions as soft rows, while the composer sits on the page without a ruled footer. The model picker and square Send
  button follow the Brain composer's compact controls.
- The full agent chat reads in a centred 760px column: the messages and the composer below them share that width (680px
  of text inside their 40px padding), so lines stay readable on a wide screen and the box under the text lines up with
  it. The header row (title, Memory, Compact…) keeps the whole pane's width, and the window and panel variants are
  untouched.
- The chat memory percentage has a static accent-tinted fill proportional to the context used; it does not measure
  the separate `MEMORY.md` file.
- Team chat windows use the same gentle glass sheen and shadow as the Brain, with a transparent conversation area.
  Agent and team tabs have square bottoms and a static sheen instead of pills or outlines; the active tab has a quiet
  fill. Your messages keep their author and time for assistive technology while showing the text as a quiet plate.
- A team composer's model chip changes the lead agent's model, as in the Brain's team target. When there is no lead it
  says each agent uses its own model. The chip is 28px tall, Send is 32px square, and the window close is a 28px plate.
- Team windows use the Brain's 20px side padding and stagger their header, messages and composer as they open. Reduced
  motion turns these entrances off. Textareas and inputs share the same focus border and shadow outside chat composers.
- Raised action buttons, pills, badges and chips share two inset and two outer shadows. Deliberately plain or disabled
  buttons and the flat composer model control keep no shadow.
- Choice controls use the shared Base UI select and glass menu rather than native select popups. Checkboxes and segmented
  controls share the same treatment on pages and in dialogs.
- Skill and routine mention pickers use the shared Base UI popover. The plain-DOM model menu and Base UI popups use
  exit motion; reduced-motion settings still apply.

## Decisions and what was rejected

- **To and the model moved from the header to under the text box.** The header was crowded (title, "To", a select, a
  pill, three icons) and the select truncated its own label. Who you send to belongs next to what you are typing.
- **The native `<select>` became a menu.** Its popup could not be styled (white in dark mode) and showed agent emoji as
  tiny text. The label also dropped its description ("answers, builds, hands off") and lost the 🧠 emoji.
- **Answers lost their card.** Boxes inside boxes (a bordered answer holding bordered action rows) read as clutter.
- **No focus ring on the text box.** Requested; the ring was two stacked (the composer's glow and the browser's outline).
- **The model picker was restyled, not rebuilt on Base UI**, to avoid a risky rewrite of a rich popup.
- **Tracking is normal.** Negative letter-spacing tuned for Inter made Geist's and Archivo's words run together.

## Not done yet

- Agent and team replies share the answer container and follow the same plain style, but were not rendered with live
  content during the remake (only the Brain's own messages were).
