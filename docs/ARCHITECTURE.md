# Topaz Architecture

System design for Topaz v1. Companion to `docs/DESIGN.md` and `AGENTS.md`.

## 1. Goals and non-goals

Goals:

- Self-hostable in one container. Clone, `docker compose up --build`, done.
- Multiple vaults: each vault is a plain directory of markdown files.
- Drop-in compatibility with existing Obsidian vaults.
- Fast local search, backlinks, tags, outline and graph over large vaults.
- Live updates when files change on disk (git, Syncthing, vim).
- Single-password auth for a small group.

Non-goals (v1): multi-user accounts, collaboration, plugin runtime, themes,
version history, note embeds, math, tables rendering, mobile app, sync service.

## 2. Stack

- **Backend**: Rust, Axum, Tokio. `rusqlite` (bundled SQLite), `notify` +
  debouncer, `tower-http` (static files, compression, trace), `argon2`,
  signed cookies, `serde`, `tracing`, `thiserror`.
- **Frontend**: Vite, React, TypeScript, CodeMirror 6, TanStack Query,
  Zustand, d3-force, Tailwind CSS v4, Lucide.
- **Packaging**: multi-stage Dockerfile (Node build → Rust build → slim
  runtime), `compose.yml`, no registry required.

## 3. Runtime shape

One process. The Rust binary serves:

- `/api/*` JSON endpoints
- `/api/events` Server-Sent Events stream
- `/healthz`
- the built frontend as static files (SPA fallback to `index.html`)

```
Browser ──HTTPS──> Axum
                   ├─ static web assets
                   ├─ JSON API ──> vault services ──> filesystem
                   │                   └────────────> SQLite index
                   └─ SSE events <── broadcast channel <── file watcher
                                                          └─ indexer
```

Two long-lived background tasks:

1. **Watcher**: `notify` on every vault root, debounced (~300ms), sends
   changed paths to the indexer queue.
2. **Indexer**: consumes paths, re-parses markdown, updates SQLite, broadcasts
   `note:*` events.

Saves from the editor go through the same path: the API writes the file
atomically, then the watcher/indexer updates the index, then the SSE event
tells all open clients (the saving client skips its own echo via a client id).

## 4. Vault handling

- `TOPAZ_VAULTS_DIR` contains one subdirectory per vault. Vault name = folder
  name. Vaults are registered at startup, on directory changes, and when
  created or imported through the API.
- Vault creation from the UI: `POST /api/vaults` creates an empty folder under
  `TOPAZ_VAULTS_DIR` after validating the name. `POST /api/vaults/import`
  copies a folder uploaded as multipart form data (`name`, plus `path`/`file`
  pairs), validates every relative path with the path guard, writes into a
  hidden staging folder, and renames it into place only when complete. The
  create-vault dialog optionally accepts a dropped or selected folder, `.zip`
  export (extracted client-side, e.g. an Obsidian vault export) or loose files
  and sends it through the import endpoint. Both endpoints reject existing
  names with `409`; imports are capped by `TOPAZ_MAX_UPLOAD_MB`. The filesystem
  remains the source of truth.
- Every vault gets a hidden `.topaz/` metadata folder. It contains
  `graph.json` (graph view settings) and `settings.json` (per-vault UI
  settings: mini sidebar toggle, accent color, editor font/size, inline-title/
  spellcheck/line-length, startup/focus/link/delete behaviour, plus uploaded custom
  fonts), created with defaults when missing and never exposed through the
  file tree. Uploaded fonts live in `.topaz/fonts/` and deleted notes in
  `.topaz/trash/` (same hidden folder, so both stay out of the tree/index).
- All paths are relative, unix-style, inside a vault.
- **Path guard**: reject absolute paths, `..`, NUL bytes; canonicalize the
  parent and verify `starts_with(canonical_vault_root)`; never follow a symlink
  out of the vault.
- Notes are `.md` only. Attachments are images only in v1:
  `png, jpg, jpeg, gif, webp, avif`, served with
  `X-Content-Type-Options: nosniff` and a strict content type. SVG is rejected
  (XSS risk). Uploads capped at `TOPAZ_MAX_UPLOAD_MB` (default 10).
