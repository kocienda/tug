use std::collections::HashMap;

use tokio::sync::{broadcast, mpsc};
use tracing::{info, warn};
use tugcast_core::{ControlAction as A, FeedId, Frame};

use crate::control::send_control;
use crate::pages::{AddressedFrame, PageRegistry, PageTarget, parse_target};
use crate::router::LagPolicy;

/// Broadcast a `claude_auth_result` CONTROL frame from a resolved auth state.
/// Shared by the `check_auth` (probe) and `claude_sign_in` (login) actions so
/// both report login state to the deck in one shape. `tug_session_id` is echoed
/// when present so a per-card sign-in can resume the originating card.
fn broadcast_auth_result(
    cat: Option<broadcast::Sender<Frame>>,
    state: crate::feeds::claude_auth::AuthState,
    shell_auth_vars: &[&str],
    tug_session_id: Option<String>,
) {
    let Some(cat) = cat else { return };
    send_control(
        &cat,
        auth_result_body(state, shell_auth_vars, tug_session_id),
    );
}

/// The `claude_auth_result` body for a resolved auth state. Every logged-in
/// answer names its `loginSource`, and carries the Console profile and the
/// stored-subscription fact the deck warns from. Every answer, logged in or
/// not, names the auth variables the card's shell sets ([B05]): sessions
/// ignore them and `claude` in that shell uses them.
fn auth_result_body(
    state: crate::feeds::claude_auth::AuthState,
    shell_auth_vars: &[&str],
    tug_session_id: Option<String>,
) -> serde_json::Value {
    use crate::feeds::claude_auth::AuthState;
    // `reason` distinguishes the two signed-out cases so the gate can show
    // install guidance vs. a sign-in prompt: "claude_missing" (no CLI) vs
    // "logged_out" (CLI present, not signed in). `null` when logged in.
    //
    // `loggedIn` is three-valued on the wire, and the third value is the point:
    // `null` with reason "probe_failed" says the probe did not answer, which no
    // boolean could say. A `false` there would put a sign-in modal in front of
    // a user who may well be signed in, over a question nobody asked.
    let (logged_in, account, reason) = match state {
        AuthState::LoggedIn(info) => (serde_json::Value::Bool(true), Some(info), None),
        AuthState::ClaudeMissing => (serde_json::Value::Bool(false), None, Some("claude_missing")),
        AuthState::LoggedOut => (serde_json::Value::Bool(false), None, Some("logged_out")),
        AuthState::Unknown => (serde_json::Value::Null, None, Some("probe_failed")),
    };
    let account = account.unwrap_or_default();
    let profile = account.profile.as_ref().map(|p| {
        serde_json::json!({
            "name": p.name,
            "configDir": p.config_dir.to_string_lossy(),
            "authType": p.auth_type,
            "organizationId": p.organization_id,
            "workspaceId": p.workspace_id,
        })
    });
    serde_json::json!({
        "action": "claude_auth_result",
        "loggedIn": logged_in,
        "reason": reason,
        "tug_session_id": tug_session_id,
        "email": account.email,
        "subscriptionType": account.subscription_type,
        "authMethod": account.auth_method,
        "loginSource": reason.is_none().then(|| account.source.as_str()),
        "apiKeySource": account.api_key_source,
        "orgName": account.org_name,
        "planTier": account.plan_tier,
        "profile": profile,
        "subscriptionStored": account.subscription_stored,
        "shellAuthVars": shell_auth_vars,
    })
}

/// Probe the installed and newest-available Claude Code versions and broadcast
/// them as a `claude_version_result` CONTROL frame. The two lookups are
/// independent (one local process, one network fetch), so they run together and
/// each reports `null` on its own failure — a missing CLI still lets the row
/// name the newest release, and an offline machine still names what is
/// installed.
async fn broadcast_version_result(cat: Option<broadcast::Sender<Frame>>) {
    let (installed, latest) = tokio::join!(
        crate::feeds::claude_auth::installed_version(),
        crate::feeds::claude_auth::latest_version(),
    );
    let Some(cat) = cat else { return };
    let body = serde_json::json!({
        "action": "claude_version_result",
        "installed": installed,
        "latest": latest,
    });
    send_control(&cat, body);
}

/// The ChatGPT sign-in as the store holds it, read off the async runtime.
async fn openai_status() -> crate::feeds::openai_auth::AuthStatus {
    use crate::feeds::openai_auth;
    tokio::task::spawn_blocking(openai_auth::status)
        .await
        .unwrap_or(openai_auth::AuthStatus {
            signed_in: None,
            reason: Some("probe_failed"),
            ..openai_auth::AuthStatus::default()
        })
}

/// Broadcast the ChatGPT sign-in's state as an `openai_auth_result`, which
/// answers no sign-in.
async fn broadcast_openai_status(cat: &Option<broadcast::Sender<Frame>>) {
    let status = openai_status().await;
    send_if_listening(cat, crate::feeds::openai_auth::auth_result_body(&status));
}

/// Make a change to the OpenAI accounts, answer it, then broadcast the state
/// it left. `None` is a payload that could not be read. The payload is never
/// logged: adding a key carries one.
fn change_openai_account(
    cat: Option<broadcast::Sender<Frame>>,
    request: Option<crate::feeds::openai_auth::AccountRequest>,
) {
    let Some(request) = request else {
        warn!("dispatch_action: openai account change with an unreadable payload; dropped");
        return;
    };
    tokio::spawn(async move {
        use crate::feeds::openai_auth;
        match tokio::task::spawn_blocking(move || openai_auth::change_account(request)).await {
            Ok(body) => send_if_listening(&cat, body),
            Err(_) => warn!("openai account change task failed"),
        }
        broadcast_openai_status(&cat).await;
    });
}

/// Send one CONTROL frame, or drop it if nothing is listening.
fn send_if_listening(cat: &Option<broadcast::Sender<Frame>>, body: serde_json::Value) {
    if let Some(cat) = cat {
        send_control(cat, body);
    }
}

