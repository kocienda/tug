//! What tugcast says about a frame too large for a page to accept.
//!
//! A page discards any frame whose payload is over [`MAX_PAYLOAD_SIZE`], so the
//! router's send gate refuses one instead of sending it, and tells the page
//! what it did not send. This module reads the few facts that name a refused
//! frame and builds that notice.

use std::fmt;

use serde::Deserializer as _;
use serde::de::{IgnoredAny, MapAccess, Visitor};
use serde_json::value::RawValue;
use tugcast_core::{FeedId, MAX_PAYLOAD_SIZE};

/// The CONTROL `type` of the notice a page gets in place of a refused frame.
const FRAME_REFUSED: &str = "frame_refused";

/// The longest encoded value taken as a fact. An id or a type name is far
/// shorter, and the notice has to stay small.
const MAX_FACT_BYTES: usize = 512;

/// Whether a page would discard a frame with this payload.
pub(crate) fn is_oversized(payload: &[u8]) -> bool {
    payload.len() > MAX_PAYLOAD_SIZE
}

/// The top-level fields that say what a frame was, each absent when the
/// payload does not carry it.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct FrameFacts {
    pub(crate) session: Option<String>,
    pub(crate) frame_type: Option<String>,
    pub(crate) request_id: Option<String>,
}

impl FrameFacts {
    /// Read the facts from a payload of any size. The payload is scanned in
    /// place: every other field is skipped over without being built, so a
    /// refused frame of hundreds of megabytes is never held a second time.
    /// A payload that is not a JSON object, or is cut short, gives whatever
    /// was read before that was known.
    pub(crate) fn read(payload: &[u8]) -> Self {
        let mut facts = Self::default();
        let mut json = serde_json::Deserializer::from_slice(payload);
        let _ = json.deserialize_map(FactVisitor(&mut facts));
        facts
    }
}

struct FactVisitor<'f>(&'f mut FrameFacts);

impl<'de> Visitor<'de> for FactVisitor<'_> {
    type Value = ();

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a frame's JSON object")
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<(), A::Error> {
        while let Some(key) = map.next_key::<String>()? {
            let slot = match key.as_str() {
                "tug_session_id" => &mut self.0.session,
                "type" => &mut self.0.frame_type,
                "request_id" => &mut self.0.request_id,
                _ => {
                    map.next_value::<IgnoredAny>()?;
                    continue;
                }
            };
            let raw = map.next_value::<&RawValue>()?.get();
            if raw.len() <= MAX_FACT_BYTES {
                *slot = serde_json::from_str(raw).ok();
            }
        }
        Ok(())
    }
}

/// The CONTROL payload that stands in for a refused frame of `size` bytes on
/// `feed`. The deck reads `tug_session_id` to find the card that lost it and
/// `request_id` to find the request it would have answered.
pub(crate) fn refusal_notice(feed: FeedId, facts: &FrameFacts, size: usize) -> serde_json::Value {
    let mut notice = serde_json::json!({
        "type": FRAME_REFUSED,
        "feed": feed.as_byte(),
        "size": size,
        "limit": MAX_PAYLOAD_SIZE,
    });
    let fields = notice.as_object_mut().expect("json! object");
    for (key, value) in [
        ("feed_name", feed.name()),
        ("tug_session_id", facts.session.as_deref()),
        ("frame_type", facts.frame_type.as_deref()),
        ("request_id", facts.request_id.as_deref()),
    ] {
        if let Some(value) = value {
            fields.insert(key.into(), value.into());
        }
    }
    notice
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_facts_are_read_wherever_they_stand() {
        let facts = FrameFacts::read(
            br#"{"tug_session_id":"s-1","frames":[{"type":"inner","request_id":"no"}],"type":"replay_batch","request_id":"r-1"}"#,
        );
        assert_eq!(
            facts,
            FrameFacts {
                session: Some("s-1".into()),
                frame_type: Some("replay_batch".into()),
                request_id: Some("r-1".into()),
            }
        );
    }

    #[test]
    fn a_payload_that_names_nothing_gives_nothing() {
        for payload in [
            &b"\x1b[31mterminal bytes"[..],
            b"[1,2]",
            b"",
            b"{\"files\":[]}",
        ] {
            assert_eq!(FrameFacts::read(payload), FrameFacts::default());
        }
    }

    #[test]
    fn a_field_of_another_shape_costs_only_itself() {
        let long = "x".repeat(MAX_FACT_BYTES + 1);
        let payload = format!(r#"{{"type":7,"request_id":"{long}","tug_session_id":"s-1"}}"#);
        assert_eq!(
            FrameFacts::read(payload.as_bytes()),
            FrameFacts {
                session: Some("s-1".into()),
                ..FrameFacts::default()
            }
        );
        // Cut short after the id.
        let cut = br#"{"tug_session_id":"s-1","text":"never clo"#;
        assert_eq!(FrameFacts::read(cut).session.as_deref(), Some("s-1"));
    }

    #[test]
    fn the_notice_leaves_out_what_the_frame_did_not_say() {
        assert_eq!(
            refusal_notice(FeedId(0xEE), &FrameFacts::default(), 9),
            serde_json::json!({
                "type": "frame_refused",
                "feed": 0xEE,
                "size": 9,
                "limit": MAX_PAYLOAD_SIZE,
            })
        );
    }
}
