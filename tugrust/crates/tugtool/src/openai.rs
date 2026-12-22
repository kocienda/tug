//! `tugtool openai login|status|models|request|token|refresh|logout` — Sign in with
//! ChatGPT, driven end to end from the command line.
//!
//! This is the first proof of the second session engine
//! (`briefs/second-session-engine-brief.md`, [B11] and [B16]): it runs the
//! documented sign-in against a real account, keeps and renews the tokens,
//! lists the account's models and streams one request. The protocol is
//! `tugopenai-core`, and the network, the loopback listener and the store are
//! `tugopenai`; this file is the arguments and the printing.
//!
//! **The store.** One record, machine-wide: the registration OpenAI issued
//! (which outlives a sign-out, so the next sign-in reuses it) and the tokens.
//! It is `openai/credential.json` in Tug's data directory, readable by its
//! owner alone. Every read-renew-write happens under one file lock, because a
//! refresh token is replaced each time it is used and a reused one ends the
//! sign-in. `TUG_OPENAI_CREDENTIAL_FILE` names another file to use, for a
//! test or a scratch run.
//!
//! No verb puts a token on a command line, and `token` alone prints one: to
//! the program that asked, never to a terminal.

use std::fs::{self, File};
use std::io::{BufRead, BufReader, IsTerminal, Write};
use std::path::Path;
use std::process::ExitCode;

use serde_json::{Value, json};
use tugcore::instance::Paths;
use tugopenai::{OpenaiError, SignInOptions, SignInPrompt};
use tugopenai_core::RESOURCE;
use tugopenai_core::advice_for;
use tugopenai_core::stream::{ResponseEvent, SseParser, read_event, read_models, request_body};
use tugopenai_core::token::Credential;

use crate::changes::AppError;
use crate::cli::OpenaiCommands;
use crate::output::print_ok;

pub fn dispatch(cmd: OpenaiCommands, json: bool) -> ExitCode {
    let paths = Paths::from_env();
    let (name, result) = match cmd {
        OpenaiCommands::Login {
            port,
            no_browser,
            fresh,
        } => (
            "openai login",
            run_login(&paths, port, no_browser, fresh, json),
        ),
        OpenaiCommands::Status => ("openai status", run_status(&paths, json)),
        OpenaiCommands::Models { all, dump } => (
            "openai models",
            run_models(&paths, all, dump.as_deref(), json),
        ),
        OpenaiCommands::Request {
            model,
            prompt,
            instructions,
            headers,
            dump,
        } => (
            "openai request",
            run_request(
                &paths,
                &model,
                &prompt,
                instructions.as_deref(),
                headers,
                dump.as_deref(),
            ),
        ),
        OpenaiCommands::Run { command } => ("openai run", run_child(&paths, &command)),
        OpenaiCommands::Token => ("openai token", run_token(&paths)),
        OpenaiCommands::Refresh => ("openai refresh", run_refresh(&paths, json)),
        OpenaiCommands::Logout => ("openai logout", run_logout(&paths, json)),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => e.report(name, json),
    }
}

fn fail(code: &'static str, message: impl Into<String>) -> AppError {
    AppError::Exit1(code, message.into())
}

/// The crate's failure as this CLI reports one.
fn app(error: OpenaiError) -> AppError {
    fail(error.code, error.message)
}

// ---------------------------------------------------------------------------
// login
// ---------------------------------------------------------------------------