- Canvases are `.canvas` files stored in the vault as Obsidian-compatible
  `{ "nodes": [...], "edges": [...] }` JSON. They are listed in the file tree
  with kind `canvas` and are never indexed into SQLite/FTS/graph. Writes are
  validated (JSON object with `nodes`/`edges` arrays, typed node/edge fields,
  size capped by `TOPAZ_MAX_UPLOAD_MB`) and stored verbatim; unknown node
  types (`group`, `link`, …) and unknown fields are preserved unchanged.
  Creation picks the first free `Untitled.canvas`, `Untitled 2.canvas`, …
  inside the target folder. Moving/renaming a note rewrites matching `file`
  references in every canvas; moving/renaming/copying/deleting a canvas uses
  the same `/notes/move`, `/notes/copy` and `/notes` delete endpoints as notes.
- Writes: temp file in the same directory, then `rename`. Preserve mtime-based
  conflict detection via a content hash returned to the client.

## 5. Index (SQLite)

The index is disposable. On startup, if the schema version is unknown or the
vault is new, the indexer walks the whole vault. `PRAGMA journal_mode=WAL`.

```sql
CREATE TABLE vaults (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  path TEXT NOT NULL
);

CREATE TABLE notes (
  id          INTEGER PRIMARY KEY,
  vault_id    INTEGER NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
  path        TEXT NOT NULL,          -- relative, unix separators
  title       TEXT NOT NULL,
  mtime       INTEGER NOT NULL,
  size        INTEGER NOT NULL,
  hash        TEXT NOT NULL,         -- content hash for conflict detection
  frontmatter TEXT,                  -- JSON
  UNIQUE (vault_id, path)
);

CREATE TABLE links (
  id             INTEGER PRIMARY KEY,
  vault_id       INTEGER NOT NULL,
  source_note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  target_path    TEXT,               -- resolved relative path, if any
  target_note_id INTEGER,            -- NULL when unresolved
  kind           TEXT NOT NULL       -- 'wikilink' | 'markdown' | 'embed'
);
CREATE INDEX links_target ON links (vault_id, target_note_id);

CREATE TABLE tags (
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  tag     TEXT NOT NULL,
  PRIMARY KEY (tag, note_id)
);

CREATE TABLE headings (
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  level   INTEGER NOT NULL,
  text    TEXT NOT NULL,
  line    INTEGER NOT NULL
);

CREATE VIRTUAL TABLE notes_fts USING fts5(
  title, body,
  tokenize = 'unicode61 remove_diacritics 2'
);
```

Frontmatter is parsed as YAML into JSON. Note files keep frontmatter (if any)
at the top followed by an H1 that matches the filename stem; `title` comes from
frontmatter `title`, else the first H1, else the file stem.

Link resolution (Obsidian rules): `[[Note]]` → exact path, then relative to
the source, then unique basename match; `[[folder/Note]]`, `[[Note#Heading]]`
and `[[Note|alias]]` are supported. Unresolved links are kept so the UI can
show them as dashed links.

Rename behavior: when the vault's `files.updateLinks` setting is on, the
client sends `updateLinks: true` with the move and the API rewrites
`[[wikilinks]]`/`![[embeds]]` pointing at the old path across the vault
(preserving `#heading`/`|alias` suffixes, skipping fenced/inline code).
Folder renames stay within the same parent; with `updateLinks: true` every
link and canvas file reference to files inside the folder is rewritten, and
open tabs and bookmarks for nested paths are remapped client-side.
With `editor.inlineTitle` off, notes carry no forced H1: creating/moving/
copying does not normalize a heading into the file. Deleting takes
`?mode=trash` (move to `.topaz/trash/`, collisions suffixed) or
`mode=permanent` (default for back-compat).

## 6. API surface

All JSON. Auth via signed session cookie. Paths are passed as query params to
avoid slash-encoding pain.

```
POST   /api/auth/login              { password }
POST   /api/auth/logout
GET    /api/auth/session

GET    /api/vaults
POST   /api/vaults                  { name }
POST   /api/vaults/import           (multipart folder upload)
GET    /api/vaults/:vault/files     ?path=          (children of a folder)
GET    /api/vaults/:vault/notes     ?path=          (content + hash + mtime)
PUT    /api/vaults/:vault/notes     { path, content, baseHash }
POST   /api/vaults/:vault/notes     { path, content? }
DELETE /api/vaults/:vault/notes     ?path=&mode=trash|permanent
POST   /api/vaults/:vault/folders         { path }
POST   /api/vaults/:vault/folders/rename  { path, targetPath, updateLinks? }
POST   /api/vaults/:vault/move      { from, to, updateLinks? }
POST   /api/vaults/:vault/canvases  { path }               (folder or exact .canvas)
GET    /api/vaults/:vault/canvases  ?path=                 (content + hash + mtime)
PUT    /api/vaults/:vault/canvases  { path, content, baseHash }
GET    /api/vaults/:vault/settings
PUT    /api/vaults/:vault/settings
POST   /api/vaults/:vault/settings/fonts        (multipart font upload)
GET    /api/vaults/:vault/settings/fonts/*file
DELETE /api/vaults/:vault/settings/fonts/*file

GET    /api/vaults/:vault/search    ?q=&limit=
GET    /api/vaults/:vault/tags
GET    /api/vaults/:vault/notes/backlinks ?path=
GET    /api/vaults/:vault/notes/outgoing  ?path=
GET    /api/vaults/:vault/graph
GET    /api/vaults/:vault/graph/settings
PUT    /api/vaults/:vault/graph/settings
GET    /api/vaults/:vault/attachments/*path
POST   /api/vaults/:vault/attachments      (multipart image)
DELETE /api/vaults/:vault/attachments      ?path=&mode=trash|permanent

GET    /api/events                 (SSE)
GET    /healthz
```

