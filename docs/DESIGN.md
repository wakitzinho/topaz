# Topaz Design Spec

UI/UX rules for Topaz v1. Obsidian-inspired, but with its own identity: cool
graphite surfaces, a grey sidebar, a cold near-black editor, an imperial-gold
topaz accent and gem branding. Dark only. Implement with tokens from
`web/src/styles/tokens.css`, never with hard-coded colors.

## 1. Design intent

- **Calm and dense.** The app is a workspace, not a dashboard. Quiet surfaces,
  one accent, no visual noise competing with the note.
- **Content first.** Chrome recedes; the editor is the brightest surface.
- **Fast.** 120-200ms transitions, no animation that delays input.
- **Familiar but ours.** Keep Obsidian's information architecture (sidebar,
  integrated topbar tab, quick switcher); change the skin and details.

## 2. Identity

- Name: **Topaz**, wordmark lowercase `topaz` in the UI.
- Mark: a faceted gem/prism, drawn as a simple geometric line icon (own asset).
- Voice: short, lowercase labels ("new note", "search"), no exclamation marks.
- Icons: Lucide, 1.5px stroke, 16px in the UI.

## 3. Layout anatomy

```
┌──────────────┬──────────────────────────────────────────────┐
│ app nav      │ topbar: active tab · close · new tab         │
│ file tools   ├──────────────────────────────────────────────┤
│              │ ← →  note title              saved · words ⋯ │
│ file tree    ├──────────────────────────────────────────────┤
│              │                                              │
│              │   editor (or centered quick-action stack)    │
│              │                                              │
├──────────────┤                                              │
│ vault footer │                                              │
└──────────────┴──────────────────────────────────────────────┘
```

Metrics:

| Element            | Value |
| ------------------ | ----- |
| Mini sidebar       | 48px rail (`--bg-surface`, hairline divider), optional in appearance settings |
| Left sidebar       | 260px default, 200-400px resizable |
| Topbar / tab height| 38px, with the active tab merging into the editor |
| Note toolbar       | 44px |
| Sidebar footer     | 38px |
| Editor max width   | 760px content column (readable line length on by default) |
| Editor padding     | 24px horizontal (16px under 768px), 48px on wide screens (≥1200px) |

The left sidebar is collapsible and resizable; its open state and width
persist per vault in `localStorage`. There is no right sidebar in v1.

## 4. Color tokens

Dark only. Cool graphite surfaces, a grey sidebar, a cold near-black editor, and a gold accent.

```css
:root {
  /* Surfaces: cool graphite, grey sidebar, darker editor */
  --bg-app:        #141619;
  --bg-surface:    #282828;   /* grey sidebar, panels */
  --bg-editor:     #1c1c1c;   /* near-black editor/workspace */
  --bg-elevated:   #2f3237;   /* menus, modals, tooltips */
  --bg-hover:      #32353b;
  --bg-active:     #3a3e45;
  --bg-selected:   rgba(232, 163, 61, 0.12);

  /* Borders */
  --border-hairline: #303338;
  --border-default:  #3b3f45;
  --border-strong:   #4b5058;

  /* Text */
  --text-primary:   #dcdde0;
  --text-secondary: #a4a7ad;
  --text-muted:     #8a8e96;
  --text-inverse:   #14161a;

  /* Imperial gold topaz */
  --accent:        #e8a33d;
  --accent-hover:  #f2b552;
  --accent-active: #cf8b28;
  --accent-soft:   rgba(232, 163, 61, 0.14);
  --accent-ring:   rgba(232, 163, 61, 0.45);

  /* Semantic status only (never decorative) */
  --danger:  #e5534b;
  --success: #57ab6d;
}
```

Rules:

- Imperial gold is the default accent used for: gem mark, focus ring, primary
  buttons, wikilinks, selection tint, checkbox checked state. The active tree
  row uses `--bg-active` with no accent bar.
- Appearance settings let each vault pick a custom accent color; the hover,
  active, soft, ring and selection tokens are derived from that pick. This is
  personalization, not a theme engine.
- Never fill large areas with the accent color. Max one accent element per
  region.
- Red/green only for errors/success states.
- All text meets WCAG AA on its surface; `--text-muted` is for metadata only.

## 5. Typography

```css
--font-ui:      "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
--font-content: "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
--font-mono:    "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
```

Inter, Roboto, Open Sans, Source Serif 4 and JetBrains Mono are bundled
presets. Appearance settings choose the editor font and can upload custom
`.woff2` / `.woff` / `.ttf` / `.otf` fonts stored in `.topaz/fonts/`.

