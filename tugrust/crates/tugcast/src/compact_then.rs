//! `/compact-then`: which model compacts, what it is told, and how warm the
//! cache is — the pure half of compacting a conversation and then sending the
//! prompt that was waiting.
//!
//! The rule rests on what the compaction costs against the usage limit,
//! measured on claude 2.1.335 (the `compact-then` brief's findings). A
//! compaction on the model whose cache is warm reads the whole conversation
//! from cache and is the cheapest arm there is: warm Opus cost $0.080. A
//! compaction on any other model rewrites the conversation into a cache of
//! its own: cold Haiku $0.007, cold Sonnet $0.149, cold Opus about $0.30. So
//! warm compacts on the current model, cold compacts on the floor when the
//! floor is lighter, and a session already at or below the floor never
//! switches. Haiku's summary keeps almost nothing, which is why the floor is
//! Sonnet unless the user lowers it.
//!
//! "Warm" is read, not assumed. Each turn's `cost_update` carries claude's
//! `modelUsage`, whose cache writes say whether the turn wrote to the 1-hour
//! or the 5-minute cache; the reading records that lifetime and when the
//! turn ended, and a reading with no known lifetime counts as cold.
//!
//! Only Haiku, Sonnet and Opus are ranked. Any other family (Fable, or one
//! released later) is unranked, and the rule never switches to or away from
//! an unranked model: a rank for it would be a guess about its price, and
//! compacting on the current model is always correct even when it is not
//! the cheapest.
//!
//! Nothing here does IO; the supervisor's sequence calls it
//! (`feeds::agent_supervisor::compact_then`).

use std::time::{Duration, Instant};

use serde_json::Value;

/// The largest resident context a switched compaction is trusted with. A
/// conversation on a 1M-context model can be larger than a floor model's
/// window, so a switch is made only when the context is known to fit.
pub const SWITCH_CONTEXT_LIMIT: i64 = 200_000;

/// The cache lifetime a 1-hour write gives.
const ONE_HOUR: Duration = Duration::from_secs(3600);
/// The cache lifetime a 5-minute write gives.
const FIVE_MINUTES: Duration = Duration::from_secs(300);

/// A ranked model family, lightest first.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Family {
    Haiku,
    Sonnet,
    Opus,
}

impl Family {
    /// Lightness rank: a lower rank is cheaper to compact on.
    pub fn rank(self) -> u8 {
        match self {
            Family::Haiku => 1,
            Family::Sonnet => 2,
            Family::Opus => 3,
        }
    }

    /// The selector claude's `set_model` takes for this family.
    pub fn selector(self) -> &'static str {
        match self {
            Family::Haiku => "haiku",
            Family::Sonnet => "sonnet",
            Family::Opus => "opus",
        }
    }
}

/// The ranked family a model selector, id or display name belongs to, or
/// `None` for an unranked or unknown model. Matched as a substring of the
/// lowercased text, so `claude-opus-5-5[1m]`, `opus` and `Opus 5.5` all read
/// Opus; `default`, `fable` and the empty string read `None`.
pub fn family_of(model: &str) -> Option<Family> {
    let lower = model.to_lowercase();
    [Family::Haiku, Family::Sonnet, Family::Opus]
        .into_iter()
        .find(|f| lower.contains(f.selector()))
}

/// What the last turn left in the prompt cache: when it ended, which family
/// it ran on, and how long the cache it wrote lives.
#[derive(Debug, Clone, PartialEq)]
pub struct CacheReading {
    pub at: Instant,
    pub family: Option<Family>,
    /// `None` when no turn has said which lifetime it writes; reads cold.
    pub lifetime: Option<Duration>,
}

/// The model a `/compact-then` compacts on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Compactor {
    /// The model live now.
    Current,
    /// Switch to this selector for the compaction (`haiku`, `sonnet` or `opus`).
    Switch(&'static str),
}

/// Choose the model that compacts.
///
/// Warm — the last turn ran on the current family and ended inside its
/// cache's lifetime — compacts on the current model. Cold compacts on the
/// floor only when both are ranked, the floor is lighter, and the context is
/// known to fit the floor ([`SWITCH_CONTEXT_LIMIT`]); everything else
/// compacts on the current model.
pub fn choose_compactor(
    reading: Option<&CacheReading>,
    now: Instant,
    current: Option<Family>,
    floor: Option<Family>,
    context_tokens: Option<i64>,
) -> Compactor {
    let warm = reading.is_some_and(|r| {
        r.family == current
            && r.lifetime
                .is_some_and(|life| now.saturating_duration_since(r.at) < life)
    });
    if warm {
        return Compactor::Current;
    }
    match (current, floor, context_tokens) {
        (Some(cur), Some(fl), Some(tokens))
            if cur.rank() > fl.rank() && tokens <= SWITCH_CONTEXT_LIMIT =>
        {
            Compactor::Switch(fl.selector())
        }
        _ => Compactor::Current,
    }
}

