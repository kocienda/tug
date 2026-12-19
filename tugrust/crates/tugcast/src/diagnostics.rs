//! The Diagnostics switch: one per-instance tugbank domain that decides
//! whether this tugcast answers any probe, eval or marionette control.
//!
//! The domain is `dev.tugapp.diagnostics`. It holds an `enabled` key, the
//! master, and one key per tool whose control is a switch. Every gate in
//! tugcast reads it from the bank's in-memory cache at the moment a request
//! arrives, so there is one source and nothing to keep in step. The switch is
//! default off and persists across a relaunch; dev and release builds obey it
//! the same way.
//!
//! Three things live here:
//!
//! - The tool table, [`TOOLS`]: each tool's id, its control kind and, for a
//!   switch, whether it is on by default once the master is on.
//! - [`DiagnosticsState`], the reading of the domain, and [`check`], which
//!   gives a diagnostic route its verdict.
//! - The diagnostic sub-router's gate layer ([`gate`]), the refusal body it
//!   answers with, the write guard that keeps every caller but the deck from
//!   writing the domain ([`write_guard`]), and `GET /api/diagnostics`, the
//!   product route that reports the switch with it off.
//!
//! A change to the domain is observed with `on_domain_changed`
//! ([`watch_switch`]), which publishes the reading on a `watch` channel for
//! whatever must act on the switch's edges.

use std::collections::BTreeMap;
use std::sync::Arc;

use axum::Extension;
use axum::extract::{Path, Request, State};
use axum::http::{Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use tracing::{info, warn};
use tugbank_core::{CallbackHandle, DomainSnapshot, TugbankClient, Value};

use crate::auth::SharedAuthState;

/// The tugbank domain the switch lives in.
pub(crate) const DIAGNOSTICS_DOMAIN: &str = "dev.tugapp.diagnostics";

/// The master key. Absent or false means every diagnostic is refused.
pub(crate) const ENABLED_KEY: &str = "enabled";

/// How a tool is controlled from its row in Settings → Diagnostics.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum ToolKind {
    /// Its own key in the domain; on with the master when `default_on`.
    Switch,
    /// Shows a state the app reads from elsewhere; it has no key.
    State,
    /// A one-shot act the row performs; it has no key.
    Button,
}

/// One diagnostic tool.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Tool {
    pub id: &'static str,
    pub kind: ToolKind,
    /// For a switch: whether it is on when the master is on and its key has
    /// never been written. Meaningless for any other kind.
    pub default_on: bool,
}

const fn switch(id: &'static str, default_on: bool) -> Tool {
    Tool {
        id,
        kind: ToolKind::Switch,
        default_on,
    }
}

const fn state(id: &'static str) -> Tool {
    Tool {
        id,
        kind: ToolKind::State,
        default_on: false,
    }
}

const fn button(id: &'static str) -> Tool {
    Tool {
        id,
        kind: ToolKind::Button,
        default_on: false,
    }
}

pub(crate) const RUN_CODE: &str = "run-code";
pub(crate) const DRIVE_DECK: &str = "drive-deck";
pub(crate) const DECK_READINGS: &str = "deck-readings";
pub(crate) const PAGE_LIST: &str = "page-list";
pub(crate) const HOST_STATE: &str = "host-state";
pub(crate) const LEDGER_READINGS: &str = "ledger-readings";

/// Every diagnostic tool, in the order Settings shows them. A new tool is a
/// new entry here and a new row in the deck's manifest, never a redesign.
pub(crate) const TOOLS: &[Tool] = &[
    switch(RUN_CODE, true),
    switch(DRIVE_DECK, true),
    switch(DECK_READINGS, true),
    switch(PAGE_LIST, true),
    switch(HOST_STATE, true),
    switch(LEDGER_READINGS, true),
    switch("motion-recording", false),
    switch("still-loops", false),
    switch("trace-all-kinds", false),
    state("webkit-features"),
    state("update-feed"),
    state("test-harness"),
    button("capture-frames"),
    button("devtools"),
];

/// The tool a diagnostic route answers to. `None` for a path that is not a
/// diagnostic route, which the gate then refuses rather than guesses at.
pub(crate) fn tool_for_route(path: &str) -> Option<&'static str> {
    match path {
        "/api/eval" => Some(RUN_CODE),
        "/api/pages" => Some(PAGE_LIST),
        "/api/host/state" => Some(HOST_STATE),
        "/api/ink-census" | "/api/changesets" => Some(LEDGER_READINGS),
        _ => None,
    }
}

