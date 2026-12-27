# Topaz Architecture

System design for Topaz v1. Companion to `docs/DESIGN.md` and `AGENTS.md`.

## 1. Goals and non-goals

Goals:

- Self-hostable in one container. Clone, `docker compose up --build`, done.
- Multiple vaults: each vault is a plain directory of markdown files.
- Drop-in compatibility with existing Obsidian vaults.
- Search and graph over vaults without a database that can drift from disk.
  Backlinks, tags, outline and live updates for external filesystem changes
  are planned for later milestones (see Roadmap).
- Single-password auth for a small group.

Non-goals (v1): multi-user accounts, collaboration, plugin runtime, light
theme/theme engine, version history, note embeds, math/LaTeX, Mermaid, mobile
app, sync service.

## 2. Stack

- **Backend**: Rust, Axum, Tokio. `tower-http` (static files, compression,
  trace), `argon2`, HMAC-SHA256 session cookies (`hmac` + `sha2`), `serde`,
  `tracing`, `thiserror` (plus `anyhow` at the binary boundary). There is no
  database and no filesystem watcher; vault reads, search and graph walk the
  filesystem on demand.
- **Frontend**: Vite, React, TypeScript, CodeMirror 6, TanStack Query,
  Zustand, d3-force, Tailwind CSS v4, Lucide.
- **Packaging**: multi-stage Dockerfile (Node build → Rust build → slim
  runtime), `compose.yml`, no registry required.

## 3. Runtime shape

One process. The Rust binary serves:

- `/api/*` JSON endpoints
- `/healthz`
- the built frontend as static files (SPA fallback to `index.html`)

```
Browser ──HTTPS──> Axum
                   ├─ static web assets
                   ├─ JSON API ──> vault services ──> filesystem
                   └─ /healthz
```

There are no long-lived background tasks. Blocking filesystem work runs in
`tokio::task::spawn_blocking`; files are read and parsed per request. Because
nothing is cached server-side, changes made outside Topaz (git, Syncthing,
vim) are visible on the next request. The only long-lived in-memory state is
the vault list and the per-IP login rate limiter.

Saves from the editor write the file atomically and return the new content
hash. Other open clients are not pushed updates; they see on-disk changes when
they refetch, reload, or reopen a note.

## 4. Vault handling

- `TOPAZ_VAULTS_DIR` contains one subdirectory per vault. Vault name = folder
  name. Vaults are scanned at startup and refreshed after creation or import.
  There is no directory watcher, so folders added externally are discovered on
  the next restart (or create/import refresh).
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
  file tree. Uploaded fonts live in `.topaz/fonts/` and deleted notes/attachments
  in `.topaz/trash/` (same hidden folder, so all stay out of the tree and graph).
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
  with kind `canvas` and are excluded from the graph. Writes are
  validated (JSON object with `nodes`/`edges` arrays, typed node/edge fields,
  size capped by `TOPAZ_MAX_UPLOAD_MB`) and stored verbatim; unknown node
  types (`group`, `link`, …) and unknown fields are preserved unchanged.
  Creation picks the first free `Untitled.canvas`, `Untitled 2.canvas`, …
  inside the target folder. Moving/renaming a note rewrites matching `file`
  references in every canvas; moving/renaming/copying/deleting a canvas uses
  the same `/notes/move`, `/notes/copy` and `/notes` delete endpoints as notes.
- Writes: temp file in the same directory, then `rename`. Optimistic
  concurrency uses a SHA-256 content hash returned to the client: stale
  `baseHash` returns `409` with the current disk content.

## 5. Search and graph (filesystem-backed)

There is no SQLite index in the current server; search and graph read the
vault directly on each request.

- **Search** (`GET /api/vaults/:vault/search`): walks markdown, canvas and
  image paths, splits the query into whitespace-separated terms, and matches
  each term case-insensitively against path/name and (for `.md` files up to
  2 MB) body content. Filename and path matches score higher than body matches;
  results include a short body snippet and a filename-match flag, sorted by
  score then path, with `limit` defaulting to 50 (max 100).
- **Graph** (`GET /api/vaults/:vault/graph`): walks the vault, parses markdown
  for wikilinks/embeds/markdown links and tags, and includes attachments and
  unresolved link targets as graph nodes. `.canvas` files and `.topaz/` are
  excluded. The client hides tags, attachments and unresolved nodes by default
  through its filters.
