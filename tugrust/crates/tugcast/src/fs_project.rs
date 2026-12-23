//! HTTP handler for `POST /api/fs/project` — make a new project inside the
//! folder projects live in.
//!
//! One operation creates the folder and initializes the repository in it, so
//! there is no moment a caller can stop at with half of a project. It takes the
//! parent folder and a single folder name, and refuses a name that is already
//! there rather than adopting what it holds. When git fails, the folder made a
//! moment before is taken away again.
//!
//! This is apart from the Changes tab's Initialize, which works only on a
//! project that is already open; a new project cannot be open yet.
//!
//! Loopback-only, and both the parent and the new folder pass the
//! `guard_absolute_path` every `/api/fs` handler uses.

use std::future::Future;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use axum::extract::ConnectInfo;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{Value, json};
use tracing::warn;

use crate::fs_mkdir::io_error_kind;
use crate::fs_read::{fs_error, guard_absolute_path};
use crate::fs_stat::checkout_of;

/// Request body for `POST /api/fs/project`.
#[derive(Debug, Deserialize)]
pub(crate) struct ProjectRequest {
    /// The folder to make the project in.
    parent: String,
    /// The new folder's name.
    name: String,
}

type Refusal = (StatusCode, Value);

fn refused(error: &str) -> Refusal {
    fs_error(StatusCode::BAD_REQUEST, error)
}

/// Whether `name` is one folder's name. A leading dot is refused with the
/// rest: such a folder is hidden, and Tug passes over it when it lists the
/// projects in a folder.
fn is_folder_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 255
        && !name.starts_with('.')
        && !name.chars().any(|c| c == '/' || c.is_control())
}

/// Create the folder `name` in `parent`, and answer with its canonical path.
fn create_folder(parent: &str, name: &str) -> Result<PathBuf, Refusal> {
    let name = name.trim();
    if !is_folder_name(name) {
        return Err(refused("bad_name"));
    }
    let parent = guard_absolute_path(parent)?;
    if !parent.is_dir() {
        return Err(refused("not_found"));
    }
    // A repository made inside another is not what anybody asked for.
    if checkout_of(&parent, true).is_some() {
        return Err(refused("inside_project"));
    }
    let folder = guard_absolute_path(&parent.join(name).to_string_lossy())?;
    // `create_dir` refuses a name that is taken in the act of making it, so
    // nothing can slip in between a look and the making.
    std::fs::create_dir(&folder).map_err(|err| refused(io_error_kind(&err)))?;
    Ok(tugcore::pathform::resolve_to_claude_form(&folder))
}

/// Take away a folder whose repository could not be made: what git left, then
/// the folder itself if that was all it held.
fn remove_half_made(folder: &Path) {
    let _ = std::fs::remove_dir_all(folder.join(".git"));
    if let Err(err) = std::fs::remove_dir(folder) {
        warn!(path = %folder.display(), error = %err, "could not remove a half-made project");
    }
}

/// Create the folder and run `init` in it, or leave nothing behind.
async fn make_project<F, Fut>(request: ProjectRequest, init: F) -> Result<Value, Refusal>
where
    F: FnOnce(PathBuf) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    let folder = create_folder(&request.parent, &request.name)?;
    if let Err(detail) = init(folder.clone()).await {
        remove_half_made(&folder);
        return Err((
            StatusCode::INTERNAL_SERVER_ERROR,
            json!({ "error": "git_failed", "detail": detail }),
        ));
    }
    Ok(json!({ "path": folder }))
}

/// Handle `POST /api/fs/project`. Restricted to loopback.
pub(crate) async fn post_fs_project(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    axum::Json(request): axum::Json<ProjectRequest>,
) -> Response {
    if !addr.ip().is_loopback() {
        warn!("post_fs_project: rejected non-loopback connection from {addr}");
        return respond(Err(fs_error(StatusCode::FORBIDDEN, "denied")));
    }
    // A task of its own, so a caller that goes away part-way cannot leave a
    // folder with no repository in it.
    let made = tokio::spawn(async move {
        // The probe knows Apple's shim from a git; running the shim raises a
        // dialog. It is asked before anything is created.
        let usable =
            tokio::task::spawn_blocking(|| tugcore::host_tools::cached_probe().is_usable()).await;
        if !usable.unwrap_or(false) {
            return Err(refused("no_git"));
        }
        make_project(request, |folder| async move {
            crate::feeds::git::init_repository(&folder).await
        })
        .await
    });
    respond(
        made.await
            .unwrap_or_else(|_| Err(fs_error(StatusCode::INTERNAL_SERVER_ERROR, "internal"))),
    )
}