fn tool(id: &str) -> Option<&'static Tool> {
    TOOLS.iter().find(|t| t.id == id)
}

/// A stored value read as a switch. A bool is itself; the strings `"1"` and
/// `"true"` are on, so a value written by hand with the `tugbank` CLI reads
/// as it was meant. Anything else is off.
fn as_switch(value: &Value) -> Option<bool> {
    match value {
        Value::Bool(b) => Some(*b),
        Value::String(s) => Some(s == "1" || s == "true"),
        Value::I64(n) => Some(*n != 0),
        _ => None,
    }
}

/// One reading of the diagnostics domain.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct DiagnosticsState {
    /// The master.
    pub enabled: bool,
    /// Each switch tool's own key, as written. A tool with no entry takes its
    /// default.
    pub written: BTreeMap<String, bool>,
}

impl DiagnosticsState {
    pub(crate) fn from_snapshot(snapshot: &DomainSnapshot) -> Self {
        let enabled = snapshot
            .get(ENABLED_KEY)
            .and_then(as_switch)
            .unwrap_or(false);
        let written = TOOLS
            .iter()
            .filter(|t| t.kind == ToolKind::Switch)
            .filter_map(|t| {
                snapshot
                    .get(t.id)
                    .and_then(as_switch)
                    .map(|on| (t.id.to_owned(), on))
            })
            .collect();
        Self { enabled, written }
    }

    /// Read the domain from the bank's cache. No bank means no switch, and a
    /// bank that cannot be read is read as off: a gate never opens on doubt.
    pub(crate) fn read(bank: Option<&TugbankClient>) -> Self {
        let Some(bank) = bank else {
            return Self::default();
        };
        match bank.read_domain(DIAGNOSTICS_DOMAIN) {
            Ok(snapshot) => Self::from_snapshot(&snapshot),
            Err(e) => {
                warn!("diagnostics: the switch could not be read, so it reads as off: {e}");
                Self::default()
            }
        }
    }

    /// Whether a switch tool is on with the master on: its key, or its default.
    fn tool_setting(&self, tool: &Tool) -> bool {
        self.written
            .get(tool.id)
            .copied()
            .unwrap_or(tool.default_on)
    }

    /// Whether `id` answers now: the master is on, and the tool's own switch
    /// is too. A tool with no switch of its own answers with the master.
    pub(crate) fn tool_on(&self, id: &str) -> bool {
        if !self.enabled {
            return false;
        }
        match tool(id) {
            Some(t) if t.kind == ToolKind::Switch => self.tool_setting(t),
            Some(_) => true,
            None => false,
        }
    }
}

/// Why a diagnostic was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Refusal {
    /// The master is off.
    DiagnosticsOff,
    /// The master is on and this tool's switch is off.
    ToolOff,
}

impl Refusal {
    fn reason(self) -> &'static str {
        match self {
            Refusal::DiagnosticsOff => "diagnostics-off",
            Refusal::ToolOff => "tool-off",
        }
    }
}

/// The action name of an eval frame. Only the gated `/api/eval` handler ever
/// sends one: `dispatch_action` refuses to forward it from any ingress, so a
/// tell or a CONTROL frame named `eval` runs nothing.
pub(crate) const EVAL_ACTION: &str = "eval";

/// The scripting vocabulary: the actions an outside process may send through
/// `POST /api/tell` with Diagnostics off. Each is something the app would
/// answer over AppleScript, and each handler was read to confirm it does what
/// its name says and nothing more. Every other action through the tell is the
/// "Drive the deck" diagnostic: `reload`, `reload-all-modules`, `source-tree`,
/// `run-card-command`, `delete-space-confirmed`, `configure-tug` (it stops
/// live turns), every server reply name, and any name not listed here.
pub(crate) const SCRIPTING_VOCABULARY: &[&str] = &[
    // The app.
    "quit-application",
    "logout",
    "raise",
    "reveal-settings",
    // Cards and panes.
    "show-card",
    "close-card",
    "close-pane-by-id",
    "focus-session-card",
    "reveal-session-changes",
    // Themes.
    "set-theme",
    "next-theme",
    "apply-theme-to-all-workspaces",
    // The sidebars.
    "toggle-jots",
    "toggle-arcs",
    "toggle-cards",
    "toggle-layout",
    "toggle-overview",
    "toggle-lookout",
    "toggle-rail",
    "reveal-arcs",
    // Layout and focus.
    "set-imposition",
    "assign-slot",
    "nudge-slot-selection",
    "next-keyboard-focus",
    "previous-keyboard-focus",
];

