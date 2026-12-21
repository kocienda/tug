//! What the API answers: the model list, and the event stream of one
//! Responses request.

use serde_json::{Value, json};

/// One model the signed-in account may use.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Model {
    /// What goes in a request's `model`.
    pub slug: String,
    pub display_name: Option<String>,
    /// `list` for a model meant to be offered; anything else is kept and
    /// left to the caller.
    pub visibility: Option<String>,
    pub description: Option<String>,
    /// The reasoning levels the model takes, in the order the API gives
    /// them. Empty when it names none.
    pub reasoning_levels: Vec<String>,
}

impl Model {
    pub fn is_listed(&self) -> bool {
        self.visibility.as_deref().is_none_or(|v| v == "list")
    }
}

/// Read `GET /v1/models`. Under a plan token the answer is a `models` array
/// of `{slug, display_name, visibility}`; under an API key it is the
/// platform's `data` array of `{id}`. Both are read, so one caller serves a
/// later API-key path.
pub fn read_models(body: &Value) -> Vec<Model> {
    let text =
        |entry: &Value, field: &str| entry.get(field).and_then(Value::as_str).map(str::to_string);
    if let Some(models) = body.get("models").and_then(Value::as_array) {
        return models
            .iter()
            .filter_map(|m| {
                Some(Model {
                    slug: text(m, "slug")?,
                    display_name: text(m, "display_name"),
                    visibility: text(m, "visibility"),
                    description: text(m, "description"),
                    reasoning_levels: m
                        .get("supported_reasoning_levels")
                        .and_then(Value::as_array)
                        .map(|levels| {
                            levels
                                .iter()
                                .filter_map(|level| text(level, "effort"))
                                .collect()
                        })
                        .unwrap_or_default(),
                })
            })
            .collect();
    }
    body.get("data")
        .and_then(Value::as_array)
        .map(|data| {
            data.iter()
                .filter_map(|m| {
                    Some(Model {
                        slug: text(m, "id")?,
                        display_name: None,
                        visibility: None,
                        description: None,
                        reasoning_levels: Vec::new(),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The body of a one-prompt Responses request. `store` is false and `stream`
/// is true because plan usage accepts nothing else; instructions go in
/// `instructions`, since a system-role input item is rejected.
pub fn request_body(model: &str, prompt: &str, instructions: Option<&str>) -> Value {
    let mut body = json!({
        "model": model,
        "input": [{"role": "user", "content": prompt}],
        "store": false,
        "stream": true,
    });
    if let Some(instructions) = instructions {
        body["instructions"] = json!(instructions);
    }
    body
}

/// One server-sent event: its `event:` name, when it had one, and its data.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SseEvent {
    pub event: Option<String>,
    pub data: String,
}

/// Assembles server-sent events from the lines of a response body.
#[derive(Debug, Default)]
pub struct SseParser {
    event: Option<String>,
    data: Vec<String>,
}

impl SseParser {
    /// Feed one line, without its line ending. An event is complete at the
    /// blank line that follows it.
    pub fn push_line(&mut self, line: &str) -> Option<SseEvent> {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.is_empty() {
            return self.finish();
        }
        if line.starts_with(':') {
            return None;
        }
        let (field, value) = match line.split_once(':') {
            Some((field, value)) => (field, value.strip_prefix(' ').unwrap_or(value)),
            None => (line, ""),
        };
        match field {
            "event" => self.event = Some(value.to_string()),
            "data" => self.data.push(value.to_string()),
            _ => {}
        }
        None
    }

    /// The event still being assembled when the body ended, if any.
    pub fn finish(&mut self) -> Option<SseEvent> {
        let event = self.event.take();
        if self.data.is_empty() {
            return None;
        }
        Some(SseEvent {
            event,
            data: std::mem::take(&mut self.data).join("\n"),
        })
    }
}

/// What one stream event means to a caller that wants the text and the end.
#[derive(Debug, Clone, PartialEq)]
pub enum ResponseEvent {
    /// A piece of the answer's text.
    TextDelta(String),
    /// The one event that makes the request a success. Carries the finished
    /// response, whose `usage` holds the token counts when the API sends them.
    Completed(Value),
    /// The request failed, possibly after text had streamed.
    Failed {
        code: Option<String>,
        message: Option<String>,
    },
    /// The response ended short of complete.
    Incomplete(Value),
    /// Any other event, by its type.
    Other(String),
    /// Data that was not a JSON object with a type. `[DONE]` is one.
    Unreadable,
}

fn error_of(error: Option<&Value>) -> ResponseEvent {
    let field = |name: &str| {
        error
            .and_then(|e| e.get(name))
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    ResponseEvent::Failed {
        code: field("code").or_else(|| field("type")),
        message: field("message"),
    }
}

pub fn read_event(event: &SseEvent) -> ResponseEvent {
    let Ok(value) = serde_json::from_str::<Value>(&event.data) else {
        return ResponseEvent::Unreadable;
    };
    let kind = value
        .get("type")
        .and_then(Value::as_str)
        .or(event.event.as_deref());
    let Some(kind) = kind else {
        return ResponseEvent::Unreadable;
    };
    let response = || value.get("response").cloned().unwrap_or(Value::Null);
    match kind {
        "response.output_text.delta" => ResponseEvent::TextDelta(
            value
                .get("delta")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string(),
        ),
        "response.completed" => ResponseEvent::Completed(response()),
        "response.failed" => error_of(value.get("response").and_then(|r| r.get("error"))),
        "response.incomplete" => ResponseEvent::Incomplete(response()),
        "error" => error_of(value.get("error").or(Some(&value))),
        other => ResponseEvent::Other(other.to_string()),
    }
}

/// The error of a non-streaming failure body: `{"error": {"code", "message"}}`
/// from the API, or the `{"detail": "…"}` an admission failure answers with
/// before any stream opens.
pub fn read_error_body(body: &Value) -> (Option<String>, Option<String>) {
    if let Some(error) = body.get("error") {
        if let ResponseEvent::Failed { code, message } = error_of(Some(error)) {
            return (code, message);
        }
    }
    let detail = body
        .get("detail")
        .and_then(Value::as_str)
        .map(str::to_string);
    (None, detail)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn events(body: &str) -> Vec<SseEvent> {
        let mut parser = SseParser::default();
        let mut out: Vec<SseEvent> = body.lines().filter_map(|l| parser.push_line(l)).collect();
        out.extend(parser.finish());
        out
    }

    #[test]
    fn events_are_cut_at_blank_lines() {
        let got = events(
            "event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"Hi\"}\n\n: keep-alive\n\ndata: a\ndata: b\r\n\r\ndata: tail",
        );
        assert_eq!(got.len(), 3);
        assert_eq!(got[0].event.as_deref(), Some("response.output_text.delta"));
        assert_eq!(got[1].data, "a\nb");
        assert_eq!(got[1].event, None);
        assert_eq!(got[2].data, "tail");
    }

    #[test]
    fn the_stream_reads_as_text_then_a_verdict() {
        let read = |data: &str| {
            read_event(&SseEvent {
                event: None,
                data: data.to_string(),
            })
        };
        assert_eq!(
            read(r#"{"type":"response.output_text.delta","delta":"Hi"}"#),
            ResponseEvent::TextDelta("Hi".into())
        );
        assert_eq!(
            read(r#"{"type":"response.completed","response":{"usage":{"input_tokens":3}}}"#),
            ResponseEvent::Completed(json!({"usage": {"input_tokens": 3}}))
        );
        assert_eq!(
            read(
                r#"{"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded","message":"limit"}}}"#
            ),
            ResponseEvent::Failed {
                code: Some("subscription_sharing_usage_limit_exceeded".into()),
                message: Some("limit".into()),
            }
        );
        assert_eq!(
            read(r#"{"type":"error","code":"server_error","message":"boom"}"#),
            ResponseEvent::Failed {
                code: Some("server_error".into()),
                message: Some("boom".into()),
            }
        );
        assert_eq!(
            read(r#"{"type":"response.created"}"#),
            ResponseEvent::Other("response.created".into())
        );
        assert_eq!(read("[DONE]"), ResponseEvent::Unreadable);
    }

    #[test]
    fn an_event_name_stands_in_for_a_missing_type() {
        let event = SseEvent {
            event: Some("response.output_text.delta".into()),
            data: r#"{"delta":"x"}"#.into(),
        };
        assert_eq!(read_event(&event), ResponseEvent::TextDelta("x".into()));
    }

    #[test]
    fn both_model_list_shapes_are_read() {
        let plan = json!({"models": [
            {"slug": "gpt-6.2-sol", "display_name": "GPT-6.2 Sol", "visibility": "list"},
            {"slug": "internal", "visibility": "hide"},
            {"display_name": "no slug"},
        ]});
        let models = read_models(&plan);
        assert_eq!(models.len(), 2);
        assert!(models[0].is_listed());
        assert!(!models[1].is_listed());
        let platform = json!({"object": "list", "data": [{"id": "gpt-x"}]});
        assert_eq!(read_models(&platform)[0].slug, "gpt-x");
        assert!(read_models(&platform)[0].is_listed());
        assert!(read_models(&json!({})).is_empty());
    }

    #[test]
    fn the_request_body_is_what_plan_usage_accepts() {
        let body = request_body("m", "hello", Some("be brief"));
        assert_eq!(body["store"], json!(false));
        assert_eq!(body["stream"], json!(true));
        assert_eq!(body["instructions"], json!("be brief"));
        assert_eq!(body["input"][0]["role"], json!("user"));
        assert!(
            request_body("m", "hello", None)
                .get("instructions")
                .is_none()
        );
    }

    #[test]
    fn failure_bodies_yield_a_code_or_a_detail() {
        assert_eq!(
            read_error_body(&json!({"error": {"code": "c", "message": "m"}})),
            (Some("c".into()), Some("m".into()))
        );
        assert_eq!(
            read_error_body(&json!({"detail": "not accepted"})),
            (None, Some("not accepted".into()))
        );
    }
}