`PUT` returns `409 Conflict` with the current disk content when `baseHash`
does not match (notes and canvases share this contract). Canvas writes return
`400` for invalid JSON shapes and leave the file untouched; `POST` returns the
actual created path (and `409` when an exact `.canvas` path already exists).
Events: `note:created`, `note:updated`, `note:deleted`, `note:moved`,
`canvas:updated`, `index:progress`, each with `{ vault, path, originClientId }`.

## 7. Auth and security

- Single password. `TOPAZ_PASSWORD` (hashed at boot with Argon2id) or
  `TOPAZ_PASSWORD_HASH` (PHC string).
- Session: signed, HttpOnly, SameSite=Lax cookie with an expiry, keyed by
  `TOPAZ_SESSION_SECRET`. `Secure` flag when `TOPAZ_SECURE_COOKIES=true`
  (set behind HTTPS).
- Login is rate limited (per IP, e.g. 5 attempts/minute) and errors are generic.
- Mutating requests require the session cookie; SameSite=Lax plus a
  `X-Topaz-Request: 1` custom header guards against simple CSRF.
- The app is intended for private networks or behind a reverse proxy/VPN.
  Document that clearly in the README.

## 8. Frontend architecture

- Routes: `/login`, `/`, `/v/:vaultId`, `/v/:vaultId/n/<path>`,
  `/v/:vaultId/canvas/<path>`, `/v/:vaultId/graph`, `/settings`. Tabs
  themselves persist in `localStorage` per vault; the URL tracks the active
  note/canvas for deep links. Tabs have three kinds: note, canvas and graph;
  canvas tab titles are the filename stem.
- Server state: TanStack Query (tree, note, backlinks, graph, search, tags),
  invalidated by SSE events.
- UI state: Zustand (tabs, sidebar widths/visibility, palette open, active
  vault, graph filters).
- Editor: `useCodeMirror` hook; extensions for markdown, live-preview
  decorations, wikilink/tag autocomplete, keymap, history, search, theme.
  Autosave: debounce 600ms after the last change, `PUT` with `baseHash`. On
  409 show a conflict banner: keep mine / reload theirs / save as copy.
- File tree: virtualized once vaults grow large. Files dragged from the OS
  can be dropped on the sidebar tree: the row under the cursor picks the
  destination folder (a folder row, or a note's parent folder; the tree
  background means the vault root). Markdown files are created as notes and
  images uploaded as attachments through the existing endpoints; dropped
  folders are walked recursively, and unsupported or conflicting files are
  reported in the tree instead of being stored.
- Graph: canvas + d3-force simulation in a web worker if it ever janks.
- Canvas: `web/src/canvas/` isolates canvas logic (mirroring the editor
  module): `CanvasView.tsx` (viewport, layers, toolbars, autosave, spawning,
  pan/zoom, drop/paste), `CanvasCard.tsx` (text/note/image/broken/placeholder
  cards), `CanvasEdges.tsx` (SVG curves, arrowheads, labels, hit paths),
  `CardToolbar.tsx` + `ColorPicker.tsx` (floating card toolbar, presets and
  expandable HSV picker), `CanvasPicker.tsx` (note/picture picker in modal and
  drag-anchored modes), `geometry.ts` (screen↔world transforms, bezier curve
  math, fit view, resize/aspect math, unit-tested),
  `spawn.ts` (card factory defaults, ids, cascade placement) and `types.ts`
  (document model, lossless parse/serialize, per-card `fontSize` helper).
  Cards are DOM nodes in one transformed world div
  (so text editing, markdown previews, links, scrolling and image cards work);
  edges are an SVG layer inside the same world div, under the cards. Server
  state lives in TanStack Query under `['canvas', vault, path]`; UI state is
  component state. Autosave debounces ~600ms after a structural change and
  PUTs with `baseHash`, saving on pointer-up during drags/resizes. Viewport
  pan/zoom (10%–200%, wheel zooms at cursor) persists per client in
  `localStorage` keyed by vault + canvas path. Read-only card previews and
  note cards use `NotePreview` (React-rendered markdown subset with clickable
  wikilinks/links and resolved image embeds). Text-card editing is a plain
  `<textarea>` (decided in prototype).

