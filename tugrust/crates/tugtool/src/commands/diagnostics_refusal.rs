//! What `tugtool` says when the running app refuses a diagnostic request.
//!
//! Every probe tugcast answers — `/api/eval`, `/api/pages`, `/api/host/state`,
//! `/api/changesets`, and the tells outside the scripting vocabulary — sits
//! behind the Diagnostics switch in the app's Settings. While the switch is
//! off, or the probe's own tool is off, the route answers 403 with a JSON body
//! whose `message` names the instance and where the switch is. A verb that
//! meets it prints that message as it stands and exits 2, so a script can tell
//! "not allowed to ask" from "asked and it went wrong".

use parking_lot::Mutex;
use std::time::Duration;

use crate::changes::AppError;
use crate::output::print_error;

/// Exit code for a refused probe.
pub(crate) const EXIT_REFUSED: i32 = 2;

/// The `--json` error code a refused probe carries.
pub(crate) const REFUSED_CODE: &str = "diagnostics_refused";

/// What a refusal says when its body carried no message of its own.
pub(crate) const FALLBACK_MESSAGE: &str =
    "Diagnostics are off in Tug. Turn them on in Settings → Diagnostics.";

/// The message of the last refusal this process read, for a verb whose
/// reading path reduces a refusal to "no answer" before it reaches the report.
static LAST_REFUSAL: Mutex<Option<String>> = Mutex::new(None);

/// The sentence a 403 body carries: the gate's own `message` when the body is
/// its JSON refusal, the fallback otherwise.
pub(crate) fn message_from_body(body: &str) -> String {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|value| refusal_in(&value))
        .unwrap_or_else(|| FALLBACK_MESSAGE.to_string())
}

/// The message of a JSON refusal, or `None` when `value` is not one.
pub(crate) fn refusal_in(value: &serde_json::Value) -> Option<String> {
    if value.get("status").and_then(|s| s.as_str()) != Some("refused") {
        return None;
    }
    Some(
        value
            .get("message")
            .and_then(|m| m.as_str())
            .unwrap_or(FALLBACK_MESSAGE)
            .to_string(),
    )
}

/// Remember a refusal so [`last_message`] can report it.
pub(crate) fn remember(message: &str) {
    *LAST_REFUSAL.lock() = Some(message.to_string());
}

/// The last refusal this process read, or the fallback.
pub(crate) fn last_message() -> String {
    LAST_REFUSAL
        .lock()
        .clone()
        .unwrap_or_else(|| FALLBACK_MESSAGE.to_string())
}

/// Report a refusal and return [`EXIT_REFUSED`]: the message on stderr, or
/// under `--json` the error envelope carrying it.
pub(crate) fn report(command: &str, message: &str, json_output: bool) -> i32 {
    if json_output {
        print_error(command, &AppError::Exit2(REFUSED_CODE, message.to_string()));
    } else {
        eprintln!("{message}");
    }
    EXIT_REFUSED
}

/// An agent that hands back every status as a response, so a 403's body can
/// be read.
pub(crate) fn agent(timeout: Option<Duration>) -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(timeout)
        .build()
        .into()
}

/// What a diagnostic GET answered.
pub(crate) enum Reading {
    Ok(serde_json::Value),
    Refused(String),
}

/// GET a diagnostic route and read its JSON, telling a refusal apart.
pub(crate) fn get_json(url: &str) -> Result<Reading, String> {
    let mut response = agent(None)
        .get(url)
        .call()
        .map_err(|e| format!("GET {url} failed: {e}"))?;
    let status = response.status().as_u16();
    if status == 403 {
        let body = response.body_mut().read_to_string().unwrap_or_default();
        let message = message_from_body(&body);
        remember(&message);
        return Ok(Reading::Refused(message));
    }
    if status != 200 {
        return Err(format!("GET {url} returned status {status}"));
    }
    response
        .body_mut()
        .read_json()
        .map(Reading::Ok)
        .map_err(|e| format!("reading response failed: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_json_refusal_gives_its_own_message() {
        let body = r#"{"status":"refused","reason":"diagnostics-off","tool":"run-code","message":"Diagnostics are off in Tug (dev-main). Turn them on in Settings → Diagnostics."}"#;
        assert_eq!(
            message_from_body(body),
            "Diagnostics are off in Tug (dev-main). Turn them on in Settings → Diagnostics."
        );
    }

    #[test]
    fn a_body_that_is_no_refusal_gives_the_fallback() {
        assert_eq!(message_from_body("forbidden"), FALLBACK_MESSAGE);
        assert_eq!(message_from_body(r#"{"status":"ok"}"#), FALLBACK_MESSAGE);
        assert!(refusal_in(&serde_json::json!({"status": "ok"})).is_none());
    }

    #[test]
    fn the_fallback_names_where_the_switch_is() {
        assert!(FALLBACK_MESSAGE.contains("Settings → Diagnostics"));
    }

    #[test]
    fn a_refusal_exits_two() {
        assert_eq!(report("deck pages", FALLBACK_MESSAGE, false), 2);
    }
}