| Role        | Size / line-height | Weight |
| ----------- | ------------------ | ------ |
| Meta/status | 11px / 1.4         | 400    |
| UI default  | 13px / 1.5         | 400    |
| UI emphasis | 13px / 1.5         | 500    |
| Editor body | 16px / 1.65 (per-vault setting, 12-24px) | 400 |
| H1          | 28px / 1.25        | 600    |
| H2          | 22px / 1.3         | 600    |
| H3          | 18px / 1.35        | 600    |
| H4-H6       | 16px / 1.4         | 600    |
| Inline code | 13px mono          | 400    |

Headings use `letter-spacing: -0.01em`. UI chrome uses 11px as its minimum
text size (the tiny inline drag-drop hint is 10px).

## 6. Spacing, radius, elevation, motion

- Spacing scale: 4 / 8 / 12 / 16 / 24 / 32.
- Radius: 4px (tag, kbd), 6px (button, input, tab), 8px (card, panel),
  12px (modal), full (pill).
- Borders do most of the separation; shadows are rare. Modals and menus:
  `0 12px 32px rgba(0,0,0,.45)`, plus 1px border.
- Motion: 120ms hover, 160ms panels, 200ms modal.
  Easing `cubic-bezier(0.2, 0, 0, 1)`. Disable under
  `prefers-reduced-motion: reduce`.

## 7. Components

- **Buttons**: primary (gold fill, inverse text), ghost (transparent, hover
  surface), danger (red outline). 28px height in toolbars, 32px in dialogs.
- **Inputs**: `--bg-app` fill, 1px border, gold focus ring (2px offset).
- **Topbar and tab**: 38px grey topbar with a sliding active-tab pill merging
  into the editor surface (10px top radius, outward-curved bottom joins,
  220ms ease). Inactive tab titles are
  muted, close is a subtle icon, and a `+` action sits beside the tab. Menus and
  toolbars stay icon-first.
- **Tree rows**: 24px tall, 4px radius, no file/folder icons; folders use a
  chevron only and nested levels show a hairline guide. Active row gets a cool
  `--bg-active` fill with no accent bar.
- **Tags**: small pill, `--accent-soft` background, gold text.
- **Callouts**: tinted box with a 2px left bar. Categories/canonical types:
  note/tip/question/info/example (gold), warning/important (gold, stronger),
  danger/failure (red), success/check (green), quote/cite (neutral). Obsidian
  aliases map to the matching category; unknown types fall back to gold.
- **Quick switcher**: centered floating modal, 560px wide, case-insensitive
  substring match over file paths (notes, canvases, attachments), a kind icon
  per row, folder suffix, and `↑`/`↓`/`Enter`/`Esc` navigation. There is no
  command palette yet (no fuzzy highlighting or `kbd` hints).
- **Context menus**: `--bg-elevated`, 8px radius, 5px padding, 30px rows.
- **Toasts**: only canvas errors show a local bottom-right toast; there is no
  app-wide toast system yet.
- **Note toolbar**: 44px row above the editor with back/forward history
  arrows, the active tab title (14px), muted 11px save state and word count, a
  graph-view toggle, and a `⋯` actions menu.
- **Empty states**: gem mark, one short line, one primary action.

## 8. Editor experience

A note's title is its filename stem. By default (`editor.inlineTitle` on), an
editable 28px title field sits above the CodeMirror body and is serialized as
the note's first `# ` heading; editing the title renames the file (debounced),
and renaming or moving the file updates the heading. Existing notes reconcile
on open, preserving the body and any leading YAML frontmatter. With
`editor.inlineTitle` off there is no title field or forced H1: titles come from
filenames and renaming happens in the file tree.

The editor has one mode: **Live Preview** (CodeMirror 6, GFM markdown). There
are no Source or Reading modes and no mode-switch shortcut yet.

Live preview behaviors (CodeMirror 6 decorations/widgets; source is revealed
on the active line/cursor):

| Markdown | Rendered when cursor is elsewhere |
| -------- | -------------------------------- |
| `# Heading` | Styled heading, `#` hidden |
| `**bold**`, `*italic*`, `~~strike~~`, `==mark==` | Styled, markers hidden |
| `` `code` `` | Mono pill |
| Fenced code block | Syntax highlighted, language label |
| Lists / task lists | Real bullets, clickable gold checkboxes |
| `> quote` | Muted text with gold left bar |
| `> [!note] Callout` | Callout box |
| `[[wikilink]]` | Gold link text; markers hidden (not clickable in-editor yet) |
| `![[image.png]]` / `![](path)` | Inline image, click to zoom |
| `#tag` | Subtle pill (`--accent-soft`, tinted by a graph color group if set) |
| `[text](url)` | Underlined text, `Ctrl/Cmd`-click opens new tab |
| GFM table | Rendered table widget; click a cell to edit source |
| `---` | Hairline rule |
| Frontmatter | Simple `key: value` properties widget at the top of the note |