/// The prefix of the changeset verbs `tugtool claim` and `disclaim` send.
const CHANGESET_PREFIX: &str = "changeset_";

/// Whether a tell of `action` with `payload` is in the scripting vocabulary.
/// `show-card` is, except for the DevTools card, which is itself a diagnostic.
pub(crate) fn is_scripting_tell(action: &str, payload: &serde_json::Value) -> bool {
    if action.starts_with(CHANGESET_PREFIX) {
        return true;
    }
    if action == "show-card"
        && payload.get("component").and_then(|c| c.as_str()) == Some("devtools")
    {
        return false;
    }
    SCRIPTING_VOCABULARY.contains(&action)
}

/// The verdict for a tell: a scripting action always passes, anything else
/// needs "Drive the deck".
pub(crate) fn tell_verdict(
    state: &DiagnosticsState,
    action: &str,
    payload: &serde_json::Value,
) -> Result<(), Refusal> {
    if is_scripting_tell(action, payload) {
        Ok(())
    } else {
        check(state, DRIVE_DECK)
    }
}

/// Read the switch off the async path: the cache read can load the domain
/// from the database the first time, so it runs on the blocking pool.
pub(crate) async fn read_switch(bank: Option<Arc<TugbankClient>>) -> DiagnosticsState {
    match bank {
        Some(bank) => tokio::task::spawn_blocking(move || DiagnosticsState::read(Some(&bank)))
            .await
            .unwrap_or_default(),
        None => DiagnosticsState::default(),
    }
}

/// The verdict for `tool` under `state`.
pub(crate) fn check(state: &DiagnosticsState, tool: &str) -> Result<(), Refusal> {
    if !state.enabled {
        Err(Refusal::DiagnosticsOff)
    } else if state.tool_on(tool) {
        Ok(())
    } else {
        Err(Refusal::ToolOff)
    }
}

/// The name a refusal gives the instance, so the reader knows which app's
/// Settings to open when several are running.
fn instance_name() -> String {
    tugcore::instance::instance_id().unwrap_or_else(|| "this instance".to_owned())
}

/// The sentence a refusal carries. `tugtool` prints it as it stands.
pub(crate) fn refusal_message(refusal: Refusal, tool: &str) -> String {
    let instance = instance_name();
    match refusal {
        Refusal::DiagnosticsOff => format!(
            "Diagnostics are off in Tug ({instance}). Turn them on in Settings → Diagnostics."
        ),
        Refusal::ToolOff => format!(
            "The \"{tool}\" diagnostic is off in Tug ({instance}). Turn it on in Settings → Diagnostics."
        ),
    }
}

/// The JSON refusal: a 403 distinct from `api_gate`'s plain-text one, so a
/// caller can tell "the switch is off" from "you are not allowed here".
pub(crate) fn refusal_response(refusal: Refusal, tool: &str) -> Response {
    (
        StatusCode::FORBIDDEN,
        axum::Json(serde_json::json!({
            "status": "refused",
            "reason": refusal.reason(),
            "tool": tool,
            "message": refusal_message(refusal, tool),
        })),
    )
        .into_response()
}

/// The gate layer over the diagnostic sub-router. Every route under it needs
/// the master and its own tool's switch, read from the bank's cache as the
/// request arrives.
pub(crate) async fn gate(
    State(bank): State<Option<Arc<TugbankClient>>>,
    request: Request,
    next: Next,
) -> Response {
    let path = request.uri().path().to_owned();
    let Some(tool) = tool_for_route(&path) else {
        // A route under this layer that the table does not name would answer
        // to no switch at all, so it answers to none.
        warn!(path, "diagnostics: a gated route has no tool; refused");
        return refusal_response(Refusal::DiagnosticsOff, "unknown");
    };
    match check(&read_switch(bank).await, tool) {
        Ok(()) => next.run(request).await,
        Err(refusal) => refusal_response(refusal, tool),
    }
}