## 9. Configuration

| Env var | Default | Meaning |
| ------- | ------- | ------- |
| `TOPAZ_HOST` | `0.0.0.0` | Bind address |
| `TOPAZ_PORT` | `8080` | Port |
| `TOPAZ_VAULTS_DIR` | `/vaults` | Folder containing one subfolder per vault |
| `TOPAZ_DATA_DIR` | `/data` | SQLite index and app state |
| `TOPAZ_PASSWORD` | – | Plain password, hashed at boot |
| `TOPAZ_PASSWORD_HASH` | – | Argon2id PHC hash (wins over plain) |
| `TOPAZ_SESSION_SECRET` | – | Cookie signing key (required in production) |
| `TOPAZ_SECURE_COOKIES` | `false` | Set `Secure` on cookies behind HTTPS |
| `TOPAZ_MAX_UPLOAD_MB` | `10` | Vault import and image upload limit |
| `TOPAZ_LOG` | `info` | `tracing` filter |

## 10. Docker packaging

No registry needed. The repo ships a Dockerfile; users build locally.

```yaml
# compose.yml
services:
  topaz:
    build: .
    ports:
      - "8080:8080"
    environment:
      TOPAZ_PASSWORD: ${TOPAZ_PASSWORD}
      TOPAZ_SESSION_SECRET: ${TOPAZ_SESSION_SECRET}
    volumes:
      - ./vaults:/vaults
      - topaz-data:/data
    restart: unless-stopped

volumes:
  topaz-data:
```

Dockerfile: `node:22-alpine` builds `web/` → `rust:1-bookworm` builds
`server/` → `debian:bookworm-slim` runtime with a non-root user, the binary and
the static assets. `rusqlite` bundled means no system SQLite dependency.
Document UID/GID matching for bind-mounted vaults (`user: "${UID}:${GID}"` or
chown). A prebuilt image on GHCR can be added later; `build: .` stays the
default.

## 11. Testing

- **Rust unit**: path guard (traversal, symlinks), link resolution,
  markdown extraction, frontmatter.
- **Rust integration**: spin the Axum app against a temp vault directory via
  `tower::ServiceExt::oneshot`; cover auth, CRUD, search, backlinks, conflict
  409.
- **Web**: Vitest for stores/utils/editor helpers and canvas geometry
  (`web/src/canvas/geometry.test.ts`); component tests for the tree, palette,
  tabs, note preview and canvas interactions (`web/src/canvas/CanvasView.test.tsx`).
- **Canvas backend**: integration tests cover path guards, create/get/put,
  409 stale hashes, invalid shapes → 400, unknown-node/field round-trips,
  rename propagation into canvases, canvas move/copy/delete, and graph
  exclusion.
- **E2E (later)**: Playwright: login → open note → edit → autosave → search →
  graph.
- **CI**: fmt, clippy, tests, web lint/test/build, docker build.

## 12. Roadmap

Each milestone should be shippable.

- **M0 Skeleton**: repo scaffolding, config, auth, static serving, vault list,
  file tree, open/save with a plain markdown editor.
- **M1 Index**: watcher, indexer, FTS search, tags, backlinks, outline, SSE
  live updates.
- **M2 Editor**: live preview, reading mode, wikilink/tag autocomplete,
  properties, callouts, checkboxes, image embeds.
- **M3 Workspace**: tabs, command palette, quick switcher, vault switcher,
  settings modal, shortcuts.
- **M4 Graph**: global graph tab + local graph panel.
- **Canvas**: Obsidian-compatible `.canvas` files, sidebar creation menus,
  canvas tabs, text/note/image cards, edges, colors, drag/paste/OS-drop
  spawning, broken-card and unknown-node placeholders.
- **M5 Polish**: responsive pass, conflict UI, drag-drop moves, attachments,
  empty states.
- **M6 Packaging**: Dockerfile, compose, CI, release docs.

## 13. Open decisions

- Should tabs be encoded in the URL or stay local-only (current plan: local,
  active note in URL)?
- Offer link rewriting on rename by default, or ask every time?
- Table rendering in live preview: v1 stretch or v2?
