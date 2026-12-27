# AGENTS.md

Instructions for coding agents working in this repository. Read this file first,
then `docs/ARCHITECTURE.md` (system design) and `docs/DESIGN.md` (UI/UX rules)
before changing anything.

## What Topaz is

Topaz is a self-hostable, markdown-first note-taking web app: a sleek,
Obsidian-inspired second brain that runs on your own server.

- Vaults are plain folders of `.md` files. An existing Obsidian vault must open
  unmodified: wikilinks, frontmatter, callouts, tags, attachments.
- One Rust server (Axum) serves the built React frontend and the JSON API.
  One container, one process.
- Single-password auth for one person or a few friends. Not a multi-tenant
  product, not made for teams.
- Dark-only UI with an imperial-gold default topaz accent (per-vault accent
  and font customization lives in appearance settings).
- The filesystem is the source of truth; there is no database in v1 — search
  and graph scan the vault on demand.
- Licensed AGPL-3.0. Everything here is original code.

## Non-negotiables

1. **The filesystem is the source of truth.** Never store note content
   anywhere else. Any future index/cache (e.g. SQLite) must be disposable and
   rebuildable by scanning the vault.
2. **Obsidian compatibility.** Do not invent a custom note format. Parse
   `[[wikilinks]]`, `![[embeds]]`, `#tags`, YAML frontmatter and `> [!note]`
   callouts the way Obsidian does.
3. **No path traversal.** Every user-supplied path goes through the vault path
   guard (`canonicalize` + `starts_with(vault_root)`). Never follow symlinks out
   of a vault.
4. **Dark only.** No light theme, no theme engine, no plugin runtime in v1.
5. **One accent.** Imperial gold is the default brand accent; appearance
   settings may override the accent per vault. Red/green exist only as semantic
   status colors (error/success). Do not introduce other hard-coded accents or
   rainbow tags.
6. **Single container.** `docker compose up --build` must produce a working
   instance with a mounted vault directory and a data volume.

## Stack

| Layer    | Choice |
| -------- | ------ |
| Backend  | Rust, Axum, Tokio |
| Index    | None yet — search and graph walk the filesystem on demand |
| Frontend | React + TypeScript + Vite |
| Editor   | CodeMirror 6 |
| Graph    | d3-force on canvas |
| Styling  | Tailwind CSS v4 with tokens in `web/src/styles/tokens.css` |
| Icons    | Lucide |
| Deploy   | Multi-stage Dockerfile + `compose.yml` |

## Repo layout

```
topaz/
├── AGENTS.md
├── README.md
├── LICENSE                  # AGPL-3.0
├── Dockerfile
├── compose.yml
├── .env.example
├── docs/
│   ├── ARCHITECTURE.md
│   └── DESIGN.md
├── server/                  # Rust crate
│   ├── Cargo.toml
│   ├── src/
│   │   ├── main.rs
│   │   ├── lib.rs
│   │   ├── config.rs
│   │   ├── auth.rs
│   │   ├── error.rs
│   │   ├── canvas.rs
│   │   ├── graph.rs
│   │   ├── links.rs
│   │   ├── markdown.rs
│   │   ├── settings.rs
│   │   ├── api/             # vaults, notes, search, graph, canvases, attachments, settings
│   │   └── vault/           # path guard, fs ops, vault scan/create
│   └── tests/
└── web/                     # React app
    ├── package.json
    ├── index.html
    └── src/
        ├── app/             # shell, routing, providers
        ├── components/      # sidebar, tree, tabs, quick switcher, graph, settings
        ├── canvas/          # canvas world, cards, edges, geometry, pickers
        ├── editor/          # CodeMirror setup + live-preview extensions
        ├── lib/             # api client, stores, utils
        ├── test/            # Vitest setup
        └── styles/
```

## Commands

Run from the repo root unless noted.

```bash
# Backend
cd server && cargo run                 # dev server on :8080
cd server && cargo test
cd server && cargo clippy --all-targets -- -D warnings
cd server && cargo fmt --check

# Frontend
cd web && npm install
cd web && npm run dev                 # Vite dev server, proxies /api to :8080
cd web && npm run build
cd web && npm run lint
cd web && npm test

# Full stack
docker compose up --build
```

## Rust conventions

- `axum` handlers stay thin: parse/validate, call a service, map errors.
- Use `thiserror` for domain errors, `anyhow` only at the binary boundary.
- All blocking filesystem work runs in `tokio::task::spawn_blocking`.
  Never block the async runtime.
- Writes are atomic: write to a temp file in the same directory, then rename.
- Every path goes through the vault path guard. No exceptions.
- Any cache/index added later must be derived from the filesystem and safe to
  delete and rebuild from a vault scan.
- Log with `tracing`, never `println!`.

## TypeScript/React conventions

- Strict TypeScript. No `any` without a comment explaining why.
- Server state via TanStack Query; UI state via Zustand. Do not duplicate
  server data in Zustand.
- Keep CodeMirror logic inside `web/src/editor/`; components stay presentational.
- No new UI libraries without asking. Use Lucide for icons.
- Every interactive element is keyboard reachable with a visible focus ring.

## UI rules

- Follow `docs/DESIGN.md` tokens exactly. No hard-coded colors in components.
- Layout is Obsidian-inspired but distinct: cool graphite surfaces, pill tabs,
  default gold active indicators, gem branding. Never copy Obsidian assets or
  icons.
- Motion is subtle and fast (120-200ms). Respect `prefers-reduced-motion`.
- Empty states are designed, not blank screens.

## Definition of done

- `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`
  pass.
- `npm run lint`, `npm test`, `npm run build` pass.
- New API endpoints are covered by at least one Rust integration test.
- UI changes match the design tokens and were checked at 1440px, 1024px and
  390px widths.
- `docker compose up --build` still works.
