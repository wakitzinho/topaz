use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use axum::Router;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tempfile::TempDir;
use tower::ServiceExt;

use topaz::api::build_router;
use topaz::auth::hash_password;
use topaz::config::Config;
use topaz::AppState;

struct TestApp {
    router: Router,
    state: AppState,
    _vaults_root: TempDir,
    _data_root: TempDir,
    _static_root: TempDir,
}

fn shared_hash() -> &'static str {
    static HASH: OnceLock<String> = OnceLock::new();
    HASH.get_or_init(|| hash_password("secret").expect("hash password"))
}

fn fixture_with(secure_cookies: bool) -> TestApp {
    let vaults_root = tempfile::tempdir().unwrap();
    let data_root = tempfile::tempdir().unwrap();
    let static_root = tempfile::tempdir().unwrap();
    fs::write(
        static_root.path().join("index.html"),
        "<!doctype html><title>topaz</title>",
    )
    .unwrap();
    fs::create_dir_all(vaults_root.path().join("main")).unwrap();

    let config = Config {
        host: "127.0.0.1".parse().unwrap(),
        port: 0,
        vaults_dir: vaults_root.path().to_path_buf(),
        data_dir: data_root.path().to_path_buf(),
        password: None,
        password_hash: Some(shared_hash().to_string()),
        session_secret: "test-session-secret-0123456789".to_string(),
        secure_cookies,
        max_upload_mb: 10,
        log: "off".to_string(),
        static_dir: static_root.path().to_path_buf(),
    };
    let state = AppState::new(config).unwrap();
    let router = build_router(state.clone());
    TestApp {
        router,
        state,
        _vaults_root: vaults_root,
        _data_root: data_root,
        _static_root: static_root,
    }
}

fn fixture() -> TestApp {
    fixture_with(false)
}

impl TestApp {
    fn vault_root(&self) -> PathBuf {
        self.state.find_vault("main").unwrap().root
    }

    fn write_note(&self, rel: &str, content: &str) {
        let path = self.vault_root().join(rel);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, content).unwrap();
    }
}

fn json_request(method: Method, uri: &str, body: Option<Value>) -> Request<Body> {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("x-topaz-request", "1");
    match body {
        Some(value) => {
            builder = builder.header(header::CONTENT_TYPE, "application/json");
            builder.body(Body::from(value.to_string())).unwrap()
        }
        None => builder.body(Body::empty()).unwrap(),
    }
}

fn with_cookie(mut request: Request<Body>, cookie: &str) -> Request<Body> {
    request
        .headers_mut()
        .insert(header::COOKIE, cookie.parse().unwrap());
    request
}

async fn send(app: &Router, request: Request<Body>) -> (StatusCode, axum::http::HeaderMap, Value) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let body = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
    (status, headers, body)
}

async fn send_raw(
    app: &Router,
    request: Request<Body>,
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, headers, bytes.to_vec())
}