Unresolved wikilinks render dashed/muted only in read-only `NotePreview`
(canvas note cards), not in the live editor.

Not in v1: math/LaTeX, note embeds, Mermaid. Keep the source visible for those.

## 9. Graph view

- **Global graph** opens as a workspace tab. There is no local graph panel or
  right sidebar in v1.
- Canvas + d3-force on the main thread. Node radius is
  `4 + min(8, sqrt(degree) * 2.4)` scaled by the node-size multiplier (about
  4–12px at default). Notes are `--text-secondary`, tags `--accent`,
  unresolved `--danger`, attachments `--text-muted`; color groups override
  node/tag colors; the hovered node is `--accent` and its neighbors get an
  `--accent-ring` ring. There is no persistent active-note highlight.
- Edges are `--border-strong` at 42% opacity (accent when highlighted), with
  thickness scaled by zoom and the link-size multiplier; arrows are off by
  default. Labels are visible by default (12px `--text-secondary`, hovered
  `--accent`); the text-fade threshold controls fading at low zoom.
- Interactions: hover highlights neighbors and dims the rest, click opens the
  note in a tab, drag moves nodes, scroll zooms, background pans.
- A floating settings panel (top-right, 264px) has Filters (search, tags,
  attachments, existing files only, orphans), Groups/color groups, Display
  (arrows, text fade threshold, node size, link thickness, Animate) and
  Forces (center, repel, link force/distance) sections plus reset/collapse
  all. Settings persist per vault in `.topaz/graph.json`.
- Empty state: "no links yet".

## 10. Canvas view

Obsidian-compatible `.canvas` boards open as workspace tabs. The visual
target is a quiet dot-grid plane with DOM cards, curved edges, a
bottom-center creation bar and a right-edge zoom rail.

- **Background**: `--bg-editor` with a 24px dot grid in `--canvas-dot`
  (`color-mix(in srgb, var(--text-primary) 9%, transparent)`), sized and
  offset by zoom/pan so dots stay world-aligned. Pan = drag empty
  background; click without drag deselects; wheel/ctrl+wheel zooms at the
  cursor, clamped to 10%–200%.
- **Cards**: `--bg-surface` fill, 1px `--border-default`, 8px radius.
  Selected: 2px `--accent` ring drawn outside the border. Card labels sit
  above the box (outside it): 11px `--text-muted`, single line, clipped.
  Min sizes: text 120×60, note 220×140, image 140×100; default sizes are
  text 220×110, note 260×180 and image 240×160. Image cards snap to the
  picture's natural dimensions on first load (centered on the drop point) and
  keep the picture's exact aspect ratio; the image uses `object-fit: cover`
  over a transparent body, so there is never a black letterbox bar on any
  side. Existing image cards that were saved at a different aspect ratio are
  snapped to the picture's aspect on load (keeping width). Aspect is kept while
  resizing; Shift breaks it. Text cards render a read-only markdown preview
  when idle and raw markdown in a plain `<textarea>` while editing
  (double-click or the toolbar pencil; Esc or click-away commits). Note cards
  show a rendered note preview with live single-click links; double-click
  opens the real note tab. Long text/note card bodies scroll vertically
  (wheel/touch); the wheel over a scrollable card scrolls the card instead of
  zooming the canvas. Labels above note/image cards show the note title / image
  filename.
- **Font size**: per-card font size is stored as an extra node field
  `fontSize` (px, 8–48, default 14; Obsidian ignores unknown fields and it
  round-trips intact). A `Type` button next to the palette button opens a
  popover with 12/14/16/18/20/24 presets and a numeric px input. It applies to
  text and note cards through `--card-font-size`; markdown headings and code
  scale relatively (h1 1.4em, h2 1.15em, h3 1.08em, code 0.8em).
