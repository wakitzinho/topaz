<p align="center">
  <img src="web/public/logo.png" alt="topaz logo" width="256" height="256">
</p>

<h1 align="center">topaz</h1>

A self-hostable, markdown-first note-taking web app. Topaz opens a plain folder
of `.md` files as a vault, so an existing Obsidian vault works without
conversion. One Rust/Axum process serves the React frontend and the JSON API.
The filesystem is the source of truth: vaults need no database, and search and
graph data are computed by scanning the vault on demand.

> **Status:** Authentication, vault creation and folder import, file tree,
> markdown editing with autosave and conflict handling, live preview, global
> search, quick switcher, the graph view and Obsidian-compatible `.canvas`
> boards are in place. Every vault gets a `.topaz/` folder; graph settings live
> in `.topaz/graph.json`, per-vault settings in `.topaz/settings.json`, custom
> fonts in `.topaz/fonts/` and deleted files in `.topaz/trash/`.
> Backlinks, tags and outline arrive in later milestones.

## Quick start (Docker)

```bash
git clone https://github.com/wakitzinho/topaz.git
cp .env.example .env
# edit .env: set TOPAZ_PASSWORD and TOPAZ_SESSION_SECRET
docker compose up --build
```

The repo tracks `vaults/.gitkeep` so `./vaults` exists after cloning (Topaz
ignores dot-files and vault contents stay gitignored). Compose refuses to start
if `./vaults` is missing so it cannot silently create a root-owned mount point.

Open <http://localhost:8080>. Create a vault from the welcome dialog and
optionally drop in an existing vault folder or `.zip` export (for example from
Obsidian) to copy it into the vaults directory, or use **Open folder as vault**
for the same import flow. You can also put one folder per vault inside
`./vaults` (or mount your own vault directory there); Topaz discovers those
folders at startup.

The container runs as UID/GID `1000:1000` to match typical bind-mount
ownership. If your vault files belong to another user, either `chown` them to
`1000:1000` or override the runtime user in `compose.yml`
(`user: "${UID}:${GID}"`).

## Configuration

| Env var | Default | Meaning |
| --- | --- | --- |
| `TOPAZ_HOST` | `0.0.0.0` | Bind address |
| `TOPAZ_PORT` | `8080` | HTTP port |
| `TOPAZ_VAULTS_DIR` | `/vaults` | Directory containing one subfolder per vault |
| `TOPAZ_DATA_DIR` | `/data` | Persistent app data directory |
| `TOPAZ_PASSWORD` | – | Plain password, hashed with Argon2id at boot |
| `TOPAZ_PASSWORD_HASH` | – | Argon2id PHC hash; wins over `TOPAZ_PASSWORD` |
| `TOPAZ_SESSION_SECRET` | – | Cookie signing key, at least 16 characters (required) |
| `TOPAZ_SECURE_COOKIES` | `false` | Set `Secure` on session cookies behind HTTPS |
| `TOPAZ_MAX_UPLOAD_MB` | `10` | Vault import, attachment upload, canvas save and font upload cap |
| `TOPAZ_STATIC_DIR` | `../web/dist` | Built frontend directory (`/app/web` in Docker) |
| `TOPAZ_LOG` | `info` | `tracing` filter |

Generate an Argon2id hash for `TOPAZ_PASSWORD_HASH` with any standard PHC
tool, or use `argon2` against the PHC format (`$argon2id$...`).

## Security notes

Topaz has a single shared password and is intended for a private network, VPN,
or behind a reverse proxy / TLS terminator. **Do not expose it directly to the
public internet without HTTPS.** When serving over HTTPS, set
`TOPAZ_SECURE_COOKIES=true`.

- Session cookies are signed (HMAC-SHA256), `HttpOnly`, and `SameSite=Lax`.
- Mutating API requests require an `X-Topaz-Request: 1` header as a CSRF guard;
  protected routes also require the session cookie.
- Login attempts are rate limited per IP (5 per minute).
- Every vault path is checked by a path guard: absolute paths, `..`, NUL bytes,
  and symlinks escaping the vault are rejected. Folder imports are validated
  the same way and staged in a hidden directory before being moved into place.
- Vault names are validated and cannot collide with existing vaults or escape
  `TOPAZ_VAULTS_DIR`.
- Vault writes are atomic (temp file in the same directory + rename) and use a
  content hash for conflict detection.

## Local development

```bash
# terminal 1: API server on :8080 (run from server/)
cd server
TOPAZ_PASSWORD=secret \
TOPAZ_SESSION_SECRET=dev-session-secret-change-me \
TOPAZ_VAULTS_DIR=../vaults \
TOPAZ_DATA_DIR=/tmp/topaz-data \
cargo run

# terminal 2: Vite dev server on :5173, proxying /api to :8080
cd web
npm install
npm run dev
```

Create a vault from the welcome dialog, import an existing folder or `.zip`
export, or drop a folder with notes into `../vaults`, for example
`vaults/demo/hello.md`.

### Checks

```bash
cd server && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
cd web && npm run lint && npm test && npm run build
```

## Project docs

- [AGENTS.md](./AGENTS.md) — repo rules and conventions
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — system design and roadmap
- [docs/DESIGN.md](./docs/DESIGN.md) — dark-only UI rules and tokens

## License

AGPL-3.0. See [LICENSE](./LICENSE).