- **Titles**: first `# ` heading, else the filename stem. YAML frontmatter is
  preserved in files and split off before title extraction; frontmatter
  `title` is not used yet.
- **Link resolution** (Obsidian rules): `[[Note]]` tries exact path/stem,
  then relative to the source, then unique suffix/basename;
  `[[folder/Note]]`, `[[Note#Heading]]` and `[[Note|alias]]` are supported.
  Unresolved links are kept in graph data as `unresolved` nodes and render
  dashed in `NotePreview` (canvas note cards); the live editor renders all
  wikilinks with the same style.
- **Rename behavior**: when the vault's `files.updateLinks` setting is on
  (default), the client sends `updateLinks: true` with the move and the API
  rewrites `[[wikilinks]]`/`![[embeds]]` pointing at the old path across the
  vault (preserving `#heading`/`|alias` suffixes, skipping fenced/inline code).
  Folder renames stay within the same parent; with `updateLinks: true` every
  link and canvas file reference to files inside the folder is rewritten, and
  open tabs and bookmarks for nested paths are remapped client-side.
- **Inline title**: when `editor.inlineTitle` is on (default), the editor shows
  an editable title field and keeps the first H1 in sync; creating/moving/
  copying normalizes the heading to match the filename. With `inlineTitle` off,
  notes carry no forced H1: creating/moving/copying does not normalize a
  heading into the file, and titles come from filenames.
- **Deleting**: notes and attachments take `?mode=trash` (move to
  `.topaz/trash/`, collisions suffixed) or `mode=permanent`. The API defaults
  to `permanent`; the UI defaults to `trash` via `files.deleteMode`.

## 6. API surface