- **Colors**: optional per-card `color` is either a preset key `1`–`6` or a
  custom `#rrggbb` hex. Presets (canvas-file *data*, the one sanctioned
  exception to token-only colors): 1 brick red `#bf5a4e`, 2 ochre orange
  `#c47f42`, 3 topaz gold `#cf9a3d`, 4 sage green `#7a9a5b`, 5 slate blue
  `#6490b4`, 6 muted violet `#8d76a8`. Rendering: border = color at full
  strength; text/note fill = `color-mix(in srgb, <color> 16%,
  var(--bg-surface))`; image cards get the colored border only (no fill
  behind the image). Text stays `--text-primary`. Unknown/foreign color
  values are preserved in the file but not applied. The selected card's
  floating toolbar has a palette button that opens a popover with a "no
  color" swatch, the six presets and an expandable custom HSV picker (SV
  square + hue slider + hex readout), plus the font-size button below.
- **Edges**: cubic bezier from a card side point, control points offset along
  the side normal by `max(40, dist * 0.4)` world units, arrowhead (filled
  triangle) at the target end. Default stroke `--text-muted` at 70% opacity,
  1.5px; edge color defaults to the source card's color when unset. Selected
  edge or hovered/selected label: `--accent` at full opacity. Labels (11px
  `--text-secondary`, 4px radius, editor-colored backdrop) sit at the curve
  midpoint; double-click an edge to create/edit its label. Hit paths are
  16px transparent strokes. Dragging from a card's 10px side connector dot to
  another card's side creates an edge (release elsewhere or Esc cancels;
  self-edges only across different sides). Connector dots are keyboard
  focusable buttons; Enter connects to the nearest card in that direction.
- **Card interactions**: click selects (single selection only), drag moves,
  edge/corner zones (invisible 6–10px strips, distinct from connector dots)
  resize, double-click empty canvas spawns an editing text card there.
  Delete/Backspace removes the selected card and its edges, or the selected
  edge; Ctrl/Cmd+D duplicates a card (+24px offset, copying its edges to
  other cards); Esc exits edit / cancels drag / deselects in that order.
  Selected cards expose arrow-key nudge (1px, 10px with Shift). The floating
  toolbar above the selected card (flips below near the top edge) holds
  palette, font size (text/note), edit text (text), open-in-tab (note/image)
  and delete; 28px buttons with 16px Lucide icons (`Palette`, `Type`,
  `SquarePen`, `ExternalLink`, `Trash2`). New cards cascade by 24px when the
  spawn spot is already occupied, so cards never stack unreachably.
- **Bottom toolbar**: bottom-center, `--bg-elevated`, 1px
  `--border-default`, 8px radius, 6px padding, `--shadow-elevated`, three
  36px buttons: `SquarePen` (text card), `FileText` (note), `Image` (picture).
  Click spawns at viewport center (text card enters edit mode). Dragging a
  text button shows a dashed `--accent` ghost snapped to the 24px grid and
  spawns on release inside the canvas. Dragging note/picture shows nothing
  while dragging; releasing inside the canvas opens the picker anchored at
  the release point, and picking an item spawns it there. Releasing outside
  the canvas cancels, and Esc closes the picker.
- **Right rail**: top-right 12px, one bordered `--bg-elevated` button group
  of 32px buttons: zoom in, zoom out, zoom to 100%, fit to canvas, with an
  11px muted zoom readout underneath. No undo/redo/settings/help in v1.
- **Picker**: centered modal (or 260px anchored panel at a drop point) with a
  40px search field and 34px rows; notes show a `FileText` icon, pictures a
  28px thumbnail; ↑/↓/Enter/Esc keyboard support and type-to-filter.
- **Broken and unknown cards**: missing note/image targets render as a
  dashed danger-bordered card with `FileWarning` and `missing: path` text,
  keeping position, color data and edges. Unknown node types (`group`,
  `link`, …) render as inert dashed `--border-strong` placeholders showing
  the type and label/url, and are preserved verbatim on save.
- **Empty canvas**: gem mark, "this canvas is empty", and one line pointing
  at the bottom toolbar; the dot grid remains visible.
- **Card preview typography**: Inter at `--card-font-size` (14px default,
  selectable per card) / 1.5 line-height; headings and code scale relative
  to it (h1 1.4em, h2 1.15em, h3 1.08em, h4–h6 1em, code 0.8em; 600 weight,
  -0.01em); inline code/code blocks use `--font-mono`; wikilinks use the gold
  pill treatment, tags use `--accent-soft`, callouts follow the callout
  palette, images/inline links are live.
- **Sidebar creation menus**: right-clicking empty tree space or a folder row
  opens a `--bg-elevated` menu (8px radius, 5px padding, 30px rows, same shell
  as the file menu) with `new note` (`PenLine`), `new folder` (`FolderPlus`),
  `new canvas` (`LayoutGrid`) — scoped to that folder. Folder rows also get a
  `rename` item at the top that edits the folder name inline in the tree.
  Creating a note, folder, or canvas provisionally names it (`untitled.md`,
  `untitled`, or `Untitled.canvas`, auto-numbered on collisions), creates it
  immediately without a naming dialog, and starts inline rename in the tree.
  New notes and canvases also open as tabs.