/// The write guard on `/api/defaults`. A write to the diagnostics domain is
/// refused unless it carries the deck's session cookie, so the switch is the
/// user's to throw in Settings and never a loopback caller's to throw for
/// itself. Every other domain passes untouched. The domain is read from the
/// route's decoded `{domain}` parameter, the one the handler writes to, so a
/// percent-escaped spelling of it is the same domain here as there.
pub(crate) async fn write_guard(
    State(auth): State<SharedAuthState>,
    Path(params): Path<BTreeMap<String, String>>,
    request: Request,
    next: Next,
) -> Response {
    let writes = request.method() == Method::PUT || request.method() == Method::DELETE;
    if writes
        && params.get("domain").map(String::as_str) == Some(DIAGNOSTICS_DOMAIN)
        && !crate::auth::validate_request_session(request.headers(), &auth)
    {
        warn!(
            path = request.uri().path(),
            "diagnostics: a write to the switch without the deck's session was refused"
        );
        return (
            StatusCode::FORBIDDEN,
            axum::Json(serde_json::json!({
                "status": "refused",
                "reason": "deck-only",
                "message": format!(
                    "Diagnostics in Tug ({}) are turned on and off only in Settings → Diagnostics.",
                    instance_name()
                ),
            })),
        )
            .into_response();
    }
    next.run(request).await
}

/// One tool as `GET /api/diagnostics` reports it.
#[derive(Debug, Serialize)]
struct ToolReport {
    id: &'static str,
    kind: ToolKind,
    /// Whether it answers now.
    on: bool,
    /// For a switch: its setting under the master, written or default.
    #[serde(skip_serializing_if = "Option::is_none")]
    setting: Option<bool>,
}

/// The body of `GET /api/diagnostics`.
pub(crate) fn report(state: &DiagnosticsState) -> serde_json::Value {
    let tools: Vec<ToolReport> = TOOLS
        .iter()
        .map(|t| ToolReport {
            id: t.id,
            kind: t.kind,
            on: state.tool_on(t.id),
            setting: (t.kind == ToolKind::Switch).then(|| state.tool_setting(t)),
        })
        .collect();
    serde_json::json!({
        "status": "ok",
        "instance": instance_name(),
        "enabled": state.enabled,
        "tools": tools,
    })
}

/// Handle `GET /api/diagnostics`: a product route, answered with the switch
/// off, that says whether it is on and what each tool would do.
pub(crate) async fn get_diagnostics(bank: Option<Extension<Arc<TugbankClient>>>) -> Response {
    let state = read_switch(bank.map(|Extension(bank)| bank)).await;
    (StatusCode::OK, axum::Json(report(&state))).into_response()
}

/// Observe the switch: publish each new reading of the domain on a `watch`
/// channel, and log its edges. The handle must be held for as long as the
/// observation should last.
pub(crate) fn watch_switch(
    bank: &TugbankClient,
) -> (
    CallbackHandle,
    tokio::sync::watch::Receiver<DiagnosticsState>,
) {
    let initial = DiagnosticsState::read(Some(bank));
    if initial.enabled {
        info!("diagnostics are on at launch");
    }
    let (tx, rx) = tokio::sync::watch::channel(initial);
    let handle = bank.on_domain_changed(move |domain, snapshot| {
        if domain != DIAGNOSTICS_DOMAIN {
            return;
        }
        let next = DiagnosticsState::from_snapshot(snapshot);
        tx.send_if_modified(|current| {
            if *current == next {
                return false;
            }
            if current.enabled != next.enabled {
                info!(
                    "diagnostics turned {}",
                    if next.enabled { "on" } else { "off" }
                );
            }
            *current = next;
            true
        });
    });
    (handle, rx)
}

/// End every eval in flight: each waiting caller gets `refusal`, and the map
/// is left empty, so an `eval-response` that arrives later matches nothing
/// and is dropped.
pub(crate) fn drain_evals(pending: &crate::router::PendingEvals, refusal: Refusal) -> usize {
    let drained: Vec<_> = pending.lock().drain().collect();
    let count = drained.len();
    for (_, tx) in drained {
        let _ = tx.send(Err(refusal));
    }
    count
}