All JSON. Auth via signed session cookie. Paths are passed as query params to
avoid slash-encoding pain. Every mutating request (`POST`/`PUT`/`PATCH`/
`DELETE`) must include `X-Topaz-Request: 1`; all routes except the auth
endpoints and `/healthz` also require a valid session cookie.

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
POST   /api/vaults/:vault/notes/move { path, targetPath, content?, updateLinks? }
POST   /api/vaults/:vault/notes/copy { path, targetPath }
POST   /api/vaults/:vault/folders         { path }
POST   /api/vaults/:vault/folders/rename  { path, targetPath, updateLinks? }
POST   /api/vaults/:vault/canvases  { path? }              (folder or exact .canvas)
GET    /api/vaults/:vault/canvases  ?path=                 (content + hash + mtime)
PUT    /api/vaults/:vault/canvases  { path, content, baseHash }
GET    /api/vaults/:vault/settings
PUT    /api/vaults/:vault/settings
POST   /api/vaults/:vault/settings/fonts        (multipart font upload)
GET    /api/vaults/:vault/settings/fonts/*file
DELETE /api/vaults/:vault/settings/fonts/*file

GET    /api/vaults/:vault/search    ?q=&limit=
GET    /api/vaults/:vault/graph
GET    /api/vaults/:vault/graph/settings
PUT    /api/vaults/:vault/graph/settings
GET    /api/vaults/:vault/attachments/*path
POST   /api/vaults/:vault/attachments      (multipart image)
DELETE /api/vaults/:vault/attachments      ?path=&mode=trash|permanent

GET    /healthz
```

`PUT` on notes and canvases returns `409 Conflict` with the current disk
content when `baseHash` does not match. Canvas writes return `400` for invalid
JSON shapes and leave the file untouched; `POST /canvases` returns the actual
created path (`201`, or `409` when an exact `.canvas` path already exists).
There are no Server-Sent Events or push channels.

## 7. Auth and security

- Single password. `TOPAZ_PASSWORD` (hashed at boot with Argon2id) or
  `TOPAZ_PASSWORD_HASH` (PHC string); one of them is required.
- Session: signed HMAC-SHA256 token in an HttpOnly, SameSite=Lax cookie with a
  30-day expiry, keyed by `TOPAZ_SESSION_SECRET` (required, at least 16
  characters). `Secure` flag when `TOPAZ_SECURE_COOKIES=true` (set behind
  HTTPS).
- Login is rate limited per IP (5 attempts/minute) and errors are generic.
- Mutating requests require an `X-Topaz-Request: 1` custom header as a CSRF
  guard; auth-protected routes also require the session cookie. SameSite=Lax
  is the second layer.
- The app is intended for private networks or behind a reverse proxy/VPN.
  Document that clearly in the README.

## 8. Frontend architecture

- Routes: `/login`, `/`, `/v/:vaultId`, `/v/:vaultId/n/<path>`,
  `/v/:vaultId/canvas/<path>`, `/v/:vaultId/graph`. Settings is a modal
  (`SettingsDialog`), not a route. Tabs are component state in `Workspace`;
  they are not persisted across reloads. The URL tracks the active
  note/canvas/graph for deep links. Tabs have three kinds: note, canvas and
  graph; canvas tab titles are the filename stem.
- Server state: TanStack Query (file tree, notes, canvases, graph + graph
  settings, search, vault settings/fonts). Mutations manually invalidate or
  update the relevant query keys; there is no SSE/WebSocket channel.
- Persistent client state: Zustand for left sidebar open/width per vault
  (`store.ts`) and bookmarks (`bookmarks.ts`), both in `localStorage`; plus
  last-opened vault/note, canvas viewport per vault/path, and note drafts in
  `localStorage`. Dialog state, open tabs, quick-switcher state and graph
  filters are component state.
- Editor: `useCodeMirror` hook; extensions for markdown (GFM), live-preview
  decorations/widgets, history, keymap, search, theme. There is no autocomplete
  extension. Autosave: debounce 600ms after the last change, `PUT` with
  `baseHash`. On 409 show a conflict banner: keep mine / reload theirs / save
  as copy. The optional inline title field is separate from the CodeMirror body
  and composed into the note content.
- File tree: ordinary React list (no virtualization). Files dragged from the
  OS can be dropped on the sidebar tree: the row under the cursor picks the
  destination folder (a folder row, or a note's parent folder; the tree
  background means the vault root). Markdown files are created as notes and
  images uploaded as attachments through the existing endpoints; dropped
  folders are walked recursively, and unsupported or conflicting files are
  reported in the tree instead of being stored. Context menus support rename,
  delete, move/copy and folder-scoped creation; `F2` renames inline.
- Graph: canvas + d3-force simulation on the main thread. Global graph only;
  there is no local graph panel or right sidebar. Settings live in a floating
  panel inside the graph view and persist to `.topaz/graph.json`.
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
| `TOPAZ_DATA_DIR` | `/data` | Persistent app data dir (created at startup; currently unused by the server) |
| `TOPAZ_PASSWORD` | – | Plain password, hashed at boot |
| `TOPAZ_PASSWORD_HASH` | – | Argon2id PHC hash (wins over plain) |
| `TOPAZ_SESSION_SECRET` | – | Cookie signing key, at least 16 chars (required) |
| `TOPAZ_SECURE_COOKIES` | `false` | Set `Secure` on cookies behind HTTPS |
| `TOPAZ_MAX_UPLOAD_MB` | `10` | Vault import, attachment, canvas save and font upload limit |
| `TOPAZ_STATIC_DIR` | `../web/dist` | Built frontend directory (`/app/web` in Docker) |
| `TOPAZ_LOG` | `info` | `tracing` filter |

## 10. Docker packaging

No registry needed. The repo ships a Dockerfile; users build locally.

```yaml
# compose.yml
services:
  topaz:
    build: .
    ports:
      - "${TOPAZ_PORT:-8080}:${TOPAZ_PORT:-8080}"
    environment:
      TOPAZ_PORT: ${TOPAZ_PORT:-8080}
      TOPAZ_PASSWORD: ${TOPAZ_PASSWORD:?set TOPAZ_PASSWORD in .env}
      TOPAZ_PASSWORD_HASH: ${TOPAZ_PASSWORD_HASH:-}
      TOPAZ_SESSION_SECRET: ${TOPAZ_SESSION_SECRET:?set TOPAZ_SESSION_SECRET in .env}
      TOPAZ_SECURE_COOKIES: ${TOPAZ_SECURE_COOKIES:-false}
      TOPAZ_MAX_UPLOAD_MB: ${TOPAZ_MAX_UPLOAD_MB:-10}
      TOPAZ_LOG: ${TOPAZ_LOG:-info}
    volumes:
      - type: bind
        source: ./vaults
        target: /vaults
        bind:
          create_host_path: false
      - topaz-data:/data
    restart: unless-stopped

volumes:
  topaz-data:
```

Dockerfile: `node:22-alpine` builds `web/` → `rust:1-bookworm` builds
`server/` → `debian:bookworm-slim` runtime with a non-root user (UID/GID
1000:1000), the binary and the static assets. There is no system SQLite
dependency. Document UID/GID matching for bind-mounted vaults
(`user: "${UID}:${GID}"` or chown). `compose.yml` refuses to start if
`./vaults` does not exist (`create_host_path: false`). A prebuilt image on
GHCR can be added later; `build: .` stays the default.

## 11. Testing

- **Rust unit**: path guard (traversal, symlinks), link resolution and
  wikilink rewriting, markdown title/heading extraction, canvas validation,
  graph building, settings normalization.
- **Rust integration**: spin the Axum app against a temp vault directory via
  `tower::ServiceExt::oneshot`; cover auth/login/session/guards, rate limiting,
  file tree, note CRUD + conflict 409, folder/move/copy/update-links, vault
  creation/import, attachments, settings/fonts, graph, graph settings, trash
  deletion, inline-title behavior, canvas CRUD/validation/round-trips, and
  search.
- **Web**: Vitest for stores/utils/editor helpers and canvas geometry/types
  (`web/src/canvas/geometry.test.ts`, `types.test.ts`); component tests cover
  login, sidebar, ribbon, file tree + canvas creation, vault dialogs, vault
  search dialog, settings dialog, graph settings panel, attachment preview,
  note preview and canvas interactions (`web/src/canvas/CanvasView.test.tsx`).
  There are no palette/command-palette or tab tests because those components
  do not exist yet.
- **E2E (later)**: Playwright: login → open note → edit → autosave → search →
  graph.
- **CI**: the checks are `cargo fmt --check`, `cargo clippy --all-targets --
  -D warnings`, `cargo test`, and `npm run lint && npm test && npm run build`
  (no workflow file is checked in yet).

## 12. Roadmap

Current state and remaining work:

- **M0 Skeleton — done**: repo scaffolding, config, auth, static serving, vault
  list, file tree, open/save with markdown editing, import/create.
- **M1 Index — not started**: watcher, indexer/SQLite (if needed), FTS search,
  tags, backlinks, outline, SSE live updates. Search currently scans the
  filesystem on demand; graph is computed per request; there is no `/tags`,
  `/backlinks` or `/outgoing` endpoint.
- **M2 Editor — partially done**: live preview, properties, callouts,
  checkboxes, image embeds, tables, tags, wikilinks are in place. Reading/
  Source modes, wikilink/tag autocomplete and math/Mermaid remain.
- **M3 Workspace — partially done**: tabs, quick switcher, vault switcher,
  settings modal, shortcuts and bookmarks are in place. Command palette and
  tab-state persistence remain.
- **M4 Graph — partially done**: global graph tab with settings panel is in
  place. Local graph panel and right sidebar remain.
- **Canvas — done**: Obsidian-compatible `.canvas` files, sidebar creation
  menus, canvas tabs, text/note/image cards, edges, colors, drag/paste/OS-drop
  spawning, broken-card and unknown-node placeholders, per-card font size.
- **M5 Polish — mostly done**: responsive pass (mobile drawer), conflict UI,
  drag-drop moves, attachments, empty states, trash. Autocomplete and some
  keyboard shortcuts remain.
- **M6 Packaging — done**: Dockerfile, compose, env docs, check commands.

## 13. Open decisions

- **Resolved:** tabs are local component state and the active note/canvas/
  graph is encoded in the URL.
- **Resolved:** link rewriting is controlled by the per-vault
  `files.updateLinks` setting (default on).
- **Resolved:** table rendering is implemented in live preview and canvas
  note previews.
- **Open:** whether to add a SQLite/FTS index and filesystem watcher (M1), and
  how SSE invalidation should work if it lands.
- **Open:** command palette vs. the current quick switcher; local graph/right
  sidebar layout; reading/source modes; wikilink/tag autocomplete.
