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
  integrated topbar tab, command palette); change the skin and details.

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
| Left sidebar       | 260px default, 200-400px resizable |
| Topbar / tab height| 38px, with the active tab merging into the editor |
| Note toolbar       | 44px |
| Sidebar footer     | 38px |
| Editor max width   | 760px content column (readable line length on by default) |
| Editor padding     | 24px horizontal on narrow, 48px on wide |

Sidebars are collapsible and resizable; widths persist per vault in
`localStorage`.

## 4. Color tokens

Dark only. Cool graphite surfaces, a grey sidebar, a cold near-black editor, and a gold accent.

```css
:root {
  /* Surfaces: cool graphite, grey sidebar, darker editor */
  --bg-app:        #141619;
  --bg-surface:    #27292d;   /* grey sidebar, panels */
  --bg-editor:     #1a1c1f;   /* cold near-black editor */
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

- Gold is used for: gem mark, active tree row bar, focus ring, primary
  buttons, wikilinks, selection tint, checkbox checked state.
- Never fill large areas with gold. Max one gold element per region.
- Red/green only for errors/success states.
- All text meets WCAG AA on its surface; `--text-muted` is for metadata only.

## 5. Typography

```css
--font-ui:      "Inter", system-ui, sans-serif;
--font-content: "Inter", system-ui, sans-serif;
--font-mono:    "JetBrains Mono", ui-monospace, monospace;
```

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

Headings use `letter-spacing: -0.01em`. UI text never goes below 11px.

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
- **Callouts**: tinted box with a 2px left bar. Types: note/tip (gold),
  warning (gold, stronger), danger (red), success (green), quote (neutral).
- **Command palette**: centered floating modal, 560px wide, fuzzy results,
  gold highlight on matched characters, `kbd` hints on the right.
- **Context menus**: `--bg-elevated`, 8px radius, 6px padding, 28px rows.
- **Toasts**: bottom-right, 4s, status colors only.
- **Note toolbar**: 44px row above the editor with history arrows, note title,
  muted 11px save state and word count, and a `⋯` actions menu.
- **Empty states**: gem mark, one short line, one primary action.

## 8. Editor experience

Every note's heading is a level-one markdown heading matching its filename stem.
Editing the heading renames the file; renaming or moving the file updates the
heading. Existing notes reconcile on open, preserving the body and any leading
YAML frontmatter.

Modes per tab: **Live Preview** (default), **Source**, **Reading**.
`Ctrl/Cmd+E` toggles Reading; the tab menu switches between edit modes.

Live preview behaviors (CodeMirror 6 decorations):

| Markdown | Rendered when cursor is elsewhere |
| -------- | -------------------------------- |
| `# Heading` | Styled heading, `#` hidden |
| `**bold**`, `*italic*`, `~~strike~~`, `==mark==` | Styled, markers hidden |
| `` `code` `` | Mono pill |
| Fenced code block | Syntax highlighted, language label |
| Lists / task lists | Real bullets, clickable gold checkboxes |
| `> quote` | Muted text with gold left bar |
| `> [!note] Callout` | Callout box |
| `[[wikilink]]` | Gold pill; unresolved links dashed/muted |
| `![[image.png]]` / `![](path)` | Inline image, click to zoom |
| `#tag` | Subtle pill |
| `[text](url)` | Underlined text, external opens new tab |
| `---` | Hairline rule |
| Frontmatter | Properties table widget at the top of the note |

Not in v1: table rendering, math/LaTeX, note embeds, Mermaid. Keep the source
visible for those.

## 9. Graph view

- **Global graph** opens as a workspace tab.
- **Local graph** is a right-sidebar panel for the active note (depth 1-2).
- Canvas + d3-force. Nodes sized 4-14px by degree. Active note is gold;
  neighbors get a gold ring; the rest are cool gray. Edges are 1px at 25%
  opacity. Labels appear on hover or zoom > 1.2.
- Interactions: hover highlights neighbors and dims the rest, click opens the
  note in a tab, drag moves nodes, scroll zooms, background pans.
- Empty state: "no links yet".

## 10. Interaction map

| Shortcut | Action |
| -------- | ------ |
| `Ctrl/Cmd+P` | Command palette |
| `Ctrl/Cmd+O` | Quick switcher |
| `Ctrl/Cmd+N` | New note |
| `Ctrl/Cmd+W` | Close tab |
| `Ctrl/Cmd+S` | Flush save (autosave still runs) |
| `Ctrl/Cmd+E` | Toggle reading mode |
| `Ctrl/Cmd+F` | Search in note |
| `Ctrl/Cmd+Shift+F` | Global search |
| `Ctrl/Cmd+K` | Insert link |
| `Ctrl/Cmd+B` | Toggle left sidebar |
| `Ctrl/Cmd+G` | Toggle global graph |
| `Ctrl/Cmd+Alt+B` | Toggle right sidebar |
| `Ctrl/Cmd+,` | Settings |
| `Alt+←/→` | Navigate note history |

Other behaviors: drag-and-drop to move files, right-click context menus
everywhere, `[[` and `#` autocomplete, tab completion in the quick switcher.

## 11. Obsidian parity

Keep: sidebar + editor layout, file tree, topbar tabs, command palette, quick
switcher, live preview + reading mode, wikilinks, tags, backlinks, outline,
graph, callouts, properties, drag-drop, context menus, settings modal.

Change: cool graphite + grey sidebar + imperial gold instead of purple;
integrated topbar tab; compact centered quick actions; gem branding; own graph
styling.

Drop from v1: community plugins/themes, canvas, publish/sync services,
multi-window, workspaces, mobile app, WYSIWYG beyond live preview.

## 12. Responsive behavior

Desktop-first, but usable everywhere.

- **≥1200px**: full three-pane layout.
- **768-1199px**: right sidebar becomes an overlay drawer; left sidebar
  collapses to icons or a drawer.
- **<768px**: single column. The sidebar becomes a drawer opened from the
  topbar, tabs scroll horizontally, and the editor takes the full width. Touch
  targets ≥44px.

## 13. Accessibility

- Everything keyboard reachable; visible 2px gold focus ring.
- ARIA labels on icon-only buttons; tree uses `role="tree"`.
- Never convey meaning with color alone.
- Respect reduced motion.
- Contrast: AA minimum for all readable text.

## 14. Anti-patterns

- No light mode, no theme switcher in v1.
- No purple/blue brand accents, no rainbow tags.
- No glassmorphism, no heavy gradients, no drop shadows on flat panels.
- No emoji as UI icons.
- No layout shifts or animations that block typing.
- No copied Obsidian assets, icons or exact color values.