/// Act on the switch's edges until `cancel`: when "Run code in Tug" stops
/// answering, the evals still waiting are refused rather than left to time
/// out or be answered by a page that should no longer run them; and each
/// change of the master is told to the app, whose own doors answer to it.
pub(crate) async fn run_switch_edges(
    mut readings: tokio::sync::watch::Receiver<DiagnosticsState>,
    pending_evals: crate::router::PendingEvals,
    host_link: crate::control::HostLink,
    cancel: tokio_util::sync::CancellationToken,
) {
    let mut told = readings.borrow().enabled;
    loop {
        tokio::select! {
            _ = cancel.cancelled() => return,
            changed = readings.changed() => {
                if changed.is_err() {
                    return;
                }
                let state = readings.borrow_and_update().clone();
                if state.enabled != told {
                    told = state.enabled;
                    host_link.diagnostics(told);
                }
                if let Err(refusal) = check(&state, RUN_CODE) {
                    let drained = drain_evals(&pending_evals, refusal);
                    if drained > 0 {
                        info!(drained, "diagnostics: evals in flight refused as the switch went off");
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot(pairs: &[(&str, Value)]) -> DomainSnapshot {
        pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), v.clone()))
            .collect()
    }

    #[test]
    fn an_empty_domain_is_off_and_refuses_every_tool() {
        let state = DiagnosticsState::from_snapshot(&DomainSnapshot::new());
        for t in TOOLS {
            assert!(
                !state.tool_on(t.id),
                "{} answered with the master off",
                t.id
            );
            assert_eq!(check(&state, t.id), Err(Refusal::DiagnosticsOff));
        }
    }

    #[test]
    fn the_master_turns_on_each_switch_at_its_default() {
        let state = DiagnosticsState::from_snapshot(&snapshot(&[(ENABLED_KEY, Value::Bool(true))]));
        for t in TOOLS {
            let expected = match t.kind {
                ToolKind::Switch => t.default_on,
                _ => true,
            };
            assert_eq!(state.tool_on(t.id), expected, "{}", t.id);
        }
        assert!(state.tool_on(RUN_CODE));
        assert!(!state.tool_on("motion-recording"));
    }

    #[test]
    fn a_tool_key_overrides_its_default_only_under_the_master() {
        let off = snapshot(&[
            (ENABLED_KEY, Value::Bool(true)),
            (RUN_CODE, Value::Bool(false)),
        ]);
        let state = DiagnosticsState::from_snapshot(&off);
        assert_eq!(check(&state, RUN_CODE), Err(Refusal::ToolOff));

        let master_off = snapshot(&[("motion-recording", Value::Bool(true))]);
        let state = DiagnosticsState::from_snapshot(&master_off);
        assert_eq!(
            check(&state, "motion-recording"),
            Err(Refusal::DiagnosticsOff)
        );
    }

    #[test]
    fn a_hand_written_string_reads_as_meant() {
        let state = DiagnosticsState::from_snapshot(&snapshot(&[(
            ENABLED_KEY,
            Value::String("true".into()),
        )]));
        assert!(state.enabled);
        let state = DiagnosticsState::from_snapshot(&snapshot(&[(
            ENABLED_KEY,
            Value::String("no".into()),
        )]));
        assert!(!state.enabled);
    }

    #[test]
    fn an_unknown_tool_never_answers() {
        let state = DiagnosticsState::from_snapshot(&snapshot(&[(ENABLED_KEY, Value::Bool(true))]));
        assert!(!state.tool_on("no-such-tool"));
    }

    #[test]
    fn every_gated_route_names_a_known_switch() {
        for path in [
            "/api/eval",
            "/api/pages",
            "/api/host/state",
            "/api/ink-census",
            "/api/changesets",
        ] {
            let id = tool_for_route(path).expect(path);
            assert_eq!(tool(id).map(|t| t.kind), Some(ToolKind::Switch), "{path}");
        }
    }

    #[test]
    fn tool_ids_are_unique() {
        let mut ids: Vec<_> = TOOLS.iter().map(|t| t.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), TOOLS.len());
    }

    #[test]
    fn the_refusal_names_the_section() {
        let off = refusal_message(Refusal::DiagnosticsOff, RUN_CODE);
        assert!(off.contains("Settings → Diagnostics"), "{off}");
        let tool_off = refusal_message(Refusal::ToolOff, RUN_CODE);
        assert!(tool_off.contains("\"run-code\""), "{tool_off}");
    }

    #[test]
    fn the_report_carries_every_tool_with_the_switch_off() {
        let body = report(&DiagnosticsState::default());
        assert_eq!(body["enabled"], false);
        let tools = body["tools"].as_array().unwrap();
        assert_eq!(tools.len(), TOOLS.len());
        assert!(tools.iter().all(|t| t["on"] == false));
        let run_code = tools.iter().find(|t| t["id"] == RUN_CODE).unwrap();
        assert_eq!(run_code["setting"], true);
        assert_eq!(run_code["kind"], "switch");
    }

    fn master_on() -> DiagnosticsState {
        DiagnosticsState::from_snapshot(&snapshot(&[(ENABLED_KEY, Value::Bool(true))]))
    }

    #[test]
    fn the_scripting_vocabulary_passes_with_the_switch_off() {
        let off = DiagnosticsState::default();
        let none = serde_json::json!({});
        for action in SCRIPTING_VOCABULARY {
            assert_eq!(tell_verdict(&off, action, &none), Ok(()), "{action}");
        }
        assert_eq!(tell_verdict(&off, "changeset_claim", &none), Ok(()));
        assert_eq!(
            tell_verdict(
                &off,
                "show-card",
                &serde_json::json!({"component": "about"})
            ),
            Ok(())
        );
    }

    #[test]
    fn everything_else_through_the_tell_is_driving_the_deck() {
        let off = DiagnosticsState::default();
        let none = serde_json::json!({});
        for action in [
            "reload",
            "reload-all-modules",
            "source-tree",
            "run-card-command",
            "delete-space-confirmed",
            "configure-tug",
            "list_sessions_ok",
            "eval-response",
            "no-such-action",
        ] {
            assert_eq!(
                tell_verdict(&off, action, &none),
                Err(Refusal::DiagnosticsOff),
                "{action}"
            );
            assert_eq!(
                tell_verdict(&master_on(), action, &none),
                Ok(()),
                "{action}"
            );
        }
        let devtools = serde_json::json!({"component": "devtools"});
        assert_eq!(
            tell_verdict(&off, "show-card", &devtools),
            Err(Refusal::DiagnosticsOff)
        );

        let mut no_driving = master_on();
        no_driving.written.insert(DRIVE_DECK.to_owned(), false);
        assert_eq!(
            tell_verdict(&no_driving, "reload", &none),
            Err(Refusal::ToolOff)
        );
    }

    fn pending_with(
        ids: &[&str],
    ) -> (
        crate::router::PendingEvals,
        Vec<tokio::sync::oneshot::Receiver<Result<serde_json::Value, Refusal>>>,
    ) {
        let pending: crate::router::PendingEvals = Arc::default();
        let mut receivers = Vec::new();
        for id in ids {
            let (tx, rx) = tokio::sync::oneshot::channel();
            pending.lock().insert((*id).to_owned(), tx);
            receivers.push(rx);
        }
        (pending, receivers)
    }

    #[test]
    fn a_drain_refuses_every_waiter_and_empties_the_map() {
        let (pending, receivers) = pending_with(&["a", "b"]);
        assert_eq!(drain_evals(&pending, Refusal::DiagnosticsOff), 2);
        assert!(pending.lock().is_empty());
        for mut rx in receivers {
            assert_eq!(rx.try_recv().unwrap(), Err(Refusal::DiagnosticsOff));
        }
    }

    /// The switch going off ends the evals in flight; it going on leaves them.
    /// The app is told each change of the master, and nothing of a tool's.
    #[tokio::test]
    async fn the_off_edge_refuses_the_evals_in_flight() {
        let (pending, mut receivers) = pending_with(&["a"]);
        let (tx, rx) = tokio::sync::watch::channel(master_on());
        let cancel = tokio_util::sync::CancellationToken::new();
        let host_link = crate::control::HostLink::default();
        let (host_tx, mut host_rx) = tokio::sync::mpsc::channel::<String>(8);
        host_link.attach(host_tx);
        let task = tokio::spawn(run_switch_edges(
            rx,
            pending.clone(),
            host_link,
            cancel.clone(),
        ));

        let mut louder = master_on();
        louder.written.insert("motion-recording".to_owned(), true);
        tx.send(louder).unwrap();
        tokio::task::yield_now().await;
        assert_eq!(pending.lock().len(), 1, "an on edge drained the evals");
        assert!(
            host_rx.try_recv().is_err(),
            "a tool's change was told to the app"
        );

        tx.send(DiagnosticsState::default()).unwrap();
        let answer = receivers.pop().unwrap().await.unwrap();
        assert_eq!(answer, Err(Refusal::DiagnosticsOff));
        assert!(pending.lock().is_empty());
        let told: serde_json::Value = serde_json::from_str(&host_rx.recv().await.unwrap()).unwrap();
        assert_eq!(
            told,
            serde_json::json!({ "type": "diagnostics", "enabled": false })
        );

        cancel.cancel();
        task.await.unwrap();
    }
}