fn respond(result: Result<Value, Refusal>) -> Response {
    let (status, body) = match result {
        Ok(body) => (StatusCode::OK, body),
        Err(refusal) => refusal,
    };
    (status, axum::Json(body)).into_response()
}

// ── Unit tests ───────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = tugcore::pathform::resolve_to_claude_form(dir.path());
        (dir, root)
    }

    fn request(parent: &Path, name: &str) -> ProjectRequest {
        ProjectRequest {
            parent: parent.to_string_lossy().into_owned(),
            name: name.to_owned(),
        }
    }

    /// The refusal for `name` in `parent`, with an init that must not run.
    async fn refusal(parent: &Path, name: &str) -> String {
        let (_, body) = make_project(request(parent, name), |_| async {
            panic!("git ran for a refused name")
        })
        .await
        .unwrap_err();
        body["error"].as_str().unwrap().to_owned()
    }

    fn entries(folder: &Path) -> usize {
        std::fs::read_dir(folder).unwrap().count()
    }

    #[tokio::test]
    async fn a_name_becomes_a_folder_with_a_repository_in_it() {
        let (_dir, root) = scratch();
        let loopback = ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 1)));
        let made = post_fs_project(loopback, axum::Json(request(&root, " my app "))).await;
        assert_eq!(made.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(made.into_body(), usize::MAX)
            .await
            .unwrap();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body, json!({ "path": root.join("my app") }));
        let head = std::fs::read_to_string(root.join("my app/.git/HEAD")).unwrap();
        assert_eq!(head.trim(), "ref: refs/heads/main");
    }

    #[tokio::test]
    async fn anything_but_one_folder_name_is_refused() {
        let (_dir, root) = scratch();
        let long = "x".repeat(256);
        for name in [
            "", "  ", ".", "..", "a/b", "/tmp/a", "../a", ".hidden", "a\nb", &long,
        ] {
            assert_eq!(refusal(&root, name).await, "bad_name", "{name:?}");
        }
        assert_eq!(entries(&root), 0);
    }

    #[tokio::test]
    async fn a_name_that_exists_is_refused_and_left_as_it_was() {
        let (_dir, root) = scratch();
        std::fs::create_dir(root.join("empty")).unwrap();
        std::fs::write(root.join("file"), "x").unwrap();
        for name in ["empty", "file"] {
            assert_eq!(refusal(&root, name).await, "already_exists");
        }
        assert_eq!(entries(&root.join("empty")), 0);
        assert_eq!(std::fs::read_to_string(root.join("file")).unwrap(), "x");
    }

    #[tokio::test]
    async fn a_parent_that_is_absent_or_a_project_is_refused() {
        let (_dir, root) = scratch();
        assert_eq!(refusal(&root.join("gone"), "app").await, "not_found");
        assert!(!root.join("gone").exists());

        std::fs::create_dir_all(root.join("tug/.git")).unwrap();
        std::fs::create_dir(root.join("tug/src")).unwrap();
        for parent in ["tug", "tug/src"] {
            let refused = refusal(&root.join(parent), "app").await;
            assert_eq!(refused, "inside_project");
        }
        assert_eq!(refusal(Path::new("relative"), "app").await, "bad_path");
    }

    #[tokio::test]
    async fn a_failed_init_leaves_no_folder_and_says_why() {
        let (_dir, root) = scratch();
        let failed = make_project(request(&root, "app"), |folder| async move {
            std::fs::create_dir_all(folder.join(".git/objects")).unwrap();
            Err("fatal: no room".to_owned())
        })
        .await;
        let (_, body) = failed.unwrap_err();
        assert_eq!(
            body,
            json!({ "error": "git_failed", "detail": "fatal: no room" })
        );
        assert_eq!(entries(&root), 0);
    }

    #[tokio::test]
    async fn a_failed_init_keeps_what_somebody_else_put_there() {
        let (_dir, root) = scratch();
        let failed = make_project(request(&root, "app"), |folder| async move {
            std::fs::write(folder.join("notes.txt"), "x").unwrap();
            Err("fatal".to_owned())
        })
        .await;
        assert!(failed.is_err());
        assert!(root.join("app/notes.txt").exists());
    }

    #[tokio::test]
    async fn a_caller_that_is_not_on_this_mac_is_refused() {
        let (_dir, root) = scratch();
        let away = ConnectInfo(SocketAddr::from(([10, 0, 0, 1], 1)));
        let refused = post_fs_project(away, axum::Json(request(&root, "app"))).await;
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        assert_eq!(entries(&root), 0);
    }
}