/// Run a Claude Code install or update the way [B08] has it: Tug fetches the
/// release itself and reports the bytes, and the official script is what
/// answers when the release channel does not.
///
/// `result_action` is the frame the wizard's row is waiting on —
/// `claude_install_result` for a first install, `claude_update_result` for an
/// update. The two differ in nothing but what the row says while it runs.
///
/// A resume is the same call: the partial file on disk is what makes it one,
/// so nothing here has to know whether it is starting or continuing. What the
/// deck reads off the first `claude_install_progress` frame is `received` — a
/// resume that answers 0 started over (a newer version, or a server that
/// ignored the range), which is the one thing the row has to say differently.
async fn run_claude_install(cat: Option<broadcast::Sender<Frame>>, result_action: &'static str) {
    use crate::feeds::claude_download::{self, FetchOutcome, StopReason};

    let token = claude_download::take_control();
    let dir = claude_download::download_dir();
    let platform = claude_download::platform();
    // The last thing the fetch reported, so a stop can say where it stopped
    // without the fetch having to hand its bookkeeping back.
    let last = std::sync::Arc::new(parking_lot::Mutex::new((0u64, 0u64, String::new())));

    let progress_cat = cat.clone();
    let progress_last = std::sync::Arc::clone(&last);
    let outcome = claude_download::fetch_binary(
        claude_download::DOWNLOAD_BASE_URL,
        &dir,
        &platform,
        &token,
        move |received, expected, version| {
            *progress_last.lock() = (received, expected, version.to_string());
            send_if_listening(
                &progress_cat,
                serde_json::json!({
                    "action": "claude_install_progress",
                    "received": received,
                    "expected": expected,
                    "version": version,
                }),
            );
        },
    )
    .await;
    claude_download::release_control(&token);

    let (ok, error) = match outcome {
        FetchOutcome::Ready { path, version } => {
            info!(%version, "claude install: verified, running the installer");
            claude_download::run_installer(&path).await
        }
        FetchOutcome::Stopped(reason) => {
            let (received, expected, version) = last.lock().clone();
            send_if_listening(
                &cat,
                serde_json::json!({
                    "action": "claude_download_stopped",
                    "reason": match reason {
                        StopReason::Paused => "paused",
                        StopReason::Cancelled => "cancelled",
                    },
                    "received": received,
                    "expected": expected,
                    "version": version,
                }),
            );
            // A stop is not a result: the row is paused or back at its offer,
            // and a `claude_install_result` would end the install it is still
            // holding. Nothing else is sent.
            return;
        }
        FetchOutcome::Failed(message) => (false, Some(message)),
        FetchOutcome::Unresolved => {
            // The release channel did not answer in a shape this can use. The
            // official script is unchanged and still knows how ([B08]); the
            // row runs its barber pole because there are no bytes to count.
            info!("claude install: falling back to the official script");
            send_if_listening(
                &cat,
                serde_json::json!({ "action": "claude_install_fallback" }),
            );
            crate::feeds::claude_auth::install().await
        }
    };

    send_if_listening(
        &cat,
        serde_json::json!({ "action": result_action, "ok": ok, "error": error }),
    );
    // Re-probe regardless — on success `claude` is now reachable.
    let (state, shell) = tokio::join!(
        crate::feeds::claude_auth::probe(),
        crate::feeds::claude_auth::shell_auth_vars(),
    );
    broadcast_auth_result(cat.clone(), state, &shell, None);
    // …and report what version that install landed, so the row names it
    // rather than staying blank until the next launch.
    broadcast_version_result(cat).await;
}

/// The card and the flag of a `body_dormant` tell, or `None` when either is
/// missing or the card id is empty.
fn parse_body_dormant(raw_payload: &[u8]) -> Option<(String, bool)> {
    let payload = serde_json::from_slice::<serde_json::Value>(raw_payload).ok()?;
    let card = payload.get("card_id")?.as_str().filter(|c| !c.is_empty())?;
    let dormant = payload.get("dormant")?.as_bool()?;
    Some((card.to_owned(), dormant))
}

/// Broadcast a `host_tools_result` CONTROL frame from a probed host.
///
/// The floor rides along rather than being restated in the deck, so the one
/// place that decides whether a git is old enough is `host_tools::meets_floor`
/// and the row only renders the answer.
fn broadcast_host_tools_result(
    cat: Option<broadcast::Sender<Frame>>,
    tools: crate::feeds::host_tools::HostTools,
) {
    let Some(cat) = cat else { return };
    let body = serde_json::json!({
        "action": "host_tools_result",
        "gitVersion": tools.git_version,
        "gitPath": tools.git_path,
        "developerDir": tools.developer_dir,
        "gitFloor": crate::feeds::host_tools::GIT_VERSION_FLOOR,
        "usable": tools.is_usable(),
    });
    send_control(&cat, body);
}

/// The router-owned state every ingress path hands to [`dispatch_action`].
///
/// Borrowed as a group so the three call sites (HTTP tell, WebSocket control
/// frame, UDS tell) pass one context instead of a widening argument list.
pub struct ActionContext<'a> {
    pub shutdown_tx: &'a mpsc::Sender<u8>,
    /// Used to look up the CONTROL broadcast sender.
    pub stream_outputs: &'a HashMap<FeedId, (broadcast::Sender<Frame>, LagPolicy)>,
    pub dev_state: &'a crate::dev::SharedDevState,
    pub pending_evals: &'a crate::router::PendingEvals,
    pub pending_asks: &'a crate::router::PendingAsks,
    pub shared_agent: &'a crate::shared_agent::SharedAgentHandle,
    /// The host app's control-socket line, for the one tell the host
    /// answers itself (`raise`).
    pub host_link: &'a crate::control::HostLink,
    /// The page lane every tell the catch-all forwards is published on.
    pub page_lane: &'a broadcast::Sender<AddressedFrame>,
    /// The live pages a tell's target is resolved against.
    pub pages: &'a PageRegistry,
    /// Where a tell with no `to` goes: the shell for the host and HTTP
    /// ingresses, every connection for one client reaching the others.
    pub default_to: PageTarget,
}