async fn login(app: &Router) -> String {
    let (status, headers, _) = send(
        app,
        json_request(
            Method::POST,
            "/api/auth/login",
            Some(json!({ "password": "secret" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let set_cookie = headers
        .get(header::SET_COOKIE)
        .expect("set-cookie header")
        .to_str()
        .unwrap();
    set_cookie.split(';').next().unwrap().to_string()
}

#[tokio::test]
async fn healthz_works() {
    let app = fixture();
    let (status, _, body) = send(
        &app.router,
        Request::builder()
            .uri("/healthz")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["status"], "ok");
}

#[tokio::test]
async fn auth_login_session_and_guards() {
    let app = fixture();

    let (status, _, _) = send(
        &app.router,
        json_request(
            Method::POST,
            "/api/auth/login",
            Some(json!({ "password": "wrong" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Missing CSRF header on a mutation is rejected.
    let missing_header = Request::builder()
        .method(Method::POST)
        .uri("/api/auth/login")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(json!({ "password": "secret" }).to_string()))
        .unwrap();
    let (status, _, _) = send(&app.router, missing_header).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Session endpoint reports false without a cookie.
    let (status, _, body) = send(
        &app.router,
        Request::builder()
            .uri("/api/auth/session")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["authenticated"], false);

    // Protected route without cookie is rejected.
    let (status, _, _) = send(
        &app.router,
        Request::builder()
            .uri("/api/vaults")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let cookie = login(&app.router).await;
    let (status, headers, body) = send(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/auth/session")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["authenticated"], true);
    let raw_cookie = headers.get(header::SET_COOKIE);
    assert!(raw_cookie.is_none());
    // The login response itself sets an HttpOnly SameSite=Lax cookie.
    let (_, headers, _) = send(
        &app.router,
        json_request(
            Method::POST,
            "/api/auth/login",
            Some(json!({ "password": "secret" })),
        ),
    )
    .await;
    let raw = headers
        .get(header::SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    assert!(raw.contains("HttpOnly"));
    assert!(raw.contains("SameSite=Lax"));
    assert!(!raw.contains("Secure"));

    // Session cookie grants access to vault list.
    let (status, _, body) = send(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["vaults"][0]["name"], "main");

    // Logout clears the cookie.
    let (status, headers, _) = send(
        &app.router,
        with_cookie(
            json_request(Method::POST, "/api/auth/logout", None),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let cleared = headers.get(header::SET_COOKIE).unwrap().to_str().unwrap();
    assert!(cleared.contains("Max-Age=0"));
}

#[tokio::test]
async fn secure_cookie_flag_is_applied() {
    let app = fixture_with(true);
    let (status, headers, _) = send(
        &app.router,
        json_request(
            Method::POST,
            "/api/auth/login",
            Some(json!({ "password": "secret" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let raw = headers.get(header::SET_COOKIE).unwrap().to_str().unwrap();
    assert!(raw.contains("; Secure"));
}

#[tokio::test]
async fn login_is_rate_limited_per_ip() {
    let app = fixture();
    for _ in 0..5 {
        let (status, _, _) = send(
            &app.router,
            json_request(
                Method::POST,
                "/api/auth/login",
                Some(json!({ "password": "wrong" })),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
    }
    let (status, _, _) = send(
        &app.router,
        json_request(
            Method::POST,
            "/api/auth/login",
            Some(json!({ "password": "secret" })),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn file_tree_lists_notes_and_folders() {
    let app = fixture();
    app.write_note("welcome.md", "# Welcome\n");
    app.write_note("alpha.md", "alpha");
    app.write_note("sub/child.md", "child");
    app.write_note(".hidden/secret.md", "hidden");
    fs::write(app.vault_root().join("image.png"), b"image bytes").unwrap();
    fs::write(app.vault_root().join("notes.txt"), "ignored").unwrap();
    fs::write(app.vault_root().join("unsafe.svg"), b"<svg></svg>").unwrap();

    let cookie = login(&app.router).await;
    let (status, _, body) = send(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/main/files")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let entries = body["entries"].as_array().unwrap();
    let names: Vec<&str> = entries
        .iter()
        .map(|e| e["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, vec!["sub", "alpha.md", "image.png", "welcome.md"]);
    assert_eq!(entries[0]["kind"], "folder");
    assert_eq!(entries[1]["kind"], "note");
    assert_eq!(entries[1]["path"], "alpha.md");
    assert_eq!(entries[2]["kind"], "attachment");
    assert_eq!(entries[2]["path"], "image.png");

    let (status, _, body) = send(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/main/files?path=sub")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["entries"][0]["path"], "sub/child.md");

    // Traversal and absolute paths are rejected.
    for bad in ["..", "/etc", "sub/../../etc", "sub\\child"] {
        let uri = format!("/api/vaults/main/files?path={}", url_fragment(bad));
        let (status, _, _) = send(
            &app.router,
            with_cookie(
                Request::builder().uri(uri).body(Body::empty()).unwrap(),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "bad path: {bad}");
    }
}

fn url_fragment(value: &str) -> String {
    value
        .replace('%', "%25")
        .replace('/', "%2F")
        .replace('\\', "%5C")
        .replace('#', "%23")
        .replace(' ', "%20")
}

#[tokio::test]
async fn note_crud_and_conflict_detection() {
    let app = fixture();
    app.write_note("hello.md", "# Hello\n\nfirst body\n");
    let cookie = login(&app.router).await;

    let (status, _, note) = send(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/main/notes?path=hello.md")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(note["title"], "Hello");
    assert_eq!(note["content"], "# Hello\n\nfirst body\n");
    let first_hash = note["hash"].as_str().unwrap().to_string();
    assert_eq!(first_hash.len(), 64);

    // Update with matching base hash.
    let (status, _, updated) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/notes",
                Some(json!({
                    "path": "hello.md",
                    "content": "# Hello\n\nupdated body\n",
                    "baseHash": first_hash,
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["content"], "# Hello\n\nupdated body\n");
    let second_hash = updated["hash"].as_str().unwrap().to_string();
    assert_ne!(first_hash, second_hash);
    assert_eq!(
        fs::read_to_string(app.vault_root().join("hello.md")).unwrap(),
        "# Hello\n\nupdated body\n"
    );

    // Stale hash conflicts and returns the current disk content.
    let (status, _, conflict) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/notes",
                Some(json!({
                    "path": "hello.md",
                    "content": "my stale edit",
                    "baseHash": first_hash,
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(conflict["current"]["content"], "# Hello\n\nupdated body\n");
    assert_eq!(conflict["current"]["hash"], second_hash);
    assert_eq!(
        fs::read_to_string(app.vault_root().join("hello.md")).unwrap(),
        "# Hello\n\nupdated body\n"
    );

    // Create a new note.
    let (status, _, created) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes",
                Some(json!({
                    "path": "folder/new.md",
                    "content": "# New\n\nhello",
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(created["title"], "New");
    assert!(app.vault_root().join("folder/new.md").exists());

    // A note created without content gets an H1 matching its filename.
    let (status, _, fresh) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes",
                Some(json!({ "path": "fresh.md" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(fresh["content"], "# fresh\n");
    assert_eq!(fresh["title"], "fresh");

    // Creating the same note again conflicts.
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes",
                Some(json!({ "path": "folder/new.md", "content": "dup" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Delete.
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::DELETE,
                "/api/vaults/main/notes?path=folder/new.md",
                None,
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(!app.vault_root().join("folder/new.md").exists());

    let (status, _, _) = send(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/main/notes?path=folder/new.md")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn note_paths_are_guarded() {
    let app = fixture();
    app.write_note("ok.md", "ok");
    let cookie = login(&app.router).await;

    for bad in ["../outside.md", "/etc/passwd.md", "ok.txt", "a/../../b.md"] {
        let uri = format!("/api/vaults/main/notes?path={}", url_fragment(bad));
        let (status, _, _) = send(
            &app.router,
            with_cookie(
                Request::builder().uri(uri).body(Body::empty()).unwrap(),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "bad note path: {bad}");
    }

    // A symlink inside the vault pointing outside must never be followed.
    let outside = tempfile::tempdir().unwrap();
    let secret = outside.path().join("secret.md");
    fs::write(&secret, "top secret").unwrap();
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&secret, app.vault_root().join("escape.md")).unwrap();
        let (status, _, _) = send(
            &app.router,
            with_cookie(
                Request::builder()
                    .uri("/api/vaults/main/notes?path=escape.md")
                    .body(Body::empty())
                    .unwrap(),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        let (status, _, _) = send(
            &app.router,
            with_cookie(
                json_request(
                    Method::PUT,
                    "/api/vaults/main/notes",
                    Some(json!({
                        "path": "escape.md",
                        "content": "overwrite",
                        "baseHash": null,
                    })),
                ),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(fs::read_to_string(&secret).unwrap(), "top secret");
    }
}

#[tokio::test]
async fn unknown_vault_and_static_fallback() {
    let app = fixture();
    let cookie = login(&app.router).await;

    let (status, _, _) = send(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/missing/files")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _, body) = send(
        &app.router,
        Request::builder()
            .uri("/api/does-not-exist")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(body["error"].is_string());

    // Non-API paths fall back to the SPA index.html.
    let (status, _, body) = send(
        &app.router,
        Request::builder()
            .uri("/v/main/n/hello.md")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body.as_str(), Some("<!doctype html><title>topaz</title>"));
}

fn multipart_body(boundary: &str, parts: &[(&str, Option<&str>, &[u8])]) -> Vec<u8> {
    let mut body = Vec::new();
    for (name, filename, content) in parts {
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        match filename {
            Some(filename) => {
                body.extend_from_slice(
                    format!(
                        "Content-Disposition: form-data; name=\"{name}\"; filename=\"{filename}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
                    )
                    .as_bytes(),
                );
            }
            None => {
                body.extend_from_slice(
                    format!("Content-Disposition: form-data; name=\"{name}\"\r\n\r\n").as_bytes(),
                );
            }
        }
        body.extend_from_slice(content);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    body
}

fn multipart_request(
    uri: &str,
    boundary: &str,
    parts: &[(&str, Option<&str>, &[u8])],
    cookie: &str,
) -> Request<Body> {
    Request::builder()
        .method(Method::POST)
        .uri(uri)
        .header("x-topaz-request", "1")
        .header(
            header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .header(header::COOKIE, cookie)
        .body(Body::from(multipart_body(boundary, parts)))
        .unwrap()
}

async fn vault_names(app: &Router, cookie: &str) -> Vec<String> {
    let (status, _, body) = send(
        app,
        with_cookie(
            Request::builder()
                .uri("/api/vaults")
                .body(Body::empty())
                .unwrap(),
            cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    body["vaults"]
        .as_array()
        .unwrap()
        .iter()
        .map(|vault| vault["name"].as_str().unwrap().to_string())
        .collect()
}

#[tokio::test]
async fn vault_creation_validates_and_refreshes_index() {
    let app = fixture();
    let cookie = login(&app.router).await;

    let (status, _, created) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults",
                Some(json!({ "name": " notes " })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(created["name"], "notes");
    assert!(app.state.config.vaults_dir.join("notes").is_dir());
    assert!(app.state.find_vault("notes").is_some());
    assert_eq!(
        vault_names(&app.router, &cookie).await,
        vec!["main", "notes"]
    );

    let (status, _, conflict) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults",
                Some(json!({ "name": "notes" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(conflict["error"]
        .as_str()
        .unwrap()
        .contains("already exists"));

    let too_long = "a".repeat(81);
    for bad in [
        "",
        "   ",
        ".hidden",
        "..",
        "../escape",
        "a/b",
        "a\\b",
        "bad:name",
        "trailing.",
        too_long.as_str(),
    ] {
        let (status, _, body) = send(
            &app.router,
            with_cookie(
                json_request(Method::POST, "/api/vaults", Some(json!({ "name": bad }))),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "bad vault name: {bad:?}");
        assert!(body["error"].is_string());
    }
    assert_eq!(
        vault_names(&app.router, &cookie).await,
        vec!["main", "notes"]
    );
}

#[tokio::test]
async fn vault_import_copies_folder_upload() {
    let app = fixture();
    let cookie = login(&app.router).await;
    let boundary = "----topaz-test-boundary";
    let png = [0x89u8, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

    let parts: Vec<(&str, Option<&str>, &[u8])> = vec![
        ("name", None, b"imported"),
        ("path", None, b"welcome.md"),
        ("file", Some("welcome.md"), b"# Welcome\n"),
        ("path", None, b"docs/child.md"),
        ("file", Some("child.md"), b"# Child\n"),
        ("path", None, b".obsidian/app.json"),
        ("file", Some("app.json"), b"{\"legacyEditor\":false}"),
        ("path", None, b"assets/pixel.png"),
        ("file", Some("pixel.png"), &png),
    ];
    let (status, _, created) = send(
        &app.router,
        multipart_request("/api/vaults/import", boundary, &parts, &cookie),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(created["name"], "imported");

    let vault = app.state.find_vault("imported").unwrap();
    assert_eq!(
        fs::read_to_string(vault.root.join("welcome.md")).unwrap(),
        "# Welcome\n"
    );
    assert_eq!(
        fs::read_to_string(vault.root.join("docs/child.md")).unwrap(),
        "# Child\n"
    );
    assert_eq!(
        fs::read_to_string(vault.root.join(".obsidian/app.json")).unwrap(),
        "{\"legacyEditor\":false}"
    );
    assert_eq!(fs::read(vault.root.join("assets/pixel.png")).unwrap(), png);
    assert_eq!(
        vault_names(&app.router, &cookie).await,
        vec!["imported", "main"]
    );

    // Importing the same name again conflicts and leaves the original intact.
    let (status, _, _) = send(
        &app.router,
        multipart_request(
            "/api/vaults/import",
            boundary,
            &[
                ("name", None, b"imported"),
                ("path", None, b"welcome.md"),
                ("file", Some("welcome.md"), b"overwrite"),
            ],
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(
        fs::read_to_string(vault.root.join("welcome.md")).unwrap(),
        "# Welcome\n"
    );

    // Path traversal inside an import is rejected and leaves no vault behind.
    let (status, _, _) = send(
        &app.router,
        multipart_request(
            "/api/vaults/import",
            boundary,
            &[
                ("name", None, b"badimport"),
                ("path", None, b"../escape.md"),
                ("file", Some("escape.md"), b"nope"),
            ],
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(app.state.find_vault("badimport").is_none());
    assert!(!app.state.config.vaults_dir.join("escape.md").exists());
    let leftovers: Vec<_> = fs::read_dir(&app.state.config.vaults_dir)
        .unwrap()
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.starts_with(".topaz-import-"))
        .collect();
    assert!(leftovers.is_empty(), "staging leftovers: {leftovers:?}");
    assert_eq!(
        vault_names(&app.router, &cookie).await,
        vec!["imported", "main"]
    );
}

#[tokio::test]
async fn vault_import_rejects_oversized_uploads() {
    let app = fixture();
    let cookie = login(&app.router).await;
    let boundary = "----topaz-oversize-boundary";
    let oversized = vec![b'x'; 11 * 1024 * 1024];
    let parts: Vec<(&str, Option<&str>, &[u8])> = vec![
        ("name", None, b"huge"),
        ("path", None, b"big.bin"),
        ("file", Some("big.bin"), &oversized),
    ];
    let (status, _, body) = send(
        &app.router,
        multipart_request("/api/vaults/import", boundary, &parts, &cookie),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert!(body["error"].is_string());
    assert!(app.state.find_vault("huge").is_none());
}

#[tokio::test]
async fn attachments_are_served_with_strict_types_and_guards() {
    let app = fixture();
    let png = vec![0x89u8, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    fs::create_dir_all(app.vault_root().join("pictures")).unwrap();
    fs::write(app.vault_root().join("pictures/chart.png"), &png).unwrap();
    fs::write(app.vault_root().join("photo.jpg"), b"jpeg-bytes").unwrap();
    fs::write(app.vault_root().join("anim.gif"), b"gif-bytes").unwrap();
    fs::write(app.vault_root().join("pic.webp"), b"webp-bytes").unwrap();
    fs::write(app.vault_root().join("pic.avif"), b"avif-bytes").unwrap();
    fs::write(app.vault_root().join("evil.svg"), b"<svg></svg>").unwrap();
    app.write_note("note.md", "# Note\n");

    let cookie = login(&app.router).await;
    for (uri, content_type, expected) in [
        (
            "/api/vaults/main/attachments/pictures/chart.png",
            "image/png",
            png.as_slice(),
        ),
        (
            "/api/vaults/main/attachments/photo.jpg",
            "image/jpeg",
            b"jpeg-bytes".as_slice(),
        ),
        (
            "/api/vaults/main/attachments/anim.gif",
            "image/gif",
            b"gif-bytes".as_slice(),
        ),
        (
            "/api/vaults/main/attachments/pic.webp",
            "image/webp",
            b"webp-bytes".as_slice(),
        ),
        (
            "/api/vaults/main/attachments/pic.avif",
            "image/avif",
            b"avif-bytes".as_slice(),
        ),
    ] {
        let (status, headers, body) = send_raw(
            &app.router,
            with_cookie(
                Request::builder().uri(uri).body(Body::empty()).unwrap(),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "GET {uri}");
        assert_eq!(
            headers.get(header::CONTENT_TYPE).unwrap().to_str().unwrap(),
            content_type
        );
        assert_eq!(
            headers
                .get("x-content-type-options")
                .unwrap()
                .to_str()
                .unwrap(),
            "nosniff"
        );
        assert_eq!(body, expected);
    }

    // A relative link from a nested note can resolve a vault-root attachment.
    let (status, headers, body) = send_raw(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/main/attachments/notes/pictures/chart.png")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        headers.get(header::CONTENT_TYPE).unwrap().to_str().unwrap(),
        "image/png"
    );
    assert_eq!(body, png);

    // SVG, non-image files, and missing files are rejected.
    for (uri, expected_status) in [
        (
            "/api/vaults/main/attachments/evil.svg",
            StatusCode::BAD_REQUEST,
        ),
        (
            "/api/vaults/main/attachments/note.md",
            StatusCode::BAD_REQUEST,
        ),
        (
            "/api/vaults/main/attachments/pictures/missing.png",
            StatusCode::NOT_FOUND,
        ),
    ] {
        let (status, _, _) = send_raw(
            &app.router,
            with_cookie(
                Request::builder().uri(uri).body(Body::empty()).unwrap(),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, expected_status, "GET {uri}");
    }

    // Attachments require authentication.
    let (status, _, _) = send_raw(
        &app.router,
        Request::builder()
            .uri("/api/vaults/main/attachments/pictures/chart.png")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    #[cfg(unix)]
    {
        let outside = tempfile::tempdir().unwrap();
        let secret = outside.path().join("secret.png");
        fs::write(&secret, b"top secret").unwrap();
        std::os::unix::fs::symlink(&secret, app.vault_root().join("escape.png")).unwrap();
        let (status, _, body) = send_raw(
            &app.router,
            with_cookie(
                Request::builder()
                    .uri("/api/vaults/main/attachments/escape.png")
                    .body(Body::empty())
                    .unwrap(),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_ne!(body, b"top secret");
    }
}

#[tokio::test]
async fn attachments_can_be_uploaded() {
    let app = fixture();
    let cookie = login(&app.router).await;
    let boundary = "----topaz-attachment-boundary";
    let png = [0x89u8, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

    let parts: Vec<(&str, Option<&str>, &[u8])> = vec![
        ("path", None, b"assets/upload.png"),
        ("file", Some("upload.png"), &png),
    ];
    let (status, _, created) = send(
        &app.router,
        multipart_request("/api/vaults/main/attachments", boundary, &parts, &cookie),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(created["path"], "assets/upload.png");
    assert_eq!(
        fs::read(app.vault_root().join("assets/upload.png")).unwrap(),
        png
    );

    let (status, headers, body) = send_raw(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/main/attachments/assets/upload.png")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        headers.get(header::CONTENT_TYPE).unwrap().to_str().unwrap(),
        "image/png"
    );
    assert_eq!(body, png);

    // Without an explicit path the file lands under attachments/.
    let parts: Vec<(&str, Option<&str>, &[u8])> = vec![("file", Some("auto.png"), &png)];
    let (status, _, created) = send(
        &app.router,
        multipart_request("/api/vaults/main/attachments", boundary, &parts, &cookie),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(created["path"], "attachments/auto.png");
    assert!(app.vault_root().join("attachments/auto.png").is_file());

    // Existing targets conflict, and svg/traversal paths are rejected.
    for (parts, expected_status) in [
        (
            vec![
                ("path", None, b"assets/upload.png".as_slice()),
                ("file", Some("upload.png"), png.as_slice()),
            ],
            StatusCode::CONFLICT,
        ),
        (
            vec![
                ("path", None, b"evil.svg".as_slice()),
                ("file", Some("evil.svg"), b"<svg></svg>".as_slice()),
            ],
            StatusCode::BAD_REQUEST,
        ),
        (
            vec![
                ("path", None, b"../escape.png".as_slice()),
                ("file", Some("escape.png"), png.as_slice()),
            ],
            StatusCode::BAD_REQUEST,
        ),
    ] {
        let (status, _, _) = send(
            &app.router,
            multipart_request("/api/vaults/main/attachments", boundary, &parts, &cookie),
        )
        .await;
        assert_eq!(status, expected_status);
    }
    assert!(!app.state.config.vaults_dir.join("escape.png").exists());
}

#[allow(dead_code)]
fn _ensure_path_type(_: &Path) {}

#[tokio::test]
async fn folders_move_rename_and_copy_notes() {
    let app = fixture();
    app.write_note("alpha.md", "# Alpha\n\nbody\n");
    app.write_note("other.md", "# Other\n");
    let cookie = login(&app.router).await;

    // Create nested folders.
    let (status, _, created) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/folders",
                Some(json!({ "path": "projects/2026" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(created["path"], "projects/2026");
    assert!(app.vault_root().join("projects/2026").is_dir());

    // Existing folder conflicts.
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/folders",
                Some(json!({ "path": "projects/2026" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Invalid folder paths are rejected.
    for bad in [
        "../escape",
        "/absolute",
        ".hidden",
        "a//b",
        "bad\\name",
        "a/../b",
    ] {
        let (status, _, _) = send(
            &app.router,
            with_cookie(
                json_request(
                    Method::POST,
                    "/api/vaults/main/folders",
                    Some(json!({ "path": bad })),
                ),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "bad folder path: {bad}");
    }

    // Move a note into a folder (rename + move).
    let (status, _, moved) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/move",
                Some(json!({
                    "path": "alpha.md",
                    "targetPath": "projects/2026/alpha.md",
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(moved["path"], "projects/2026/alpha.md");
    assert_eq!(moved["title"], "Alpha");
    assert_eq!(moved["content"], "# Alpha\n\nbody\n");
    assert!(!app.vault_root().join("alpha.md").exists());
    assert!(app.vault_root().join("projects/2026/alpha.md").exists());

    // Moving onto an existing note conflicts and keeps both files.
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/move",
                Some(json!({
                    "path": "other.md",
                    "targetPath": "projects/2026/alpha.md",
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(app.vault_root().join("other.md").exists());
    assert_eq!(
        fs::read_to_string(app.vault_root().join("projects/2026/alpha.md")).unwrap(),
        "# Alpha\n\nbody\n"
    );

    // Rename inside the same folder.
    let (status, _, renamed) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/move",
                Some(json!({
                    "path": "other.md",
                    "targetPath": "renamed.md",
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(renamed["path"], "renamed.md");
    assert_eq!(renamed["content"], "# renamed\n");
    assert!(app.vault_root().join("renamed.md").exists());
    assert!(!app.vault_root().join("other.md").exists());

    // Move back out to the vault root.
    let (status, _, moved) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/move",
                Some(json!({
                    "path": "renamed.md",
                    "targetPath": "renamed-root.md",
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(moved["path"], "renamed-root.md");

    // Invalid move/copy paths and missing sources.
    for (path, target) in [
        ("projects/2026/alpha.md", "../escape.md"),
        ("projects/2026/alpha.md", "/tmp/escape.md"),
        ("projects/2026/alpha.md", "projects/2026/alpha.txt"),
        ("projects/2026/alpha.md", "projects/2026/alpha.md"),
    ] {
        let (status, _, _) = send(
            &app.router,
            with_cookie(
                json_request(
                    Method::POST,
                    "/api/vaults/main/notes/move",
                    Some(json!({ "path": path, "targetPath": target })),
                ),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "bad move target: {target}");
    }
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/move",
                Some(json!({
                    "path": "missing.md",
                    "targetPath": "dest.md",
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Copy a note next to the original.
    let (status, _, copied) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/copy",
                Some(json!({
                    "path": "projects/2026/alpha.md",
                    "targetPath": "projects/2026/alpha-copy.md",
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(copied["path"], "projects/2026/alpha-copy.md");
    assert_eq!(copied["content"], "# alpha-copy\n\nbody\n");
    assert!(app.vault_root().join("projects/2026/alpha.md").exists());
    assert!(app
        .vault_root()
        .join("projects/2026/alpha-copy.md")
        .exists());

    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/copy",
                Some(json!({
                    "path": "projects/2026/alpha.md",
                    "targetPath": "projects/2026/alpha-copy.md",
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Moving an edited note can carry the latest content atomically.
    let (status, _, moved_with_content) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/move",
                Some(json!({
                    "path": "projects/2026/alpha.md",
                    "targetPath": "projects/2026/alpha-renamed.md",
                    "content": "# alpha-renamed\n\nlatest body\n",
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        moved_with_content["content"],
        "# alpha-renamed\n\nlatest body\n"
    );
    assert!(!app.vault_root().join("projects/2026/alpha.md").exists());
    assert_eq!(
        fs::read_to_string(app.vault_root().join("projects/2026/alpha-renamed.md")).unwrap(),
        "# alpha-renamed\n\nlatest body\n"
    );

    #[cfg(unix)]
    {
        let outside = tempfile::tempdir().unwrap();
        let secret = outside.path().join("secret.md");
        fs::write(&secret, "top secret").unwrap();
        std::os::unix::fs::symlink(outside.path(), app.vault_root().join("escape-dir")).unwrap();
        std::os::unix::fs::symlink(&secret, app.vault_root().join("escape.md")).unwrap();

        // Symlinked files/folders pointing outside the vault are never followed.
        for (kind, payload) in [
            (
                "move",
                json!({ "path": "escape.md", "targetPath": "moved.md" }),
            ),
            (
                "copy",
                json!({ "path": "escape.md", "targetPath": "copied.md" }),
            ),
        ] {
            let (status, _, _) = send(
                &app.router,
                with_cookie(
                    json_request(
                        Method::POST,
                        &format!("/api/vaults/main/notes/{kind}"),
                        Some(payload),
                    ),
                    &cookie,
                ),
            )
            .await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "symlink {kind}");
            assert_eq!(fs::read_to_string(&secret).unwrap(), "top secret");
            assert!(!app.vault_root().join("moved.md").exists());
            assert!(!app.vault_root().join("copied.md").exists());
        }

        let (status, _, _) = send(
            &app.router,
            with_cookie(
                json_request(
                    Method::POST,
                    "/api/vaults/main/folders",
                    Some(json!({ "path": "escape-dir/new-folder" })),
                ),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(!outside.path().join("new-folder").exists());
    }
}

#[tokio::test]
async fn every_vault_gets_topaz_graph_config_and_it_round_trips() {
    let app = fixture();
    let config_path = app.vault_root().join(".topaz/graph.json");
    let expected_default = r#"{
  "collapse-filter": true,
  "search": "",
  "showTags": false,
  "showAttachments": false,
  "hideUnresolved": false,
  "showOrphans": true,
  "collapse-color-groups": true,
  "colorGroups": [],
  "collapse-display": true,
  "showArrow": false,
  "textFadeMultiplier": 0,
  "nodeSizeMultiplier": 1,
  "lineSizeMultiplier": 1,
  "collapse-forces": true,
  "centerStrength": 0.518713248970312,
  "repelStrength": 10,
  "linkStrength": 1,
  "linkDistance": 250,
  "scale": 0.6666666666666666,
  "close": true
}
"#;
    assert_eq!(
        fs::read_to_string(&config_path).unwrap(),
        expected_default,
        "vaults are initialized with the default .topaz/graph.json"
    );

    let cookie = login(&app.router).await;
    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(Method::GET, "/api/vaults/main/graph/settings", None),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["close"], true);
    assert_eq!(body["centerStrength"], 0.518713248970312);
    assert_eq!(body.as_object().unwrap().len(), 20);

    let updated = json!({
        "collapse-filter": false,
        "search": "alpha",
        "showTags": true,
        "showAttachments": true,
        "hideUnresolved": true,
        "showOrphans": false,
        "collapse-color-groups": false,
        "colorGroups": [{ "query": "tag:#work", "color": "#e8a33d" }],
        "collapse-display": false,
        "showArrow": true,
        "textFadeMultiplier": 0.5,
        "nodeSizeMultiplier": 1.5,
        "lineSizeMultiplier": 0.75,
        "collapse-forces": false,
        "centerStrength": 0.25,
        "repelStrength": 12,
        "linkStrength": 0.8,
        "linkDistance": 120,
        "scale": 1.25,
        "close": false
    });
    let (status, _, saved) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/graph/settings",
                Some(updated.clone()),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved, updated);

    let on_disk: Value = serde_json::from_str(&fs::read_to_string(&config_path).unwrap()).unwrap();
    assert_eq!(on_disk, updated);
    let (status, _, reloaded) = send(
        &app.router,
        with_cookie(
            json_request(Method::GET, "/api/vaults/main/graph/settings", None),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(reloaded, updated);

    let mut invalid = updated.clone();
    invalid["centerStrength"] = json!(2.0);
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/graph/settings",
                Some(invalid),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let mut invalid_color = updated;
    invalid_color["colorGroups"] = json!([{ "query": "tag:#x", "color": "gold" }]);
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/graph/settings",
                Some(invalid_color),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Newly created vaults get their .topaz folder too.
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults",
                Some(json!({ "name": "fresh" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let fresh_config = app
        .state
        .config
        .vaults_dir
        .join("fresh")
        .join(".topaz/graph.json");
    assert_eq!(fs::read_to_string(fresh_config).unwrap(), expected_default);
}

#[tokio::test]
async fn graph_endpoint_builds_nodes_and_links_from_the_vault() {
    let app = fixture();
    app.write_note(
        "Alpha.md",
        "# Alpha\n\n[[Beta]] [[Missing]] ![[pic.png]] [md](sub/Gamma.md)\n#topic\n",
    );
    app.write_note("Beta.md", "# Beta\n\n[[Alpha]]\n");
    app.write_note("sub/Gamma.md", "# Gamma\n\n[back](../Alpha.md)\n");
    app.write_note(".hidden/Secret.md", "# Secret\n\n[[Alpha]]\n");
    fs::write(app.vault_root().join("pic.png"), b"png").unwrap();
    fs::write(app.vault_root().join("unused.png"), b"png").unwrap();

    let cookie = login(&app.router).await;
    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(Method::GET, "/api/vaults/main/graph", None),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let nodes = body["nodes"].as_array().unwrap();
    let find_node = |id: &str| nodes.iter().find(|node| node["id"] == id).cloned();
    let alpha = find_node("Alpha.md").expect("alpha node");
    assert_eq!(alpha["label"], "Alpha");
    assert_eq!(alpha["kind"], "note");
    assert_eq!(alpha["path"], "Alpha.md");
    assert_eq!(alpha["tags"], json!(["topic"]));
    assert!(find_node("Beta.md").is_some());
    assert!(find_node("sub/Gamma.md").is_some());
    assert!(find_node(".hidden/Secret.md").is_none());
    assert!(find_node("unused.png").is_none());
    let attachment = find_node("pic.png").expect("attachment node");
    assert_eq!(attachment["kind"], "attachment");
    assert_eq!(attachment["label"], "pic.png");
    let tag = find_node("tag:topic").expect("tag node");
    assert_eq!(tag["label"], "#topic");
    assert_eq!(tag["kind"], "tag");
    let unresolved = find_node("unresolved:missing").expect("unresolved node");
    assert_eq!(unresolved["label"], "Missing");
    assert_eq!(unresolved["kind"], "unresolved");

    let links = body["links"].as_array().unwrap();
    let has_link = |source: &str, target: &str, kind: &str| {
        links.iter().any(|link| {
            link["source"] == source && link["target"] == target && link["kind"] == kind
        })
    };
    assert!(has_link("Alpha.md", "Beta.md", "wikilink"));
    assert!(has_link("Alpha.md", "pic.png", "embed"));
    assert!(has_link("Alpha.md", "sub/Gamma.md", "markdown"));
    assert!(has_link("Alpha.md", "tag:topic", "tag"));
    assert!(has_link("Alpha.md", "unresolved:missing", "wikilink"));
    assert!(has_link("Beta.md", "Alpha.md", "wikilink"));
    assert!(has_link("sub/Gamma.md", "Alpha.md", "markdown"));

    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(Method::GET, "/api/vaults/nope/graph", None),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn vault_settings_default_round_trip_and_validate() {
    let app = fixture();
    let cookie = login(&app.router).await;

    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(Method::GET, "/api/vaults/main/settings", None),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["appearance"]["accent"], "#e8a33d");
    assert_eq!(body["appearance"]["fontFamily"], "Inter");
    assert_eq!(body["appearance"]["fontSize"], 16);
    assert_eq!(body["appearance"]["showMiniSidebar"], true);
    assert_eq!(body["files"]["startup"], "vault-picker");
    assert_eq!(body["files"]["deleteMode"], "trash");
    assert!(app.vault_root().join(".topaz/settings.json").is_file());

    let updated = json!({
        "appearance": { "accent": "#57ab6d", "fontFamily": "Roboto", "fontSize": 20, "showMiniSidebar": false },
        "editor": { "inlineTitle": false, "spellcheck": false, "readableLineLength": false },
        "files": {
            "startup": "last-opened",
            "focusNewTabs": false,
            "updateLinks": false,
            "confirmBeforeDelete": false,
            "deleteMode": "permanent"
        },
        "customFonts": []
    });
    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/settings",
                Some(updated.clone()),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["appearance"]["fontSize"], 20);
    assert_eq!(body["appearance"]["showMiniSidebar"], false);
    assert_eq!(body["editor"]["inlineTitle"], false);

    let mut invalid = updated.clone();
    invalid["appearance"]["accent"] = json!("gold");
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(Method::PUT, "/api/vaults/main/settings", Some(invalid)),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn custom_font_upload_serve_and_delete() {
    let app = fixture();
    let cookie = login(&app.router).await;

    let boundary = "topaz-font-boundary";
    let parts = [(
        "file",
        Some("Fancy Font.woff2"),
        b"fake-woff2-bytes".as_slice(),
    )];
    let (status, _, body) = send(
        &app.router,
        multipart_request("/api/vaults/main/settings/fonts", boundary, &parts, &cookie),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "body: {body}");
    assert_eq!(body["file"], "fancy-font.woff2");
    assert_eq!(body["family"], "fancy font");
    assert!(app
        .vault_root()
        .join(".topaz/fonts/fancy-font.woff2")
        .is_file());

    let (status, headers, bytes) = send_raw(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/main/settings/fonts/fancy-font.woff2")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bytes, b"fake-woff2-bytes");
    assert_eq!(
        headers.get(header::CONTENT_TYPE).unwrap().to_str().unwrap(),
        "font/woff2"
    );

    let parts = [("file", Some("evil.svg"), b"<svg/>".as_slice())];
    let (status, _, _) = send(
        &app.router,
        multipart_request("/api/vaults/main/settings/fonts", boundary, &parts, &cookie),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::DELETE,
                "/api/vaults/main/settings/fonts/fancy-font.woff2",
                None,
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["customFonts"], json!([]));
    assert!(!app
        .vault_root()
        .join(".topaz/fonts/fancy-font.woff2")
        .exists());
}

#[tokio::test]
async fn delete_note_moves_to_topaz_trash() {
    let app = fixture();
    app.write_note("sub/note.md", "# note\n");
    let cookie = login(&app.router).await;

    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::DELETE,
                "/api/vaults/main/notes?path=sub%2Fnote.md&mode=trash",
                None,
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(!app.vault_root().join("sub/note.md").exists());
    assert!(app.vault_root().join(".topaz/trash/sub/note.md").is_file());

    app.write_note("sub/note.md", "# note again\n");
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::DELETE,
                "/api/vaults/main/notes?path=sub%2Fnote.md&mode=trash",
                None,
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(app.vault_root().join(".topaz/trash/sub/note.md").is_file());
    assert!(app
        .vault_root()
        .join(".topaz/trash/sub/note (2).md")
        .is_file());

    app.write_note("gone.md", "# gone\n");
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(Method::DELETE, "/api/vaults/main/notes?path=gone.md", None),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(!app.vault_root().join("gone.md").exists());
    assert!(!app.vault_root().join(".topaz/trash/gone.md").exists());
}

#[tokio::test]
async fn delete_attachment_moves_to_topaz_trash_and_permanent_removes() {
    let app = fixture();
    fs::create_dir_all(app.vault_root().join("pictures")).unwrap();
    fs::write(app.vault_root().join("pictures/chart.png"), b"png-bytes").unwrap();
    let cookie = login(&app.router).await;

    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::DELETE,
                "/api/vaults/main/attachments?path=pictures%2Fchart.png&mode=trash",
                None,
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(!app.vault_root().join("pictures/chart.png").exists());
    assert!(app
        .vault_root()
        .join(".topaz/trash/pictures/chart.png")
        .is_file());

    fs::write(app.vault_root().join("pictures/chart.png"), b"png-again").unwrap();
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::DELETE,
                "/api/vaults/main/attachments?path=pictures%2Fchart.png",
                None,
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(!app.vault_root().join("pictures/chart.png").exists());

    // Only image attachments can be deleted this way, and only inside the vault.
    app.write_note("keep.md", "# keep\n");
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::DELETE,
                "/api/vaults/main/attachments?path=keep.md",
                None,
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(app.vault_root().join("keep.md").is_file());

    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::DELETE,
                "/api/vaults/main/attachments?path=pictures%2Fmissing.png",
                None,
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn move_with_update_links_rewrites_wikilinks_vault_wide() {
    let app = fixture();
    app.write_note("Alpha.md", "# Alpha\n");
    app.write_note(
        "Beta.md",
        "# Beta\n\nLinks [[Alpha]], [[Alpha#Head|me]], [[sub/Alpha]] and `[[Alpha]]`.\n\n```\n[[Alpha]]\n```\n",
    );
    app.write_note("sub/Alpha.md", "# sub Alpha\n");
    let cookie = login(&app.router).await;

    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/move",
                Some(json!({
                    "path": "sub/Alpha.md",
                    "targetPath": "sub/file_name.md",
                    "updateLinks": true
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "body: {body}");
    assert_eq!(body["path"], "sub/file_name.md");

    let beta = fs::read_to_string(app.vault_root().join("Beta.md")).unwrap();
    assert!(beta.contains("[[Alpha]]"), "{beta}");
    assert!(beta.contains("[[Alpha#Head|me]]"), "{beta}");
    assert!(beta.contains("[[sub/file_name]]"), "{beta}");
    assert!(beta.contains("`[[Alpha]]`"), "{beta}");
    assert!(beta.contains("```\n[[Alpha]]\n```"), "{beta}");
}

#[tokio::test]
async fn inline_title_off_skips_forced_heading() {
    let app = fixture();
    let cookie = login(&app.router).await;

    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/settings",
                Some(json!({
                    "appearance": { "accent": "#e8a33d", "fontFamily": "Inter", "fontSize": 16 },
                    "editor": { "inlineTitle": false, "spellcheck": true, "readableLineLength": true },
                    "files": {
                        "startup": "vault-picker",
                        "focusNewTabs": true,
                        "updateLinks": true,
                        "confirmBeforeDelete": true,
                        "deleteMode": "trash"
                    },
                    "customFonts": []
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes",
                Some(json!({ "path": "plain.md", "content": "" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "body: {body}");
    assert_eq!(body["content"], "");

    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/move",
                Some(json!({ "path": "plain.md", "targetPath": "renamed.md" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "body: {body}");
    assert_eq!(body["content"], "");
}

#[tokio::test]
async fn canvas_crud_conflicts_and_validation() {
    let app = fixture();
    let cookie = login(&app.router).await;

    // Create at the vault root; collisions pick Untitled 2.canvas, ...
    let (status, _, created) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/canvases",
                Some(json!({ "path": "" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "body: {created}");
    assert_eq!(created["path"], "Untitled.canvas");
    assert_eq!(
        created["content"],
        "{\n  \"nodes\": [],\n  \"edges\": []\n}\n"
    );
    assert_eq!(created["hash"].as_str().unwrap().len(), 64);
    assert!(created["mtime"].is_number());
    assert_eq!(
        fs::read_to_string(app.vault_root().join("Untitled.canvas")).unwrap(),
        "{\n  \"nodes\": [],\n  \"edges\": []\n}\n"
    );

    let (status, _, second) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/canvases",
                Some(json!({ "path": "" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(second["path"], "Untitled 2.canvas");

    // Creation inside a folder, and exact path conflicts.
    fs::create_dir_all(app.vault_root().join("boards")).unwrap();
    let (status, _, folder_canvas) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/canvases",
                Some(json!({ "path": "boards" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(folder_canvas["path"], "boards/Untitled.canvas");

    let (status, _, exact) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/canvases",
                Some(json!({ "path": "boards/plan.canvas" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(exact["path"], "boards/plan.canvas");
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/canvases",
                Some(json!({ "path": "boards/plan.canvas" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // GET returns raw JSON + hash + mtime.
    let (status, _, loaded) = send(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/main/canvases?path=Untitled.canvas")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let first_hash = loaded["hash"].as_str().unwrap().to_string();
    assert_eq!(
        loaded["content"],
        "{\n  \"nodes\": [],\n  \"edges\": []\n}\n"
    );

    // Missing canvas is 404, bad paths are 400.
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/main/canvases?path=missing.canvas")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    for bad in [
        "../escape.canvas",
        "/etc/passwd.canvas",
        "note.md",
        "a\\b.canvas",
    ] {
        let uri = format!("/api/vaults/main/canvases?path={}", url_fragment(bad));
        let (status, _, _) = send(
            &app.router,
            with_cookie(
                Request::builder().uri(uri).body(Body::empty()).unwrap(),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "bad canvas path: {bad}");
    }

    // PUT with matching base hash writes the exact content.
    let content = "{\n  \"nodes\": [\n    {\n      \"id\": \"a1b2\",\n      \"type\": \"text\",\n      \"x\": 10,\n      \"y\": 20,\n      \"width\": 200,\n      \"height\": 100,\n      \"text\": \"hello\"\n    }\n  ],\n  \"edges\": []\n}\n";
    let (status, _, saved) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/canvases",
                Some(json!({
                    "path": "Untitled.canvas",
                    "content": content,
                    "baseHash": first_hash,
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "body: {saved}");
    assert_eq!(saved["content"], content);
    let second_hash = saved["hash"].as_str().unwrap().to_string();
    assert_ne!(first_hash, second_hash);
    assert_eq!(
        fs::read_to_string(app.vault_root().join("Untitled.canvas")).unwrap(),
        content
    );

    // Stale base hash conflicts and returns the current disk content.
    let (status, _, conflict) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/canvases",
                Some(json!({
                    "path": "Untitled.canvas",
                    "content": "{\"nodes\":[],\"edges\":[]}",
                    "baseHash": first_hash,
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(conflict["current"]["content"], content);
    assert_eq!(conflict["current"]["hash"], second_hash);
    assert_eq!(
        fs::read_to_string(app.vault_root().join("Untitled.canvas")).unwrap(),
        content
    );

    // Invalid JSON and invalid shapes are rejected with 400 and leave the file untouched.
    for bad_content in [
        "not json",
        "{ \"nodes\": [], \"edges\": {} }",
        "{ \"nodes\": [ { \"id\": \"x\", \"type\": \"text\", \"x\": \"left\", \"y\": 0, \"width\": 10, \"height\": 10, \"text\": \"\" } ], \"edges\": [] }",
    ] {
        let (status, _, body) = send(
            &app.router,
            with_cookie(
                json_request(
                    Method::PUT,
                    "/api/vaults/main/canvases",
                    Some(json!({
                        "path": "Untitled.canvas",
                        "content": bad_content,
                        "baseHash": second_hash,
                    })),
                ),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "bad content: {bad_content}");
        assert!(body["error"].is_string());
    }
    assert_eq!(
        fs::read_to_string(app.vault_root().join("Untitled.canvas")).unwrap(),
        content
    );
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/canvases",
                Some(json!({
                    "path": "Untitled.md",
                    "content": "{\"nodes\":[],\"edges\":[]}",
                    "baseHash": null,
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Creating via PUT with no base hash works, stale non-null hash conflicts.
    let (status, _, created_by_put) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/canvases",
                Some(json!({
                    "path": "fresh.canvas",
                    "content": "{\"nodes\":[],\"edges\":[]}",
                    "baseHash": null,
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(created_by_put["path"], "fresh.canvas");
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/canvases",
                Some(json!({
                    "path": "fresh.canvas",
                    "content": "{\"nodes\":[],\"edges\":[]}",
                    "baseHash": null,
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    #[cfg(unix)]
    {
        let outside = tempfile::tempdir().unwrap();
        let secret = outside.path().join("secret.canvas");
        fs::write(&secret, "{\"nodes\":[],\"edges\":[]}").unwrap();
        std::os::unix::fs::symlink(&secret, app.vault_root().join("escape.canvas")).unwrap();
        let (status, _, _) = send(
            &app.router,
            with_cookie(
                Request::builder()
                    .uri("/api/vaults/main/canvases?path=escape.canvas")
                    .body(Body::empty())
                    .unwrap(),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _, _) = send(
            &app.router,
            with_cookie(
                json_request(
                    Method::PUT,
                    "/api/vaults/main/canvases",
                    Some(json!({
                        "path": "escape.canvas",
                        "content": "{\"nodes\":[],\"edges\":[]}",
                        "baseHash": null,
                    })),
                ),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(
            fs::read_to_string(&secret).unwrap(),
            "{\"nodes\":[],\"edges\":[]}"
        );
    }
}

#[tokio::test]
async fn canvas_unknown_nodes_and_fields_round_trip() {
    let app = fixture();
    let original = r##"{
  "nodes": [
    {
      "id": "text1",
      "type": "text",
      "x": 100,
      "y": 80,
      "width": 260,
      "height": 120,
      "color": "3",
      "text": "hello **world**"
    },
    {
      "id": "file1",
      "type": "file",
      "x": 500,
      "y": 80,
      "width": 320,
      "height": 240,
      "color": "#5b82a6",
      "file": "Projects/Plan.md",
      "subpath": "#Goals"
    },
    {
      "id": "group1",
      "type": "group",
      "x": 40,
      "y": 40,
      "width": 800,
      "height": 500,
      "label": "Group label",
      "color": "4",
      "customField": { "nested": [1, 2, 3] }
    },
    {
      "id": "link1",
      "type": "link",
      "x": 0,
      "y": 0,
      "width": 200,
      "height": 100,
      "url": "https://example.com"
    }
  ],
  "edges": [
    {
      "id": "edge1",
      "fromNode": "text1",
      "toNode": "file1",
      "fromSide": "right",
      "toSide": "left",
      "color": "3",
      "label": "leads to",
      "foreignEdgeField": true
    }
  ],
  "metadata": { "obsidianVersion": "1.6.0" }
}
"##;
    fs::write(app.vault_root().join("obsidian.canvas"), original).unwrap();
    let cookie = login(&app.router).await;

    let (status, _, loaded) = send(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/main/canvases?path=obsidian.canvas")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(loaded["content"], original);
    let hash = loaded["hash"].as_str().unwrap().to_string();

    // No-op save must keep bytes untouched (unknown node types + unknown fields).
    let (status, _, saved) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::PUT,
                "/api/vaults/main/canvases",
                Some(json!({
                    "path": "obsidian.canvas",
                    "content": loaded["content"],
                    "baseHash": hash,
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "body: {saved}");
    assert_eq!(
        fs::read_to_string(app.vault_root().join("obsidian.canvas")).unwrap(),
        original
    );

    let parsed: Value = serde_json::from_str(loaded["content"].as_str().unwrap()).unwrap();
    assert_eq!(parsed["nodes"][2]["type"], "group");
    assert_eq!(
        parsed["nodes"][2]["customField"]["nested"],
        json!([1, 2, 3])
    );
    assert_eq!(parsed["edges"][0]["foreignEdgeField"], true);
    assert_eq!(parsed["metadata"]["obsidianVersion"], "1.6.0");
}

#[tokio::test]
async fn canvas_move_delete_copy_and_rename_propagation() {
    let app = fixture();
    app.write_note("notes/Target.md", "# Target\n");
    let original = r##"{
  "nodes": [
    {
      "id": "n1",
      "type": "file",
      "x": 10,
      "y": 20,
      "width": 300,
      "height": 200,
      "file": "notes/Target.md"
    },
    {
      "id": "n2",
      "type": "text",
      "x": 400,
      "y": 20,
      "width": 200,
      "height": 100,
      "text": "see [[Target]]",
      "extra": "kept"
    },
    {
      "id": "g1",
      "type": "group",
      "x": 0,
      "y": 0,
      "width": 700,
      "height": 300,
      "label": "Group"
    }
  ],
  "edges": [
    { "id": "e1", "fromNode": "n1", "toNode": "n2", "fromSide": "right", "toSide": "left" }
  ]
}
"##;
    fs::create_dir_all(app.vault_root().join("boards")).unwrap();
    fs::write(app.vault_root().join("boards/Board.canvas"), original).unwrap();
    let cookie = login(&app.router).await;

    // Moving the note rewrites the canvas file reference, preserving unknown fields.
    let (status, _, moved) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/move",
                Some(json!({
                    "path": "notes/Target.md",
                    "targetPath": "archive/Moved.md",
                    "updateLinks": true,
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "body: {moved}");
    assert_eq!(moved["path"], "archive/Moved.md");

    let on_disk: Value = serde_json::from_str(
        &fs::read_to_string(app.vault_root().join("boards/Board.canvas")).unwrap(),
    )
    .unwrap();
    assert_eq!(on_disk["nodes"][0]["file"], "archive/Moved.md");
    assert_eq!(on_disk["nodes"][1]["extra"], "kept");
    assert_eq!(on_disk["nodes"][2]["type"], "group");
    assert_eq!(on_disk["edges"][0]["fromNode"], "n1");

    // Renaming/moving a canvas through the notes move endpoint works and returns JSON.
    let (status, _, moved_canvas) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/move",
                Some(json!({
                    "path": "boards/Board.canvas",
                    "targetPath": "boards/Renamed.canvas",
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "body: {moved_canvas}");
    assert_eq!(moved_canvas["path"], "boards/Renamed.canvas");
    assert_eq!(moved_canvas["title"], "Renamed");
    assert!(!app.vault_root().join("boards/Board.canvas").exists());
    assert!(app.vault_root().join("boards/Renamed.canvas").is_file());

    // A move that changes the file kind is rejected.
    for (from, to) in [
        ("boards/Renamed.canvas", "boards/Renamed.md"),
        ("archive/Moved.md", "archive/Moved.canvas"),
    ] {
        let (status, _, _) = send(
            &app.router,
            with_cookie(
                json_request(
                    Method::POST,
                    "/api/vaults/main/notes/move",
                    Some(json!({ "path": from, "targetPath": to })),
                ),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "move {from} -> {to}");
    }

    // Copy a canvas.
    let (status, _, copied) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/notes/copy",
                Some(json!({
                    "path": "boards/Renamed.canvas",
                    "targetPath": "boards/Copy.canvas",
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "body: {copied}");
    assert_eq!(copied["path"], "boards/Copy.canvas");
    assert!(app.vault_root().join("boards/Copy.canvas").is_file());
    assert!(app.vault_root().join("boards/Renamed.canvas").is_file());

    // Delete a canvas to trash.
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::DELETE,
                "/api/vaults/main/notes?path=boards%2FCopy.canvas&mode=trash",
                None,
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(!app.vault_root().join("boards/Copy.canvas").exists());
    assert!(app
        .vault_root()
        .join(".topaz/trash/boards/Copy.canvas")
        .is_file());

    // And permanently.
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::DELETE,
                "/api/vaults/main/notes?path=boards%2FRenamed.canvas",
                None,
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(!app.vault_root().join("boards/Renamed.canvas").exists());
}

#[tokio::test]
async fn canvas_files_listed_and_excluded_from_graph() {
    let app = fixture();
    app.write_note("Note.md", "# Note\n");
    fs::write(
        app.vault_root().join("board.canvas"),
        r##"{
  "nodes": [
    { "id": "t1", "type": "text", "x": 0, "y": 0, "width": 200, "height": 100, "text": "[[Note]] #canvastag" }
  ],
  "edges": []
}
"##,
    )
    .unwrap();
    let cookie = login(&app.router).await;

    let (status, _, files) = send(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/main/files")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let entries = files["entries"].as_array().unwrap();
    let canvas_entry = entries
        .iter()
        .find(|entry| entry["path"] == "board.canvas")
        .expect("canvas entry in tree");
    assert_eq!(canvas_entry["kind"], "canvas");
    assert_eq!(canvas_entry["name"], "board.canvas");

    // Canvas content never enters the graph (no extra tag/link nodes).
    let (status, _, graph) = send(
        &app.router,
        with_cookie(
            Request::builder()
                .uri("/api/vaults/main/graph")
                .body(Body::empty())
                .unwrap(),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let nodes = graph["nodes"].as_array().unwrap();
    assert_eq!(nodes.len(), 1);
    assert_eq!(nodes[0]["id"], "Note.md");
    assert_eq!(graph["links"].as_array().unwrap().len(), 0);
    assert!(nodes
        .iter()
        .all(|node| !node["id"].as_str().unwrap().contains("canvas")));
    assert!(nodes.iter().all(|node| node["label"] != "#canvastag"));

    // Canvases require authentication like every other vault endpoint.
    let (status, _, _) = send(
        &app.router,
        Request::builder()
            .uri("/api/vaults/main/canvases?path=board.canvas")
            .body(Body::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn rename_folder_moves_children_and_rewrites_links_and_canvases() {
    let app = fixture();
    app.write_note("docs/Alpha.md", "# Alpha\n\n[[Beta]]\n");
    app.write_note("docs/sub/Beta.md", "# Beta\n");
    app.write_note(
        "other.md",
        "# Other\n\n[[docs/Alpha]] and [[docs/Alpha#Head|alias]] and ![[docs/Alpha]]\n",
    );
    fs::write(
        app.vault_root().join("board.canvas"),
        r##"{
  "nodes": [
    { "id": "n1", "type": "file", "file": "docs/Alpha.md", "x": 0, "y": 0, "width": 200, "height": 100 },
    { "id": "n2", "type": "file", "file": "other.md", "x": 300, "y": 0, "width": 200, "height": 100 }
  ],
  "edges": []
}
"##,
    )
    .unwrap();
    fs::create_dir_all(app.vault_root().join("archive")).unwrap();
    let cookie = login(&app.router).await;

    // Rename the folder and rewrite links/canvas refs.
    let (status, _, renamed) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/folders/rename",
                Some(json!({
                    "path": "docs",
                    "targetPath": "guides",
                    "updateLinks": true,
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(renamed["path"], "guides");
    assert!(app.vault_root().join("guides/Alpha.md").is_file());
    assert!(app.vault_root().join("guides/sub/Beta.md").is_file());
    assert!(!app.vault_root().join("docs").exists());

    let other = fs::read_to_string(app.vault_root().join("other.md")).unwrap();
    assert!(
        other.contains("[[guides/Alpha]] and [[guides/Alpha#Head|alias]] and ![[guides/Alpha]]"),
        "other.md links were not rewritten: {other}"
    );
    let alpha = fs::read_to_string(app.vault_root().join("guides/Alpha.md")).unwrap();
    assert!(
        alpha.contains("[[Beta]]"),
        "alpha.md links changed unexpectedly: {alpha}"
    );

    let canvas = fs::read_to_string(app.vault_root().join("board.canvas")).unwrap();
    let canvas_json: Value = serde_json::from_str(&canvas).unwrap();
    assert_eq!(canvas_json["nodes"][0]["file"], "guides/Alpha.md");
    assert_eq!(canvas_json["nodes"][1]["file"], "other.md");

    // Without updateLinks, the folder moves but links stay untouched.
    let (status, _, renamed) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/folders/rename",
                Some(json!({
                    "path": "guides",
                    "targetPath": "manual",
                    "updateLinks": false,
                })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(renamed["path"], "manual");
    assert!(app.vault_root().join("manual/Alpha.md").is_file());
    assert_eq!(
        fs::read_to_string(app.vault_root().join("other.md")).unwrap(),
        other
    );

    // Conflict with an existing target folder.
    let (status, _, _) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::POST,
                "/api/vaults/main/folders/rename",
                Some(json!({ "path": "manual", "targetPath": "archive" })),
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Cross-folder "renames", traversal, files and missing folders are rejected.
    for (from, to, expected) in [
        ("manual", "archive/manual", StatusCode::BAD_REQUEST),
        ("manual", "../escape", StatusCode::BAD_REQUEST),
        ("manual", ".topaz", StatusCode::BAD_REQUEST),
        ("other.md", "renamed.md", StatusCode::BAD_REQUEST),
        ("nope", "nope2", StatusCode::NOT_FOUND),
    ] {
        let (status, _, _) = send(
            &app.router,
            with_cookie(
                json_request(
                    Method::POST,
                    "/api/vaults/main/folders/rename",
                    Some(json!({ "path": from, "targetPath": to })),
                ),
                &cookie,
            ),
        )
        .await;
        assert_eq!(status, expected, "rename {from} -> {to}");
    }
    assert!(app.vault_root().join("manual/Alpha.md").is_file());
    assert!(!app.vault_root().join("archive/manual").exists());
}

#[tokio::test]
async fn search_matches_filenames_and_note_words() {
    let app = fixture();
    let cookie = login(&app.router).await;
    app.write_note(
        "Alpha.md",
        "# Alpha\n\nThe golden lighthouse keeps watch.\n",
    );
    app.write_note(
        "notes/Lighthouse.md",
        "# Lighthouse\n\nA beacon on the coast.\n",
    );
    app.write_note("notes/Weather.md", "# Weather\n\nStormy seas and rain.\n");
    app.write_note("cover.png", "not markdown");

    // Word search returns the note containing the word, with a snippet.
    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(Method::GET, "/api/vaults/main/search?q=golden", None),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let results = body["results"].as_array().unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0]["path"], "Alpha.md");
    assert_eq!(results[0]["title"], "Alpha");
    assert!(results[0]["snippet"].as_str().unwrap().contains("golden"));

    // Filename matches rank above body-only matches and mark filenameMatch.
    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(Method::GET, "/api/vaults/main/search?q=lighthouse", None),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let results = body["results"].as_array().unwrap();
    assert_eq!(results.len(), 2);
    assert_eq!(results[0]["path"], "notes/Lighthouse.md");
    assert_eq!(results[0]["filenameMatch"], true);
    assert_eq!(results[1]["path"], "Alpha.md");
    assert_eq!(results[1]["filenameMatch"], false);

    // Non-markdown files are searchable by filename too.
    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(Method::GET, "/api/vaults/main/search?q=cover", None),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let results = body["results"].as_array().unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0]["path"], "cover.png");
    assert_eq!(results[0]["filenameMatch"], true);
    assert_eq!(results[0]["snippet"], "");

    // Multiple terms can match across filename and body.
    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(
                Method::GET,
                "/api/vaults/main/search?q=Lighthouse+beacon",
                None,
            ),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let results = body["results"].as_array().unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0]["path"], "notes/Lighthouse.md");

    // Limit, empty query and auth guard.
    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(Method::GET, "/api/vaults/main/search?q=&limit=1", None),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["results"].as_array().unwrap().len(), 0);

    let (status, _, body) = send(
        &app.router,
        with_cookie(
            json_request(Method::GET, "/api/vaults/main/search?q=the&limit=1", None),
            &cookie,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(body["results"].as_array().unwrap().len() <= 1);

    let (status, _, _) = send(
        &app.router,
        json_request(Method::GET, "/api/vaults/main/search?q=the", None),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}