/// The instructions passed to `/compact`, which claude hands the compaction:
/// keep what the waiting prompt needs, summarize the rest.
pub fn compact_instructions(prompt_text: &str) -> String {
    format!(
        "Compact so that the next request can be carried out with as much of the context it needs as can be preserved. Keep verbatim the files, decisions, constraints, open findings and exact identifiers that request depends on; summarize the rest. The next request is: {prompt_text}"
    )
}

/// The text of a prompt's content blocks: every `text` block, joined with a
/// newline. Images and other blocks are dropped.
pub fn prompt_text_of(content: &Value) -> String {
    content
        .as_array()
        .map(|blocks| {
            blocks
                .iter()
                .filter(|b| b.get("type").and_then(Value::as_str) == Some("text"))
                .filter_map(|b| b.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default()
}

fn positive(v: Option<&Value>) -> bool {
    v.and_then(Value::as_f64).is_some_and(|n| n > 0.0)
}

/// Read a turn's cache state off its `cost_update` frame, or `None` for any
/// other frame.
///
/// The turn's main model is the `modelUsage` entry with the largest
/// `costUSD` (the first, on a tie). The lifetime is an hour when any entry
/// wrote to the 1-hour cache, five minutes when any wrote only to the
/// 5-minute cache, and otherwise the previous reading's: a turn that only
/// read the cache refreshes it at the lifetime it already had. With an empty
/// `modelUsage` the writes are read from `usage.cache_creation` and the
/// family is the previous reading's.
pub fn cache_reading_from_cost_update(
    value: &Value,
    previous: Option<&CacheReading>,
    now: Instant,
) -> Option<CacheReading> {
    if value.get("type").and_then(Value::as_str) != Some("cost_update") {
        return None;
    }
    let previous_lifetime = previous.and_then(|p| p.lifetime);
    let entries = value
        .get("modelUsage")
        .and_then(Value::as_object)
        .filter(|m| !m.is_empty());

    let (family, wrote_1h, wrote_5m) = match entries {
        Some(models) => {
            let mut main: Option<(&String, f64)> = None;
            for (name, entry) in models {
                let cost = entry.get("costUSD").and_then(Value::as_f64).unwrap_or(0.0);
                if main.is_none_or(|(_, best)| cost > best) {
                    main = Some((name, cost));
                }
            }
            (
                main.and_then(|(name, _)| family_of(name)),
                models
                    .values()
                    .any(|e| positive(e.get("cacheCreationEphemeral1hInputTokens"))),
                models
                    .values()
                    .any(|e| positive(e.get("cacheCreationEphemeral5mInputTokens"))),
            )
        }
        None => {
            let creation = value.get("usage").and_then(|u| u.get("cache_creation"));
            (
                previous.and_then(|p| p.family),
                positive(creation.and_then(|c| c.get("ephemeral_1h_input_tokens"))),
                positive(creation.and_then(|c| c.get("ephemeral_5m_input_tokens"))),
            )
        }
    };

    let lifetime = if wrote_1h {
        Some(ONE_HOUR)
    } else if wrote_5m {
        Some(FIVE_MINUTES)
    } else {
        previous_lifetime
    };
    Some(CacheReading {
        at: now,
        family,
        lifetime,
    })
}

/// Where a held prompt stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HeldState {
    /// Waiting on the compaction to end.
    Held,
    /// Handed back unsent, for the card to put in the composer, with why:
    /// `canceled`, `failed`, `busy`, `not_live`, `ended` or `dispatch_failed`.
    Returned(&'static str),
}

/// A prompt tugcast holds while the conversation compacts, and sends when it
/// is done.
#[derive(Debug, Clone, PartialEq)]
pub struct HeldPrompt {
    /// The prompt's content blocks, exactly as the card built them.
    pub content: Value,
    /// When the request arrived, epoch milliseconds.
    pub queued_at_ms: i64,
    /// The selector the compaction switched to, or `None` when it ran on the
    /// current model and there is no override to clear.
    pub compactor: Option<&'static str>,
    /// The session's compaction count at issue: one more by the turn's end is
    /// a compaction that happened.
    pub boundaries_at_issue: u32,
    /// The session's ended-turn count at issue: one more is the compaction
    /// turn having ended.
    pub turns_ended_at_issue: u32,
    pub state: HeldState,
}

/// The `compact_then` sideband frame for a session's held prompt, or the
/// `none` frame when it holds none.
pub fn compact_then_payload(held: Option<&HeldPrompt>) -> Vec<u8> {
    let value = match held {
        None => serde_json::json!({ "type": "compact_then", "state": "none" }),
        Some(HeldPrompt {
            content,
            queued_at_ms,
            compactor,
            state: HeldState::Held,
            ..
        }) => serde_json::json!({
            "type": "compact_then",
            "state": "held",
            "content": content,
            "queued_at": queued_at_ms,
            "compactor": compactor,
        }),
        Some(HeldPrompt {
            content,
            state: HeldState::Returned(reason),
            ..
        }) => serde_json::json!({
            "type": "compact_then",
            "state": "returned",
            "content": content,
            "reason": reason,
        }),
    };
    serde_json::to_vec(&value).expect("a json object serializes")
}

/// The opener for the held prompt's turn: a `tug_notice` with origin `user`,
/// carrying the prompt's content blocks so the card draws the row the user
/// typed, chips and images included, under the turn's submission id.
pub fn user_notice_payload(
    session: &str,
    text: &str,
    content: &Value,
    submission_id: &str,
) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({
        "tug_session_id": session,
        "type": "tug_notice",
        "origin": "user",
        "text": text,
        "content": content,
        "submission_id": submission_id,
    }))
    .expect("a json object serializes")
}

/// A `user_message` carrying the prompt's own content blocks, byte for byte
/// what the card sent.
pub fn content_message_payload(session: &str, content: &Value, submission_id: &str) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({
        "tug_session_id": session,
        "type": "user_message",
        "content": content,
        "submission_id": submission_id,
    }))
    .expect("a json object serializes")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn reading(
        now: Instant,
        ago_mins: u64,
        family: Family,
        lifetime: Option<Duration>,
    ) -> CacheReading {
        CacheReading {
            at: now - Duration::from_secs(ago_mins * 60),
            family: Some(family),
            lifetime,
        }
    }

    // ── choose_compactor, one test per row of the rule ──

    #[test]
    fn warm_opus_compacts_on_opus() {
        // Warm Opus ($0.080) beats cold Sonnet ($0.149).
        let now = Instant::now();
        let r = reading(now, 10, Family::Opus, Some(ONE_HOUR));
        assert_eq!(
            choose_compactor(
                Some(&r),
                now,
                Some(Family::Opus),
                Some(Family::Sonnet),
                Some(150_000)
            ),
            Compactor::Current
        );
    }

    #[test]
    fn cold_opus_switches_to_the_sonnet_floor() {
        // Cold Sonnet ($0.149) beats cold Opus (~$0.30).
        let now = Instant::now();
        let r = reading(now, 61, Family::Opus, Some(ONE_HOUR));
        assert_eq!(
            choose_compactor(
                Some(&r),
                now,
                Some(Family::Opus),
                Some(Family::Sonnet),
                Some(150_000)
            ),
            Compactor::Switch("sonnet")
        );
    }

    #[test]
    fn no_reading_is_cold() {
        let now = Instant::now();
        assert_eq!(
            choose_compactor(
                None,
                now,
                Some(Family::Opus),
                Some(Family::Sonnet),
                Some(150_000)
            ),
            Compactor::Switch("sonnet")
        );
    }

    #[test]
    fn unknown_lifetime_is_cold() {
        let now = Instant::now();
        let r = reading(now, 1, Family::Opus, None);
        assert_eq!(
            choose_compactor(
                Some(&r),
                now,
                Some(Family::Opus),
                Some(Family::Sonnet),
                Some(150_000)
            ),
            Compactor::Switch("sonnet")
        );
    }

    #[test]
    fn at_the_floor_never_switches() {
        let now = Instant::now();
        assert_eq!(
            choose_compactor(
                None,
                now,
                Some(Family::Sonnet),
                Some(Family::Sonnet),
                Some(150_000)
            ),
            Compactor::Current
        );
    }

    #[test]
    fn below_the_floor_never_switches() {
        let now = Instant::now();
        assert_eq!(
            choose_compactor(
                None,
                now,
                Some(Family::Haiku),
                Some(Family::Sonnet),
                Some(150_000)
            ),
            Compactor::Current
        );
    }

    #[test]
    fn an_unranked_current_model_never_switches() {
        let now = Instant::now();
        assert_eq!(
            choose_compactor(
                None,
                now,
                family_of("fable"),
                Some(Family::Sonnet),
                Some(150_000)
            ),
            Compactor::Current
        );
    }

    #[test]
    fn no_floor_never_switches() {
        let now = Instant::now();
        assert_eq!(
            choose_compactor(None, now, Some(Family::Opus), None, Some(150_000)),
            Compactor::Current
        );
    }

    #[test]
    fn a_context_too_large_or_unknown_stays_on_the_current_model() {
        let now = Instant::now();
        for ctx in [Some(350_000), None] {
            assert_eq!(
                choose_compactor(None, now, Some(Family::Opus), Some(Family::Sonnet), ctx),
                Compactor::Current,
                "context {ctx:?}"
            );
        }
        assert_eq!(
            choose_compactor(
                None,
                now,
                Some(Family::Opus),
                Some(Family::Sonnet),
                Some(200_000)
            ),
            Compactor::Switch("sonnet"),
            "the limit itself fits"
        );
    }

    #[test]
    fn a_warm_reading_on_another_family_is_cold() {
        let now = Instant::now();
        let r = reading(now, 10, Family::Sonnet, Some(ONE_HOUR));
        assert_eq!(
            choose_compactor(
                Some(&r),
                now,
                Some(Family::Opus),
                Some(Family::Sonnet),
                Some(150_000)
            ),
            Compactor::Switch("sonnet")
        );
    }

    // ── family_of ──

    #[test]
    fn family_of_reads_selectors_ids_and_names() {
        assert_eq!(family_of("claude-opus-5-5[1m]"), Some(Family::Opus));
        assert_eq!(family_of("opus"), Some(Family::Opus));
        assert_eq!(family_of("Opus 5.5"), Some(Family::Opus));
        assert_eq!(family_of("claude-sonnet-5-5"), Some(Family::Sonnet));
        assert_eq!(family_of("haiku"), Some(Family::Haiku));
        assert_eq!(family_of("default"), None);
        assert_eq!(family_of("fable"), None);
        assert_eq!(family_of(""), None);
    }

    // ── cache_reading_from_cost_update ──

    fn cost_update(model_usage: Value) -> Value {
        json!({"type": "cost_update", "usage": {}, "modelUsage": model_usage})
    }

    #[test]
    fn a_one_hour_write_reads_an_hour() {
        let v = cost_update(json!({
            "claude-opus-5-5[1m]": {"costUSD": 0.42, "cacheCreationEphemeral1hInputTokens": 5200, "cacheCreationEphemeral5mInputTokens": 0},
            "claude-haiku-5-5": {"costUSD": 0.001, "cacheCreationEphemeral1hInputTokens": 0, "cacheCreationEphemeral5mInputTokens": 0}
        }));
        let now = Instant::now();
        let r = cache_reading_from_cost_update(&v, None, now).expect("a reading");
        assert_eq!(r.lifetime, Some(ONE_HOUR));
        assert_eq!(r.family, Some(Family::Opus));
        assert_eq!(r.at, now);
    }

    #[test]
    fn a_five_minute_only_write_reads_five_minutes() {
        let v = cost_update(json!({
            "claude-sonnet-5-5": {"costUSD": 0.15, "cacheCreationEphemeral1hInputTokens": 0, "cacheCreationEphemeral5mInputTokens": 90000}
        }));
        let r = cache_reading_from_cost_update(&v, None, Instant::now()).expect("a reading");
        assert_eq!(r.lifetime, Some(FIVE_MINUTES));
        assert_eq!(r.family, Some(Family::Sonnet));
    }

    #[test]
    fn a_read_only_turn_keeps_the_previous_lifetime() {
        let v = cost_update(json!({
            "claude-opus-5-5": {"costUSD": 0.05, "cacheReadInputTokens": 120000, "cacheCreationEphemeral1hInputTokens": 0, "cacheCreationEphemeral5mInputTokens": 0}
        }));
        let now = Instant::now();
        let prev = reading(now, 30, Family::Opus, Some(ONE_HOUR));
        let r = cache_reading_from_cost_update(&v, Some(&prev), now).expect("a reading");
        assert_eq!(r.lifetime, Some(ONE_HOUR));
        assert_eq!(r.at, now);
    }

    #[test]
    fn a_read_only_turn_with_no_previous_has_no_lifetime() {
        let v = cost_update(json!({
            "claude-opus-5-5": {"costUSD": 0.05, "cacheCreationEphemeral1hInputTokens": 0}
        }));
        let r = cache_reading_from_cost_update(&v, None, Instant::now()).expect("a reading");
        assert_eq!(r.lifetime, None);
    }

    #[test]
    fn another_frame_is_no_reading() {
        let v = json!({"type": "turn_complete", "modelUsage": {}});
        assert_eq!(
            cache_reading_from_cost_update(&v, None, Instant::now()),
            None
        );
    }

    #[test]
    fn the_main_model_is_the_costliest_entry() {
        let v = cost_update(json!({
            "claude-haiku-5-5": {"costUSD": 0.01},
            "claude-sonnet-5-5": {"costUSD": 0.30, "cacheCreationEphemeral1hInputTokens": 10},
            "claude-opus-5-5": {"costUSD": 0.02}
        }));
        let r = cache_reading_from_cost_update(&v, None, Instant::now()).expect("a reading");
        assert_eq!(r.family, Some(Family::Sonnet));
    }

    #[test]
    fn an_empty_model_usage_reads_usage_and_the_previous_family() {
        let v = json!({
            "type": "cost_update",
            "usage": {"cache_creation": {"ephemeral_1h_input_tokens": 0, "ephemeral_5m_input_tokens": 400}},
            "modelUsage": {}
        });
        let now = Instant::now();
        let prev = reading(now, 2, Family::Opus, Some(ONE_HOUR));
        let r = cache_reading_from_cost_update(&v, Some(&prev), now).expect("a reading");
        assert_eq!(r.lifetime, Some(FIVE_MINUTES));
        assert_eq!(r.family, Some(Family::Opus));
    }

    // ── the sideband frame and the turn's payloads ──

    fn held(state: HeldState) -> HeldPrompt {
        HeldPrompt {
            content: json!([{"type": "text", "text": "Fix it"}]),
            queued_at_ms: 1_765_450_000_000,
            compactor: Some("sonnet"),
            boundaries_at_issue: 0,
            turns_ended_at_issue: 3,
            state,
        }
    }

    #[test]
    fn the_sideband_frame_says_each_state() {
        let none: Value = serde_json::from_slice(&compact_then_payload(None)).unwrap();
        assert_eq!(none, json!({"type": "compact_then", "state": "none"}));

        let h: Value =
            serde_json::from_slice(&compact_then_payload(Some(&held(HeldState::Held)))).unwrap();
        assert_eq!(h["state"], "held");
        assert_eq!(h["content"][0]["text"], "Fix it");
        assert_eq!(h["queued_at"], 1_765_450_000_000_i64);
        assert_eq!(h["compactor"], "sonnet");

        let r: Value = serde_json::from_slice(&compact_then_payload(Some(&held(
            HeldState::Returned("canceled"),
        ))))
        .unwrap();
        assert_eq!(r["state"], "returned");
        assert_eq!(r["reason"], "canceled");
        assert_eq!(r["content"][0]["text"], "Fix it");
    }

    #[test]
    fn the_prompts_turn_carries_its_content_under_one_id() {
        let content = json!([{"type": "text", "text": "Fix it"}]);
        let notice: Value =
            serde_json::from_slice(&user_notice_payload("s1", "Fix it", &content, "b")).unwrap();
        assert_eq!(notice["type"], "tug_notice");
        assert_eq!(notice["origin"], "user");
        assert_eq!(notice["content"], content);
        assert_eq!(notice["submission_id"], "b");
        let message: Value =
            serde_json::from_slice(&content_message_payload("s1", &content, "b")).unwrap();
        assert_eq!(message["type"], "user_message");
        assert_eq!(message["content"], content);
        assert_eq!(message["submission_id"], "b");
        assert_eq!(message["tug_session_id"], "s1");
    }

    // ── instructions and prompt text ──

    #[test]
    fn compact_instructions_end_with_the_prompt() {
        assert_eq!(
            compact_instructions("Fix the bug"),
            "Compact so that the next request can be carried out with as much of the context it needs as can be preserved. Keep verbatim the files, decisions, constraints, open findings and exact identifiers that request depends on; summarize the rest. The next request is: Fix the bug"
        );
    }

    #[test]
    fn prompt_text_of_joins_text_and_drops_images() {
        let content = json!([
            {"type": "text", "text": "Look at this"},
            {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "AAAA"}},
            {"type": "text", "text": "and fix it"}
        ]);
        assert_eq!(prompt_text_of(&content), "Look at this\nand fix it");
        assert_eq!(prompt_text_of(&json!("not an array")), "");
    }
}