/// Dispatch an action received from any ingress path (HTTP tell, WebSocket control frame, UDS tell).
///
/// Classifies the action and routes it to the appropriate channel(s).
/// `raw_payload` is the full JSON body bytes, used to construct the Control frame for broadcasting.
///
/// NOTE: session-lifecycle actions (`spawn_session`, `close_session`,
/// `reset_session`) are handled upstream by `AgentSupervisor::handle_control`
/// in `feeds/agent_supervisor/` and never reach this function — per [D09]
/// the supervisor owns the per-session state machine, not the router.
pub async fn dispatch_action(action: &str, raw_payload: &[u8], ctx: &ActionContext<'_>) {
    let ActionContext {
        shutdown_tx,
        stream_outputs,
        dev_state: shared_dev_state,
        pending_evals,
        pending_asks,
        shared_agent,
        host_link,
        page_lane,
        pages,
        default_to: _,
    } = *ctx;
    match action.parse::<A>() {
        Ok(A::Relaunch) => {
            info!("dispatch_action: relaunch requested");
            let shared = shared_dev_state.clone();
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            let stx = shutdown_tx.clone();
            tokio::spawn(async move {
                if let Some(cat) = cat {
                    crate::control::handle_relaunch(shared, cat, stx).await;
                }
            });
        }
        Ok(A::Raise) => {
            // The host's own tell: a duplicate launch handing off to this
            // copy asks it to restore its window and come forward. It goes
            // to the app over the control socket and never to a page, which
            // could not un-minimise the window it lives in.
            if host_link.raise() {
                info!("dispatch_action: raise sent to the host");
            } else {
                info!("dispatch_action: raise with no host attached; dropped");
            }
        }
        Ok(A::EvalResponse) => {
            // Complete a pending eval request
            if let Ok(payload) = serde_json::from_slice::<serde_json::Value>(raw_payload) {
                if let Some(request_id) = payload.get("requestId").and_then(|r| r.as_str()) {
                    let mut pending = pending_evals.lock();
                    if let Some(tx) = pending.remove(request_id) {
                        let result = payload
                            .get("result")
                            .cloned()
                            .unwrap_or(serde_json::Value::Null);
                        let _ = tx.send(Ok(result));
                        info!(
                            "dispatch_action: eval-response completed for {}",
                            request_id
                        );
                    }
                }
            }
        }
        Ok(A::AskResponse) => {
            // Complete a pending ask request. Unlike eval-response, a missing
            // entry is unremarkable: the requester may have already timed out
            // and gone away, and the deck has no way to know that.
            if let Ok(payload) = serde_json::from_slice::<serde_json::Value>(raw_payload) {
                if let Some(request_id) = payload.get("requestId").and_then(|r| r.as_str()) {
                    let choice = payload
                        .get("choice")
                        .and_then(|c| c.as_str())
                        .unwrap_or_default()
                        .to_owned();
                    let mut pending = pending_asks.lock();
                    if let Some(tx) = pending.remove(request_id) {
                        let _ = tx.send(choice);
                        info!("dispatch_action: ask-response completed for {}", request_id);
                    }
                }
            }
        }
        Ok(A::CheckAuth) => {
            // App-level auth probe (no login): runs `claude auth status` and
            // broadcasts the result so the deck can gate at launch and before
            // the session picker without spawning a session.
            info!("dispatch_action: claude auth check requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                let (state, shell) = tokio::join!(
                    crate::feeds::claude_auth::probe(),
                    crate::feeds::claude_auth::shell_auth_vars(),
                );
                broadcast_auth_result(cat, state, &shell, None);
            });
        }
        Ok(A::CheckHostTools) => {
            // The host-tools probe: does this machine carry a git Tug can use?
            // Silent by construction — see `host_tools`'s module docs for why
            // the order matters — so it is safe to fire at launch, before the
            // wizard has said anything.
            info!("dispatch_action: host tools check requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                let tools = crate::feeds::host_tools::probe().await;
                broadcast_host_tools_result(cat, tools);
            });
        }
        Ok(A::BodyDormant) => {
            // The host's word on a hidden body ([B05]): its own clock, which
            // WebKit cannot freeze, has run the dormant delay since the hide,
            // or the body is shown again. tugcast takes it as the fact the
            // router reads, so a dormant body hears nothing of any session and
            // its quiet socket is not cut as a dead wire.
            match parse_body_dormant(raw_payload) {
                Some((card, dormant)) => {
                    if pages.set_card_dormant(&card, dormant) {
                        info!(card = %card, dormant, "dispatch_action: body dormancy declared");
                    }
                }
                None => warn!("dispatch_action: body_dormant without a card_id and a dormant flag"),
            }
        }
        Ok(A::OfferHostTools) => {
            // Ask macOS to install the Command Line Tools. `xcode-select
            // --install` returns as soon as Apple's panel is up, so its success
            // means the offer was made rather than that git has arrived — the
            // re-probe right after is what says whether it had already been
            // there all along (the "already installed" case), and the watch is
            // what settles the row when the user actually goes through with the
            // ~3 GB download. No timer asks "is git here yet?".
            info!("dispatch_action: host tools offer requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                let (ok, error) = crate::feeds::host_tools::offer_developer_tools().await;
                if let Some(cat) = &cat {
                    let body = serde_json::json!({
                        "action": "host_tools_offer_result",
                        "ok": ok,
                        "error": error,
                    });
                    send_control(cat, body);
                }
                let tools = crate::feeds::host_tools::probe().await;
                let settled = tools.is_usable();
                broadcast_host_tools_result(cat.clone(), tools);
                if ok && !settled {
                    // The install is running in Apple's own UI. Wait on the
                    // tools appearing, then say so once; a horizon that runs
                    // out simply drops the watch, and the row's Recheck covers
                    // the user who took longer or installed by hand.
                    if crate::feeds::host_tools::await_command_line_tools().await {
                        let tools = crate::feeds::host_tools::probe().await;
                        broadcast_host_tools_result(cat, tools);
                    }
                }
            });
        }
        Ok(A::InstallClaude | A::ClaudeDownloadResume) => {
            // Tug-managed install: fetch the release ourselves so the row can
            // draw a real bar, verify it, and hand the binary its own
            // `install` subcommand; the official script is the fallback when
            // the channel cannot be read ([B08]). A resume is the same call —
            // the partial file on disk is what makes it one ([B09]). Spawned
            // so dispatch returns while the download runs.
            info!(action, "dispatch_action: claude install requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            // Which row a resume belongs to is the deck's to say: the partial
            // file knows its bytes and its version, not whether the user
            // pressed Install or Update, and the two rows wait on different
            // result frames.
            let updating = serde_json::from_slice::<serde_json::Value>(raw_payload)
                .ok()
                .and_then(|v| v.get("update").and_then(serde_json::Value::as_bool))
                .unwrap_or(false);
            let result_action = if updating {
                "claude_update_result"
            } else {
                "claude_install_result"
            };
            tokio::spawn(run_claude_install(cat, result_action));
        }
        Ok(A::ClaudeDownloadPause) => {
            // Drop the in-flight request and keep the partial file ([B09]).
            // A press that lands after the last byte finds nothing running,
            // which is a no-op rather than an error.
            info!("dispatch_action: claude download pause requested");
            crate::feeds::claude_download::stop(crate::feeds::claude_download::StopReason::Paused);
        }
        Ok(A::ClaudeDownloadCancel) => {
            // Cancel is pause plus forgetting the bytes. The sweep runs
            // whether or not anything was in flight: cancelling an *already*
            // paused download is the case where nothing is, and the partial
            // is the only thing left to remove.
            info!("dispatch_action: claude download cancel requested");
            crate::feeds::claude_download::stop(
                crate::feeds::claude_download::StopReason::Cancelled,
            );
            let dir = crate::feeds::claude_download::download_dir();
            tokio::task::spawn_blocking(move || {
                crate::feeds::claude_download::discard_partials(&dir)
            });
        }
        Ok(A::CheckClaudeVersion) => {
            // Version probe for the wizard's install row: what is installed here
            // and what the `latest` channel is offering. Both are optional — a
            // missing CLI or an unreachable network answers `null` and the row
            // simply says less. Spawned so the network lookup never blocks
            // dispatch.
            info!("dispatch_action: claude version check requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                broadcast_version_result(cat).await;
            });
        }
        Ok(A::UpdateClaude) => {
            // Update in place: the download resolves the `latest` channel's
            // newest build, the same one the version row compares against, so
            // an update is the same operation as a first install — only the
            // reporting differs, so the wizard can say "Updating…" rather than
            // "Installing…". Re-probes the version pair afterward so the row
            // settles on what is now installed.
            info!("dispatch_action: claude update requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(run_claude_install(cat, "claude_update_result"));
        }
        Ok(A::ClaudeSignIn) => {
            // Drive `claude auth login` and report the result back so the
            // app-wide sheet (and the card that asked) can resume. login()
            // awaits the CLI's exit — the CLI blocks on its own browser OAuth
            // callback, so there's no polling. Spawned as a task so dispatch
            // returns promptly while the user completes sign-in in the browser.
            info!("dispatch_action: claude sign-in requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            let tug_session_id = serde_json::from_slice::<serde_json::Value>(raw_payload)
                .ok()
                .and_then(|v| {
                    v.get("tug_session_id")
                        .and_then(|s| s.as_str())
                        .map(str::to_owned)
                });
            tokio::spawn(async move {
                let state = crate::feeds::claude_auth::login().await;
                let shell = crate::feeds::claude_auth::shell_auth_vars().await;
                broadcast_auth_result(cat, state, &shell, tug_session_id);
            });
        }
        Ok(A::OpenaiCheck) => {
            // The ChatGPT sign-in, read from the store: no network, nothing
            // renewed, so it is safe to fire at launch.
            info!("dispatch_action: openai auth check requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                broadcast_openai_status(&cat).await;
            });
        }
        Ok(A::OpenaiSignIn) => {
            // Open the browser and wait on the loopback, for as long as the
            // user is there. A request made while one is waiting starts
            // nothing: the first one's page is brought forward, the deck is
            // told a sign-in is open, and the first one's result answers both.
            info!("dispatch_action: openai sign-in requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                use crate::feeds::openai_auth;
                match tokio::task::spawn_blocking(openai_auth::sign_in).await {
                    Ok(Some(outcome)) => {
                        send_if_listening(&cat, openai_auth::sign_in_result_body(&outcome));
                    }
                    Ok(None) => {
                        info!("openai sign-in already waiting; brought its page forward");
                        let status = openai_status().await;
                        send_if_listening(&cat, openai_auth::sign_in_open_body(&status));
                    }
                    Err(e) => {
                        // The task died, so no result is coming: say what
                        // there is, so the deck's row does not wait on it.
                        warn!(error = %e, "openai sign-in task failed");
                        let outcome = openai_auth::SignInOutcome {
                            status: openai_status().await,
                            error: Some("the login stopped unexpectedly".to_string()),
                            ..openai_auth::SignInOutcome::default()
                        };
                        send_if_listening(&cat, openai_auth::sign_in_result_body(&outcome));
                    }
                }
            });
        }
        Ok(A::OpenaiSignInCancel) => {
            // End the sign-in waiting on the browser; its own result reports
            // the cancel. With none waiting, the deck's row is answered here,
            // so a row whose sign-in already ended is not left busy.
            info!("dispatch_action: openai sign-in cancel requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                use crate::feeds::openai_auth;
                let was_waiting = tokio::task::spawn_blocking(openai_auth::cancel_sign_in)
                    .await
                    .unwrap_or(false);
                if !was_waiting {
                    let outcome = openai_auth::SignInOutcome {
                        status: openai_status().await,
                        cancelled: true,
                        ..openai_auth::SignInOutcome::default()
                    };
                    send_if_listening(&cat, openai_auth::sign_in_result_body(&outcome));
                }
            });
        }
        Ok(A::OpenaiSignOut) => {
            // The command's own outcome first, then the state it left, as
            // Claude's logout reports.
            info!("dispatch_action: openai sign-out requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                use crate::feeds::openai_auth;
                let outcome = tokio::task::spawn_blocking(openai_auth::sign_out).await;
                let mut body = serde_json::json!({"action": "openai_sign_out_result"});
                match outcome {
                    Ok(Ok(revoked)) => body["revoked"] = serde_json::json!(revoked),
                    Ok(Err(error)) => {
                        warn!(%error, "openai sign-out failed");
                        body["revoked"] = serde_json::json!(false);
                        body["error"] = serde_json::json!(error);
                    }
                    Err(e) => {
                        warn!(error = %e, "openai sign-out task failed");
                        body["revoked"] = serde_json::json!(false);
                    }
                }
                send_if_listening(&cat, body);
                broadcast_openai_status(&cat).await;
            });
        }
        Ok(A::OpenaiModels) => {
            // The account's listed models, for AI Model Settings. A failure
            // answers an empty list with the reason, so the settings can say
            // why they are empty.
            info!("dispatch_action: openai models requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                let Some(listed) = crate::feeds::openai_auth::models_for_broadcast().await else {
                    return;
                };
                let mut body = serde_json::json!({"action": "openai_models_result"});
                match listed {
                    Ok(models) => body["models"] = serde_json::json!(models),
                    Err(error) => {
                        body["models"] = serde_json::json!([]);
                        body["error"] = serde_json::json!(error);
                    }
                }
                send_if_listening(&cat, body);
            });
        }
        Ok(action @ (A::OpenaiAddKey | A::OpenaiRemoveKey | A::OpenaiChooseAccount)) => {
            // The user's own acts on the accounts Codex runs on. Nothing else
            // in Tug makes one.
            use crate::feeds::openai_auth::AccountRequest;
            info!(
                action = action.as_str(),
                "dispatch_action: openai account change requested"
            );
            let request = match action {
                A::OpenaiAddKey => AccountRequest::add_key(raw_payload),
                A::OpenaiChooseAccount => AccountRequest::choose(raw_payload),
                _ => Some(AccountRequest::RemoveKey),
            };
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            change_openai_account(cat, request);
        }
        Ok(A::CheckCodexVersion) => {
            // What `codex` is installed here, beside the oldest Tug runs
            // against, the newest it has captured, and the command to run
            // when it is missing or too old.
            info!("dispatch_action: codex version check requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                use crate::feeds::openai_auth;
                let version = openai_auth::codex_installed_version().await;
                let path = openai_auth::codex_path();
                let homebrew = tugcore::host_tools::has_homebrew();
                send_if_listening(
                    &cat,
                    openai_auth::version_result_body(&version, path.as_deref(), homebrew),
                );
            });
        }
        Ok(A::CheckGh) => {
            // Whether GitHub's `gh` is here and signed in, with the command
            // that fixes it when not. GitHub is asked its newest version only
            // when the payload says a command is on show that needs it.
            let read_version = serde_json::from_slice::<serde_json::Value>(raw_payload)
                .is_ok_and(|p| p["readVersion"] == true);
            info!(read_version, "dispatch_action: gh check requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                let body = crate::feeds::gh_setup::check(read_version).await;
                send_if_listening(&cat, body);
            });
        }
        Ok(A::CheckGlab) => {
            // Whether GitLab's `glab` is here and signed in, with the command
            // that fixes it when not.
            info!("dispatch_action: glab check requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                let body = crate::feeds::glab_setup::check().await;
                send_if_listening(&cat, body);
            });
        }
        Ok(A::ClaudeLogout) => {
            // Drive `claude auth logout`. Report the command's own success as a
            // `claude_logout_result` (so a failed logout surfaces an error
            // rather than a silent no-op), after re-probing and broadcasting
            // the resulting auth state — logged out on success — which reopens
            // ConfigureTug for the user to log back in. The state goes first so
            // the result's `stillLoggedIn` lands on a store that already holds
            // the login the logout left in place, which the deck names ([B03]).
            info!("dispatch_action: claude logout requested");
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            tokio::spawn(async move {
                // The source is read on both sides of the command so the log
                // says what the logout removed and what it left in place.
                let before = crate::feeds::claude_auth::probe().await;
                let outcome = crate::feeds::claude_auth::logout().await;
                let (state, shell) = tokio::join!(
                    crate::feeds::claude_auth::probe(),
                    crate::feeds::claude_auth::shell_auth_vars(),
                );
                let source_before = before.source_label();
                let source_after = state.source_label();
                if outcome.ok {
                    info!(
                        exit_code = ?outcome.exit_code,
                        stdout = %outcome.stdout_tail,
                        stderr = %outcome.stderr_tail,
                        source_before,
                        source_after,
                        "claude logout finished"
                    );
                } else {
                    warn!(
                        exit_code = ?outcome.exit_code,
                        stdout = %outcome.stdout_tail,
                        stderr = %outcome.stderr_tail,
                        error = ?outcome.error,
                        source_before,
                        source_after,
                        "claude logout failed"
                    );
                }
                let still_logged_in =
                    matches!(state, crate::feeds::claude_auth::AuthState::LoggedIn(_));
                broadcast_auth_result(cat.clone(), state, &shell, None);
                if let Some(cat) = &cat {
                    let body = serde_json::json!({
                        "action": "claude_logout_result",
                        "ok": outcome.ok,
                        "error": outcome.error,
                        "stillLoggedIn": still_logged_in,
                    });
                    send_control(cat, body);
                }
            });
        }
        Ok(A::SharedAgentClassify) => {
            let cat = stream_outputs
                .get(&FeedId::CONTROL)
                .map(|(tx, _)| tx.clone());
            let payload = serde_json::from_slice::<serde_json::Value>(raw_payload).ok();
            let text = payload
                .as_ref()
                .and_then(|v| v.get("text")?.as_str().map(str::to_owned));
            // The program's documentation, when the caller is driving the
            // grammar-bearing variant. Absent means the base classify wording.
            let grammar = payload
                .as_ref()
                .and_then(|v| v.get("grammar")?.as_str())
                .filter(|s| !s.is_empty())
                .map(str::to_owned);
            match text {
                Some(text) => crate::shared_agent::request_classification(
                    shared_agent.clone(),
                    cat,
                    text,
                    grammar,
                ),
                None => info!("dispatch_action: shared_agent_classify missing text"),
            }
        }
        // Everything else goes out on the page lane unchanged, addressed: an
        // action the supervisor or router owns that reached here without
        // them, and an action string tugcast does not know at all — the
        // second is how one client reaches another, so it is logged by name
        // rather than refused. The payload's own `to` names the target; a
        // tell without one goes to the ingress's default. A target no live
        // page answers is dropped and logged, never broadcast to nobody.
        parsed => {
            // Eval runs only through the gated `/api/eval`, which writes its
            // frame to the page lane itself. A frame named `eval` from any
            // ingress here — a tell, a page, the host — is never forwarded.
            if action == crate::diagnostics::EVAL_ACTION {
                warn!("dispatch_action: an `eval` frame outside /api/eval was refused");
                return;
            }
            if parsed.is_err() {
                info!(
                    action,
                    "dispatch_action: unmatched action string, forwarding"
                );
            } else {
                info!("dispatch_action: forwarding client action: {}", action);
            }
            let to = serde_json::from_slice::<serde_json::Value>(raw_payload)
                .ok()
                .and_then(|v| v.get("to").cloned());
            let target = match to {
                None | Some(serde_json::Value::Null) => Some(ctx.default_to.clone()),
                Some(to) => parse_target(&to),
            };
            let Some(target) = target else {
                info!(action, "dispatch_action: unreadable `to`; dropped");
                return;
            };
            match pages.resolve(&target) {
                Some(delivery) => {
                    let frame = Frame::new(FeedId::CONTROL, raw_payload.to_vec());
                    let _ = page_lane.send(AddressedFrame {
                        to: delivery,
                        frame,
                    });
                }
                None => info!(action, "dispatch_action: no page answers {target}; dropped"),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::feeds::claude_auth::{AccountInfo, AuthState, ConsoleProfile, LoginSource};

    #[test]
    fn an_auth_result_names_its_source_and_what_lies_beneath() {
        let body = auth_result_body(
            AuthState::LoggedIn(AccountInfo {
                email: Some("user@example.com".to_string()),
                subscription_type: Some("max".to_string()),
                auth_method: Some("claude.ai".to_string()),
                org_name: Some("Org".to_string()),
                plan_tier: Some("max_20x".to_string()),
                source: LoginSource::Subscription,
                profile: Some(Box::new(ConsoleProfile {
                    name: "default".to_string(),
                    config_dir: "/Users/user/.config/anthropic".into(),
                    auth_type: Some("user_oauth".to_string()),
                    organization_id: Some("org-1".to_string()),
                    workspace_id: None,
                })),
                subscription_stored: true,
                ..AccountInfo::default()
            }),
            &["ANTHROPIC_API_KEY"],
            None,
        );
        assert_eq!(body["loginSource"], "subscription");
        assert_eq!(body["orgName"], "Org");
        assert_eq!(body["planTier"], "max_20x");
        assert_eq!(body["subscriptionStored"], true);
        assert_eq!(body["profile"]["name"], "default");
        assert_eq!(
            body["profile"]["configDir"],
            "/Users/user/.config/anthropic"
        );
        assert_eq!(body["profile"]["organizationId"], "org-1");
        assert!(body["apiKeySource"].is_null());
        assert_eq!(
            body["shellAuthVars"],
            serde_json::json!(["ANTHROPIC_API_KEY"])
        );

        // A signed-out answer names no source, rather than `unknown`, which
        // would claim a login Tug merely cannot name.
        let out = auth_result_body(AuthState::LoggedOut, &[], None);
        assert_eq!(out["loggedIn"], false);
        assert!(out["loginSource"].is_null());
        assert!(out["profile"].is_null());
        assert_eq!(out["shellAuthVars"], serde_json::json!([]));
    }

    use super::*;
    use crate::pages::Delivery;

    /// Dispatch `payload` through the catch-all with `pages` and `default_to`,
    /// and return what reached the page lane and what reached CONTROL.
    async fn catch_all(
        payload: &[u8],
        pages: &PageRegistry,
        default_to: PageTarget,
    ) -> (Vec<AddressedFrame>, usize) {
        let (shutdown_tx, _) = mpsc::channel(1);
        let (client_action_tx, mut control_rx) = broadcast::channel(16);
        let dev_state = crate::dev::new_shared_dev_state();
        let (page_lane, mut lane_rx) = broadcast::channel::<AddressedFrame>(16);
        let mut stream_outputs = HashMap::new();
        stream_outputs.insert(FeedId::CONTROL, (client_action_tx, LagPolicy::Warn));
        let pending_evals = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));
        let pending_asks = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));

        // The action is the payload's own, as every ingress reads it; a
        // payload that names none is dispatched as `show-card`.
        let action = serde_json::from_slice::<serde_json::Value>(payload)
            .ok()
            .and_then(|v| v.get("action")?.as_str().map(str::to_owned))
            .unwrap_or_else(|| "show-card".to_owned());
        dispatch_action(
            &action,
            payload,
            &ActionContext {
                shutdown_tx: &shutdown_tx,
                stream_outputs: &stream_outputs,
                dev_state: &dev_state,
                pending_evals: &pending_evals,
                pending_asks: &pending_asks,
                shared_agent: &None,
                host_link: &crate::control::HostLink::default(),
                page_lane: &page_lane,
                pages,
                default_to,
            },
        )
        .await;

        let mut lane = Vec::new();
        while let Ok(frame) = lane_rx.try_recv() {
            lane.push(frame);
        }
        let mut control = 0;
        while control_rx.try_recv().is_ok() {
            control += 1;
        }
        (lane, control)
    }

    fn registry_with_shell_and_body() -> PageRegistry {
        let pages = PageRegistry::new();
        pages.register(
            4,
            &tugcast_core::PageIdentity {
                role: tugcast_core::PageRole::Shell,
                page_id: Some("s".into()),
                card_id: None,
            },
        );
        pages.register(
            6,
            &tugcast_core::PageIdentity {
                role: tugcast_core::PageRole::Body,
                page_id: Some("b".into()),
                card_id: Some("c1".into()),
            },
        );
        pages
    }

    /// A frame named `eval` from any ingress is never forwarded, whether a
    /// page sent it to every page or a tell named the shell.
    #[tokio::test]
    async fn an_eval_frame_is_never_forwarded() {
        let pages = registry_with_shell_and_body();
        for to in [PageTarget::All, PageTarget::Shell] {
            let (lane, control) = catch_all(
                br#"{"action":"eval","requestId":"r","code":"1"}"#,
                &pages,
                to,
            )
            .await;
            assert!(lane.is_empty(), "an eval frame reached a page");
            assert_eq!(control, 0);
        }
    }

    /// `raise` is the host's: it goes to the app over the control socket as
    /// a `raise` message, and no page hears it, though a shell is live.
    #[tokio::test]
    async fn a_raise_tell_goes_to_the_host_and_no_page() {
        let pages = registry_with_shell_and_body();
        let host_link = crate::control::HostLink::default();
        let (host_tx, mut host_rx) = mpsc::channel::<String>(4);
        host_link.attach(host_tx);
        let (shutdown_tx, _) = mpsc::channel(1);
        let (client_action_tx, mut control_rx) = broadcast::channel(16);
        let dev_state = crate::dev::new_shared_dev_state();
        let (page_lane, mut lane_rx) = broadcast::channel::<AddressedFrame>(16);
        let mut stream_outputs = HashMap::new();
        stream_outputs.insert(FeedId::CONTROL, (client_action_tx, LagPolicy::Warn));
        let pending_evals = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));
        let pending_asks = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));

        dispatch_action(
            "raise",
            br#"{"action":"raise"}"#,
            &ActionContext {
                shutdown_tx: &shutdown_tx,
                stream_outputs: &stream_outputs,
                dev_state: &dev_state,
                pending_evals: &pending_evals,
                pending_asks: &pending_asks,
                shared_agent: &None,
                host_link: &host_link,
                page_lane: &page_lane,
                pages: &pages,
                default_to: PageTarget::Shell,
            },
        )
        .await;

        let sent = host_rx.try_recv().expect("the host was sent a message");
        let message: serde_json::Value = serde_json::from_str(&sent).unwrap();
        assert_eq!(message, serde_json::json!({ "type": "raise" }));
        assert!(lane_rx.try_recv().is_err(), "no page is told");
        assert!(
            control_rx.try_recv().is_err(),
            "nothing goes out on CONTROL"
        );
    }

    /// With no host attached the tell is dropped, and still reaches no page.
    #[tokio::test]
    async fn a_raise_tell_without_a_host_reaches_no_page() {
        let pages = registry_with_shell_and_body();
        let host_link = crate::control::HostLink::default();
        assert!(!host_link.raise(), "nothing to send through");
        let (shutdown_tx, _) = mpsc::channel(1);
        let (client_action_tx, _control_rx) = broadcast::channel(16);
        let dev_state = crate::dev::new_shared_dev_state();
        let (page_lane, mut lane_rx) = broadcast::channel::<AddressedFrame>(16);
        let mut stream_outputs = HashMap::new();
        stream_outputs.insert(FeedId::CONTROL, (client_action_tx, LagPolicy::Warn));
        let pending_evals = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));
        let pending_asks = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));

        dispatch_action(
            "raise",
            br#"{"action":"raise"}"#,
            &ActionContext {
                shutdown_tx: &shutdown_tx,
                stream_outputs: &stream_outputs,
                dev_state: &dev_state,
                pending_evals: &pending_evals,
                pending_asks: &pending_asks,
                shared_agent: &None,
                host_link: &host_link,
                page_lane: &page_lane,
                pages: &pages,
                default_to: PageTarget::Shell,
            },
        )
        .await;

        assert!(lane_rx.try_recv().is_err(), "no page is told");
    }

    /// A host tell with no `to` reaches the shell alone, on the page lane,
    /// with its payload untouched; nothing goes out on CONTROL.
    #[tokio::test]
    async fn an_unknown_tell_goes_to_the_shell_on_the_page_lane() {
        let pages = registry_with_shell_and_body();
        let (lane, control) =
            catch_all(br#"{"action":"show-card"}"#, &pages, PageTarget::Shell).await;
        assert_eq!(lane.len(), 1);
        assert_eq!(lane[0].to, Delivery::Client(4));
        assert_eq!(lane[0].frame.feed_id, FeedId::CONTROL);
        assert_eq!(lane[0].frame.payload, br#"{"action":"show-card"}"#);
        assert_eq!(control, 0);
    }

    /// A payload's own `to` outranks the ingress default.
    #[tokio::test]
    async fn a_tell_names_its_own_target() {
        let pages = registry_with_shell_and_body();
        let (lane, _) = catch_all(
            br#"{"action":"show-card","to":"all"}"#,
            &pages,
            PageTarget::Shell,
        )
        .await;
        assert_eq!(lane[0].to, Delivery::All);
        let (lane, _) = catch_all(
            br#"{"action":"show-card","to":{"card":"c1"}}"#,
            &pages,
            PageTarget::Shell,
        )
        .await;
        assert_eq!(lane[0].to, Delivery::Client(6));
    }

    /// A target no live page answers is dropped, not broadcast to nobody.
    #[tokio::test]
    async fn a_tell_with_no_shell_is_dropped() {
        let (lane, control) = catch_all(
            br#"{"action":"show-card"}"#,
            &PageRegistry::new(),
            PageTarget::Shell,
        )
        .await;
        assert!(lane.is_empty());
        assert_eq!(control, 0);
    }

    /// An unmatched action still reaches the other clients: the WebSocket
    /// ingress's default is every connection.
    #[tokio::test]
    async fn a_client_action_still_reaches_every_client() {
        let pages = registry_with_shell_and_body();
        let (lane, _) = catch_all(br#"{"action":"show-card"}"#, &pages, PageTarget::All).await;
        assert_eq!(lane.len(), 1);
        assert_eq!(lane[0].to, Delivery::All);
        assert!(lane[0].to.admits(4) && lane[0].to.admits(6) && lane[0].to.admits(99));
    }

    /// The deck's answer reaches the waiting requester.
    #[tokio::test]
    async fn test_dispatch_ask_response_resolves_pending() {
        let (shutdown_tx, _) = mpsc::channel(1);
        let (client_action_tx, _rx) = broadcast::channel(16);
        let dev_state = crate::dev::new_shared_dev_state();
        let (page_lane, _lane_rx) = broadcast::channel::<AddressedFrame>(16);
        let pages = PageRegistry::new();

        let mut stream_outputs = HashMap::new();
        stream_outputs.insert(FeedId::CONTROL, (client_action_tx, LagPolicy::Warn));

        let pending_evals = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));
        let pending_asks: crate::router::PendingAsks =
            std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));

        let (tx, rx) = tokio::sync::oneshot::channel();
        pending_asks.lock().insert("req-1".to_owned(), tx);

        dispatch_action(
            "ask-response",
            br#"{"action":"ask-response","requestId":"req-1","choice":"run-background-only"}"#,
            &ActionContext {
                shutdown_tx: &shutdown_tx,
                stream_outputs: &stream_outputs,
                dev_state: &dev_state,
                pending_evals: &pending_evals,
                pending_asks: &pending_asks,
                shared_agent: &None,
                host_link: &crate::control::HostLink::default(),
                page_lane: &page_lane,
                pages: &pages,
                default_to: PageTarget::Shell,
            },
        )
        .await;

        assert_eq!(rx.await.unwrap(), "run-background-only");
        assert!(pending_asks.lock().is_empty());
    }

    /// The observability verbs answer in the shape the local-model verbs did
    /// ([P07]) — same action names but for the prefix, same fields — so the
    /// eval harness reads a verdict the same way it always has.
    #[tokio::test]
    async fn shared_agent_classify_broadcasts_a_parsed_verdict() {
        let (shutdown_tx, _) = mpsc::channel(1);
        let (client_action_tx, mut client_action_rx) = broadcast::channel(16);
        let dev_state = crate::dev::new_shared_dev_state();
        let (page_lane, _lane_rx) = broadcast::channel::<AddressedFrame>(16);
        let pages = PageRegistry::new();

        let mut stream_outputs = HashMap::new();
        stream_outputs.insert(FeedId::CONTROL, (client_action_tx, LagPolicy::Warn));

        let pending_evals = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));
        let pending_asks = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));
        let agent = Some(crate::shared_agent::test_support::scripted_aux_pool(Ok(
            "SHELL".to_string(),
        )));

        dispatch_action(
            "shared_agent_classify",
            br#"{"action":"shared_agent_classify","text":"ls -la"}"#,
            &ActionContext {
                shutdown_tx: &shutdown_tx,
                stream_outputs: &stream_outputs,
                dev_state: &dev_state,
                pending_evals: &pending_evals,
                pending_asks: &pending_asks,
                shared_agent: &agent,
                host_link: &crate::control::HostLink::default(),
                page_lane: &page_lane,
                pages: &pages,
                default_to: PageTarget::Shell,
            },
        )
        .await;

        // The verb answers on a spawned task, so the frame arrives after
        // dispatch returns.
        let frame =
            tokio::time::timeout(std::time::Duration::from_secs(5), client_action_rx.recv())
                .await
                .expect("a verdict frame arrives")
                .expect("broadcast alive");
        let body: serde_json::Value = serde_json::from_slice(&frame.payload).unwrap();
        assert_eq!(body["action"], "shared_agent_classify_result");
        assert_eq!(body["ok"], true);
        // Lowercased tugcast-side, so the deck only ever sees the two labels.
        assert_eq!(body["verdict"], "shell");
        assert!(body["error"].is_null());
    }

    /// With no agent built, the verb still answers — in the degraded shape
    /// every caller already handles ([P06]).
    #[tokio::test]
    async fn shared_agent_classify_without_an_agent_reports_unavailable() {
        let (shutdown_tx, _) = mpsc::channel(1);
        let (client_action_tx, mut client_action_rx) = broadcast::channel(16);
        let dev_state = crate::dev::new_shared_dev_state();
        let (page_lane, _lane_rx) = broadcast::channel::<AddressedFrame>(16);
        let pages = PageRegistry::new();

        let mut stream_outputs = HashMap::new();
        stream_outputs.insert(FeedId::CONTROL, (client_action_tx, LagPolicy::Warn));

        let pending_evals = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));
        let pending_asks = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));

        dispatch_action(
            "shared_agent_classify",
            br#"{"action":"shared_agent_classify","text":"ls -la"}"#,
            &ActionContext {
                shutdown_tx: &shutdown_tx,
                stream_outputs: &stream_outputs,
                dev_state: &dev_state,
                pending_evals: &pending_evals,
                pending_asks: &pending_asks,
                shared_agent: &None,
                host_link: &crate::control::HostLink::default(),
                page_lane: &page_lane,
                pages: &pages,
                default_to: PageTarget::Shell,
            },
        )
        .await;

        let frame =
            tokio::time::timeout(std::time::Duration::from_secs(5), client_action_rx.recv())
                .await
                .expect("a frame arrives")
                .expect("broadcast alive");
        let body: serde_json::Value = serde_json::from_slice(&frame.payload).unwrap();
        assert_eq!(body["action"], "shared_agent_classify_result");
        assert_eq!(body["ok"], false);
        assert!(body["verdict"].is_null());
        assert!(body["error"].is_string());
    }

    /// An answer for a request that already timed out is dropped, not a panic.
    #[tokio::test]
    async fn test_dispatch_ask_response_unknown_request_is_ignored() {
        let (shutdown_tx, _) = mpsc::channel(1);
        let (client_action_tx, _rx) = broadcast::channel(16);
        let dev_state = crate::dev::new_shared_dev_state();
        let (page_lane, _lane_rx) = broadcast::channel::<AddressedFrame>(16);
        let pages = PageRegistry::new();

        let mut stream_outputs = HashMap::new();
        stream_outputs.insert(FeedId::CONTROL, (client_action_tx, LagPolicy::Warn));

        let pending_evals = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));
        let pending_asks: crate::router::PendingAsks =
            std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));

        dispatch_action(
            "ask-response",
            br#"{"action":"ask-response","requestId":"gone","choice":"run-all"}"#,
            &ActionContext {
                shutdown_tx: &shutdown_tx,
                stream_outputs: &stream_outputs,
                dev_state: &dev_state,
                pending_evals: &pending_evals,
                pending_asks: &pending_asks,
                shared_agent: &None,
                host_link: &crate::control::HostLink::default(),
                page_lane: &page_lane,
                pages: &pages,
                default_to: PageTarget::Shell,
            },
        )
        .await;

        assert!(pending_asks.lock().is_empty());
    }

    /// The host's `body_dormant` tell reaches the registry the router reads
    /// ([B05]), and a malformed one changes nothing.
    #[tokio::test]
    async fn a_body_dormant_tell_marks_the_card_in_the_registry() {
        let pages = PageRegistry::new();
        let (shutdown_tx, _) = mpsc::channel(1);
        let (client_action_tx, _control_rx) = broadcast::channel(16);
        let dev_state = crate::dev::new_shared_dev_state();
        let (page_lane, _lane_rx) = broadcast::channel::<AddressedFrame>(16);
        let mut stream_outputs = HashMap::new();
        stream_outputs.insert(FeedId::CONTROL, (client_action_tx, LagPolicy::Warn));
        let pending_evals = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));
        let pending_asks = std::sync::Arc::new(parking_lot::Mutex::new(HashMap::new()));
        let ctx = ActionContext {
            shutdown_tx: &shutdown_tx,
            stream_outputs: &stream_outputs,
            dev_state: &dev_state,
            pending_evals: &pending_evals,
            pending_asks: &pending_asks,
            shared_agent: &None,
            host_link: &crate::control::HostLink::default(),
            page_lane: &page_lane,
            pages: &pages,
            default_to: PageTarget::Shell,
        };
        let tell = |payload: &'static [u8]| dispatch_action("body_dormant", payload, &ctx);

        tell(br#"{"action":"body_dormant","card_id":"c1","dormant":true}"#).await;
        assert!(pages.dormant_cards().borrow().contains("c1"));

        tell(br#"{"action":"body_dormant","card_id":"","dormant":false}"#).await;
        tell(br#"{"action":"body_dormant","card_id":"c1"}"#).await;
        assert!(
            pages.dormant_cards().borrow().contains("c1"),
            "a malformed tell is ignored"
        );

        tell(br#"{"action":"body_dormant","card_id":"c1","dormant":false}"#).await;
        assert!(!pages.dormant_cards().borrow().contains("c1"));
    }
}