fn run_login(
    paths: &Paths,
    port: Option<u16>,
    no_browser: bool,
    fresh: bool,
    json: bool,
) -> Result<(), AppError> {
    let mut open = |prompt: &SignInPrompt<'_>| {
        let url = prompt.url;
        if no_browser {
            eprintln!("Open this URL in a browser on this Mac:\n\n{url}\n");
        } else {
            eprintln!("Opening the browser to sign in with ChatGPT…");
            let opened = std::process::Command::new("/usr/bin/open")
                .arg(url)
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if !opened {
                return Err(OpenaiError {
                    code: "browser",
                    message:
                        "could not open the browser; run again with --no-browser to get the URL"
                            .to_string(),
                });
            }
        }
        eprintln!(
            "Waiting for the sign-in to finish (listening on 127.0.0.1:{})…",
            prompt.port
        );
        Ok(())
    };
    let signed_in = tugopenai::sign_in(
        paths,
        SignInOptions {
            port,
            fresh,
            cancel: None,
        },
        &mut open,
    )
    .map_err(app)?;
    let credential = signed_in.credential;
    let registered = signed_in.registered;

    let mut summary = status_of(Some(&credential));
    summary["registered_client"] = json!(registered);
    if json {
        print_ok("openai login", &summary);
    } else {
        println!(
            "Signed in{}.",
            credential
                .email
                .as_deref()
                .map(|e| format!(" as {e}"))
                .unwrap_or_default()
        );
        println!(
            "  client      {}{}",
            credential.client_id,
            if registered {
                " (newly registered)"
            } else {
                ""
            }
        );
        print_grant(&credential);
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// status, refresh, logout
// ---------------------------------------------------------------------------

fn status_of(credential: Option<&Credential>) -> Value {
    match credential {
        None => json!({"signed_in": false}),
        Some(c) => json!({
            "signed_in": true,
            "email": c.email,
            "subject": c.subject,
            "client_id": c.client_id,
            "host_id": c.host_id,
            "scopes": c.scopes,
            "plan_usage": c.allows_plan_usage(),
            "access_token_expires_at": c.expires_at(),
            "access_token_expires_in": c.expires_at() - tugopenai::now(),
            "earliest_refresh_at": c.earliest_refresh_at,
        }),
    }
}

fn print_grant(credential: &Credential) {
    println!(
        "  plan usage  {}",
        if credential.allows_plan_usage() {
            "granted"
        } else {
            "NOT granted (identity only)"
        }
    );
    println!("  scopes      {}", credential.scopes.join(" "));
    let left = credential.expires_at() - tugopenai::now();
    if left > 0 {
        println!("  access      expires in {} min", left / 60);
    } else {
        println!("  access      expired; the next request renews it");
    }
    if let Some(at) = &credential.earliest_refresh_at {
        println!("  earliest_refresh_at  {at}");
    }
}

fn run_status(paths: &Paths, json: bool) -> Result<(), AppError> {
    let stored = tugopenai::snapshot(paths).map_err(app)?;
    if json {
        let mut status = status_of(stored.credential.as_ref());
        status["registered_client_id"] = json!(stored.registered_client_id);
        print_ok("openai status", &status);
        return Ok(());
    }
    match &stored.credential {
        Some(credential) => {
            println!(
                "Signed in{}.",
                credential
                    .email
                    .as_deref()
                    .map(|e| format!(" as {e}"))
                    .unwrap_or_default()
            );
            println!("  client      {}", credential.client_id);
            print_grant(credential);
        }
        None => match &stored.registered_client_id {
            Some(client_id) => println!(
                "Signed out. Client {client_id} is still registered; `tugtool openai login` reuses it."
            ),
            None => println!("Not signed in. Run `tugtool openai login`."),
        },
    }
    Ok(())
}

fn run_refresh(paths: &Paths, json: bool) -> Result<(), AppError> {
    let refreshed = tugopenai::refresh(paths).map_err(app)?;
    let (credential, rotated) = (refreshed.credential, refreshed.rotated);
    if json {
        let mut status = status_of(Some(&credential));
        status["refresh_token_rotated"] = json!(rotated);
        print_ok("openai refresh", &status);
    } else {
        println!(
            "Renewed. The refresh token was {}.",
            if rotated { "replaced" } else { "kept" }
        );
        print_grant(&credential);
    }
    Ok(())
}

fn run_logout(paths: &Paths, json: bool) -> Result<(), AppError> {
    let out = tugopenai::sign_out(paths).map_err(app)?;
    if !out.was_signed_in {
        if json {
            print_ok(
                "openai logout",
                json!({"signed_in": false, "revoked": false}),
            );
        } else {
            println!("Not signed in.");
        }
        return Ok(());
    }
    let (revoked, last) = (out.revoked, out.detail);
    if json {
        print_ok(
            "openai logout",
            json!({"signed_in": false, "revoked": revoked, "detail": last}),
        );
    } else if revoked {
        println!("Signed out. OpenAI confirmed the session is revoked.");
    } else {
        println!(
            "Signed out on this Mac, but OpenAI did not confirm the revocation ({last}). \
             Remove Tug's access at https://chatgpt.com/settings/usage to be sure."
        );
    }
    Ok(())
}

/// The token on stdout and nothing else, which is what Codex reads from the
/// command its provider names.
fn run_token(paths: &Paths) -> Result<(), AppError> {
    let mut out = std::io::stdout();
    if out.is_terminal() {
        return Err(fail(
            "terminal",
            "this prints a secret for a program to read, and stdout is a terminal",
        ));
    }
    let credential = tugopenai::fresh_credential(paths).map_err(app)?;
    writeln!(out, "{}", credential.access_token)
        .map_err(|e| fail("stdout", format!("cannot write the token: {e}")))
}

/// Run `command` with the access token in its environment. The store's lock
/// is released before the child starts, so a long-lived child never holds up
/// another process's refresh.
fn run_child(paths: &Paths, command: &[String]) -> Result<(), AppError> {
    let credential = tugopenai::fresh_credential(paths).map_err(app)?;
    let (program, args) = command
        .split_first()
        .ok_or_else(|| fail("usage", "name a command after `--`"))?;
    let status = std::process::Command::new(program)
        .args(args)
        .env("ACCESS_TOKEN", &credential.access_token)
        .status()
        .map_err(|e| fail("spawn", format!("cannot run {program}: {e}")))?;
    match status.code() {
        Some(0) => Ok(()),
        Some(code) => Err(AppError::ExitStatus(code.clamp(1, 255) as u8)),
        None => Err(AppError::ExitStatus(1)),
    }
}

// ---------------------------------------------------------------------------
// models, request
// ---------------------------------------------------------------------------

fn write_dump(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    fs::write(path, bytes)
        .map_err(|e| fail("dump", format!("cannot write {}: {e}", path.display())))
}

fn run_models(paths: &Paths, all: bool, dump: Option<&Path>, json: bool) -> Result<(), AppError> {
    let answer = tugopenai::models_answer(paths).map_err(app)?;
    let (status, text) = (answer.status, answer.text);
    if let Some(path) = dump {
        write_dump(path, text.as_bytes())?;
    }
    let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if status != 200 {
        return Err(app(tugopenai::api_failure(status, &body)));
    }
    let models: Vec<_> = read_models(&body)
        .into_iter()
        .filter(|m| all || m.is_listed())
        .collect();
    if json {
        let rows: Vec<Value> = models
            .iter()
            .map(|m| {
                json!({"slug": m.slug, "display_name": m.display_name, "visibility": m.visibility})
            })
            .collect();
        print_ok("openai models", json!({"models": rows}));
        return Ok(());
    }
    if models.is_empty() {
        println!("The account lists no models.");
    }
    let width = models.iter().map(|m| m.slug.len()).max().unwrap_or(0);
    for m in &models {
        let name = m.display_name.as_deref().unwrap_or("");
        let hidden = if m.is_listed() { "" } else { "  (not listed)" };
        println!("{:<width$}  {name}{hidden}", m.slug);
    }
    Ok(())
}

/// Response headers worth reading when asking what OpenAI reports about
/// limits and usage.
fn is_telling_header(name: &str) -> bool {
    [
        "ratelimit",
        "usage",
        "retry",
        "request-id",
        "openai",
        "quota",
        "limit",
    ]
    .iter()
    .any(|part| name.contains(part))
}

fn run_request(
    paths: &Paths,
    model: &str,
    prompt: &str,
    instructions: Option<&str>,
    headers: bool,
    dump: Option<&Path>,
) -> Result<(), AppError> {
    let credential = tugopenai::fresh_credential(paths).map_err(app)?;
    let response = tugopenai::streaming_agent()
        .post(&format!("{RESOURCE}/responses"))
        .header(
            "Authorization",
            &format!("Bearer {}", credential.access_token),
        )
        .header("Accept", "text/event-stream")
        .send_json(request_body(model, prompt, instructions))
        .map_err(|e| fail("network", format!("cannot reach the Responses API: {e}")))?;
    let status = response.status().as_u16();
    if headers {
        eprintln!("HTTP {status}");
        for (name, value) in response.headers() {
            if is_telling_header(name.as_str()) {
                eprintln!("{name}: {}", value.to_str().unwrap_or("<binary>"));
            }
        }
    }
    if status != 200 {
        let text = response.into_body().read_to_string().unwrap_or_default();
        if let Some(path) = dump {
            write_dump(path, text.as_bytes())?;
        }
        let body: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        return Err(app(tugopenai::api_failure(status, &body)));
    }

    let mut dump_file = match dump {
        Some(path) => Some(
            File::create(path)
                .map_err(|e| fail("dump", format!("cannot write {}: {e}", path.display())))?,
        ),
        None => None,
    };
    let mut parser = SseParser::default();
    let mut verdict: Option<Result<Value, AppError>> = None;
    let mut kinds: Vec<(String, usize)> = Vec::new();
    let mut wrote_text = false;
    let stdout = std::io::stdout();
    let mut handle = |event: tugopenai_core::stream::SseEvent| match read_event(&event) {
        ResponseEvent::TextDelta(text) => {
            let mut out = stdout.lock();
            let _ = out.write_all(text.as_bytes());
            let _ = out.flush();
            wrote_text = true;
        }
        ResponseEvent::Completed(response) => verdict = Some(Ok(response)),
        ResponseEvent::Failed { code, message } => {
            let mut text = format!(
                "the request failed{}",
                code.as_deref()
                    .map(|c| format!(" ({c})"))
                    .unwrap_or_default()
            );
            if let Some(message) = message {
                text.push_str(&format!(": {message}"));
            }
            if let Some(advice) = code.as_deref().and_then(advice_for) {
                text.push_str(&format!("\n{advice}"));
            }
            verdict = Some(Err(fail("api", text)));
        }
        ResponseEvent::Incomplete(response) => {
            let why = response
                .get("incomplete_details")
                .map(Value::to_string)
                .unwrap_or_default();
            verdict = Some(Err(fail(
                "incomplete",
                format!("the response ended incomplete {why}"),
            )));
        }
        ResponseEvent::Other(kind) => match kinds.iter_mut().find(|(k, _)| *k == kind) {
            Some((_, n)) => *n += 1,
            None => kinds.push((kind, 1)),
        },
        ResponseEvent::Unreadable => {}
    };
    for line in BufReader::new(response.into_body().into_reader()).lines() {
        let line = line.map_err(|e| fail("network", format!("the stream broke: {e}")))?;
        if let Some(file) = dump_file.as_mut() {
            let _ = writeln!(file, "{line}");
        }
        if let Some(event) = parser.push_line(&line) {
            handle(event);
        }
    }
    if let Some(event) = parser.finish() {
        handle(event);
    }
    if wrote_text {
        println!();
    }
    // Only `response.completed` makes the request a success: a stream that
    // simply ends is a failure, however much text it carried.
    let response = verdict.unwrap_or_else(|| {
        Err(fail(
            "incomplete",
            "the stream ended without `response.completed`",
        ))
    })?;
    if headers {
        match response.get("usage") {
            Some(usage) => eprintln!("usage: {usage}"),
            None => eprintln!("usage: none reported"),
        }
        let other: Vec<String> = kinds.iter().map(|(k, n)| format!("{k}×{n}")).collect();
        eprintln!("other events: {}", other.join(", "));
    }
    Ok(())
}