- **Inline rename**: renaming a note, canvas, or folder from its context menu
  (or `F2` on a focused tree row) turns the tree row's label into a selected
  text input rather than opening a dialog. `Enter` or blur commits, `Esc`
  cancels, and errors appear in the tree's inline status bar.
- **Vault chooser**: the launcher panel uses `--bg-editor` and its vault
  chooser area uses `--bg-surface`; the sidebar vault switcher popup uses the
  darker `--bg-editor` surface, matching the workspace.

## 11. Interaction map

| Shortcut | Action |
| -------- | ------ |
| `Ctrl/Cmd+P` | Open quick switcher (same as `Ctrl/Cmd+O`) |
| `Ctrl/Cmd+O` | Quick switcher |
| `Ctrl/Cmd+N` | New note |
| `Ctrl/Cmd+S` | Flush save (autosave still runs) |
| `Ctrl/Cmd+F` | Search in note (CodeMirror search panel) |
| `Ctrl/Cmd+Shift+F` | Global search |
| `Ctrl/Cmd+B` | Toggle left sidebar |
| `Ctrl/Cmd+G` | Toggle global graph |
| `Ctrl/Cmd+,` | Settings |
| `Alt+←/→` | Navigate note history |
| `F2` | Rename selected file or folder inline in the sidebar |

Canvas shortcuts: `Ctrl/Cmd+D` duplicates the selected card, `Delete`/`Backspace`
removes the selected card or edge, `Esc` exits edit/cancels/deselects, arrow
keys nudge selected cards (10px with Shift), and `Ctrl/Cmd+S` flushes the save.

Other behaviors: drag-and-drop to move files, right-click context menus
everywhere, OS file drop onto the tree. Command palette, reading/source modes,
close-tab shortcut, insert-link shortcut, `[[`/`#` autocomplete and tab
completion in the quick switcher are not implemented yet.

## 12. Obsidian parity

Keep (implemented): sidebar + editor layout, file tree, topbar tabs, quick
switcher, live preview, wikilinks, inline tags, graph, canvas, callouts,
properties, drag-drop, context menus, settings modal, bookmarks, trash.

Still planned/not implemented in v1: command palette, reading/source modes,
backlinks, outline panel, tag index/search, editor autocomplete.

Change: cool graphite + grey sidebar + imperial gold default accent instead of
purple (with optional per-vault accent/font customization in appearance
settings); integrated topbar tab; compact centered quick actions; gem
branding; own graph and canvas styling.

Drop from v1: community plugins/themes, publish/sync services,
multi-window, workspaces, mobile app, WYSIWYG beyond live preview. Canvas
extras deferred to v2: multi-select/box-select, groups/frames, link cards,
undo/redo, canvas settings panel, snap-to-grid, mobile-specific layout, live
shared cursors.

## 13. Responsive behavior

Desktop-first, but usable everywhere. The layout is two-pane (mini sidebar
plus file sidebar, and the editor/workspace); there is no right sidebar.

- **≥1200px**: full desktop layout; editor/note heading horizontal padding
  grows to 48px.
- **768-1199px**: same two-pane layout with the default 24px editor padding;
  the left sidebar stays a normal resizable pane (no icon collapse or drawer).
- **<768px**: single column. The 48px mini sidebar becomes a fixed top bar,
  the file sidebar becomes an overlay drawer opened from that bar with a
  backdrop, tabs scroll horizontally, and the editor takes the full width.
  Touch targets are enlarged (36–40px) but remain below the 44px guideline.

## 14. Accessibility

- Everything keyboard reachable; visible 2px gold focus ring.
- ARIA labels on icon-only buttons; tree uses `role="tree"`.
- Never convey meaning with color alone.
- Respect reduced motion.
- Contrast: AA minimum for all readable text.

## 15. Anti-patterns

- No light mode, no built-in theme switcher in v1 (per-vault accent and font
  customization lives in appearance settings).
- Imperial gold is the default brand accent; do not add other hard-coded brand
  accents or rainbow tags. User-chosen accents and graph group colors go
  through the existing accent/group color mechanism.
- No glassmorphism, no heavy gradients, no drop shadows on flat panels.
- No emoji as UI icons.
- No layout shifts or animations that block typing.
- No copied Obsidian assets, icons or exact color values.
