//! DEFAULTS feed for tugcast.
//!
//! Pushes a single aggregated DEFAULTS frame — containing all domain snapshots
//! in one JSON object — to all WebSocket clients via a `watch::Sender<Frame>`.
//!
//! # Frame format
//!
//! Each DEFAULTS frame payload is a JSON object:
//! ```json
//! {
//!   "domains": {
//!     "dev.tugapp.deck.layout": {
//!       "generation": 42,
//!       "entries": {
//!         "layout": {"kind": "json", "value": {...}}
//!       }
//!     }
//!   }
//! }
//! ```
//!
//! A connection is sent every domain once, when it goes live (and again when
//! a subscription adds the feed). After that a frame carries the one domain
//! that changed: the page merges it into its cache by generation, so a frame
//! that names one domain leaves every other domain as the page holds it.
//!
//! # Who hears a change
//!
//! Card state ([`CARD_STATE_DOMAIN`]) is written on every scroll and typing
//! pause, by the page that owns the card, and is read back only by the shell,
//! which restores the deck from it, and by a body when it binds, which asks
//! for its own card's bag over HTTP. So its changes go out on a lane only
//! shells take, and a body never parses another card's state. Every other
//! domain's changes go to every page.
//!
//! # Design
//!
//! - [`defaults_feed`] returns a [`DefaultsFeed`]: the full snapshot, built
//!   on demand, and the two broadcast lanes of single-domain frames.
//! - An `on_domain_changed` callback builds the changed domain's frame,
//!   reading its entries and generation as one pair, and sends it on its lane.
//! - The `CallbackHandle` lives in the `DefaultsFeed`, so the callback runs as
//!   long as the router holds the feed.

use std::collections::BTreeMap;
use std::sync::Arc;

use serde_json::{Map, Value as JsonValue, json};
use tokio::sync::broadcast;
use tracing::{debug, warn};
use tugbank_core::{CallbackHandle, TugbankClient};
use tugcast_core::{FeedId, Frame};

use crate::defaults::value_to_tagged;

/// Ceiling for the assembled DEFAULTS frame, held below the web client's
/// 16 MB transport cap (`protocol.ts` `MAX_PAYLOAD_SIZE`) with headroom for
/// the JSON wrapper. The web client drops an over-cap frame, which would
/// hang boot; rather than emit one, the builder sheds the largest domains
/// until the frame fits (logging each). A degraded boot missing a bloated
/// domain beats a launch that never completes.
const SAFE_DEFAULTS_FRAME_BYTES: usize = 14 * 1024 * 1024;

/// The domain every card's state bag is written to, keyed by card id. Its
/// changes reach shells only (see the module header).
pub(crate) const CARD_STATE_DOMAIN: &str = "dev.tugapp.deck.cardstate";

/// Room for single-domain frames a slow page has not yet taken. A page that
/// falls further behind is sent the whole snapshot in their place.
const DELTA_LANE_CAPACITY: usize = 256;

// ── Payload builder ───────────────────────────────────────────────────────────

/// Build an aggregated DEFAULTS frame from the current state of `client`.
///
/// Returns a serialised JSON payload `{"domains":{...}}` containing all
/// domains. On error (e.g. a domain fails to load), the domain is omitted and
/// a warning is logged.
fn build_defaults_frame(client: &TugbankClient) -> Frame {
    let mut domains = build_domain_entries(client);

    // Never emit an over-cap frame (the web client drops it and boot hangs).
    // Sum the per-domain sizes; if over budget, shed the largest domains
    // first — the many small critical domains (theme, layout, positions)
    // always fit, and only a pathologically bloated domain gets dropped.
    let approx = |name: &str, size: usize| name.len() + size + 8; // "name":<obj>,
    let mut total: usize = 16 + domains.iter().map(|(n, _, s)| approx(n, *s)).sum::<usize>();
    if total > SAFE_DEFAULTS_FRAME_BYTES {
        domains.sort_by(|a, b| b.2.cmp(&a.2)); // largest first
        while total > SAFE_DEFAULTS_FRAME_BYTES && !domains.is_empty() {
            let (name, _, size) = domains.remove(0);
            total -= approx(&name, size);
            warn!(
                domain = %name,
                bytes = size,
                "defaults_feed: shedding oversized domain from boot frame (would exceed transport cap)"
            );
        }
    }

    let mut domains_map = Map::new();
    for (name, obj, _) in domains {
        domains_map.insert(name, obj);
    }
    let payload = json!({"domains": domains_map});
    let bytes = serde_json::to_vec(&payload).unwrap_or_default();
    Frame::new(FeedId::DEFAULTS, bytes)
}

/// Serialise each domain into `(name, json, serialized_byte_len)`. The size
/// is the domain object's own JSON length — used by the frame builder to
/// keep the aggregate under the transport cap.
fn build_domain_entries(client: &TugbankClient) -> Vec<(String, JsonValue, usize)> {
    let mut out: Vec<(String, JsonValue, usize)> = Vec::new();

    let domain_names = match client.list_domains() {
        Ok(names) => names,
        Err(e) => {
            warn!(error = %e, "defaults_feed: failed to list domains");
            return out;
        }
    };

    for domain_name in &domain_names {
        if let Some((domain_obj, size)) = build_domain_object(client, domain_name) {
            out.push((domain_name.clone(), domain_obj, size));
        }
    }

    out
}

/// One domain as `({"generation", "entries"}, serialized_byte_len)`, or
/// `None` when it cannot be read.
fn build_domain_object(client: &TugbankClient, domain_name: &str) -> Option<(JsonValue, usize)> {
    // The entries and the generation they were read at, as one pair, never a
    // fresh number beside cached entries: a frame built for another domain's
    // change between a write and its notice would otherwise carry the new
    // number with the old entries, and every page would drop the refreshed
    // frame as one it already has.
    let (snapshot, generation): (BTreeMap<String, tugbank_core::Value>, u64) =
        match client.read_domain_with_generation(domain_name) {
            Ok(pair) => pair,
            Err(e) => {
                warn!(domain = %domain_name, error = %e, "defaults_feed: failed to read domain");
                return None;
            }
        };

    let mut entries = Map::new();
    for (key, value) in &snapshot {
        let tagged = value_to_tagged(value);
        if let Ok(v) = serde_json::to_value(&tagged) {
            entries.insert(key.clone(), v);
        }
    }

    let domain_obj = json!({
        "generation": generation,
        "entries": entries,
    });
    let size = serde_json::to_vec(&domain_obj)
        .map(|b| b.len())
        .unwrap_or(0);
    Some((domain_obj, size))
}

/// A DEFAULTS frame carrying `domain_name` alone, or `None` when it cannot be
/// read or would exceed the transport cap on its own (the page keeps what it
/// holds, as the snapshot's shed does).
fn build_domain_frame(client: &TugbankClient, domain_name: &str) -> Option<Frame> {
    let (domain_obj, size) = build_domain_object(client, domain_name)?;
    if size > SAFE_DEFAULTS_FRAME_BYTES {
        warn!(
            domain = %domain_name,
            bytes = size,
            "defaults_feed: not sending an oversized domain (would exceed transport cap)"
        );
        return None;
    }
    let mut domains_map = Map::new();
    domains_map.insert(domain_name.to_string(), domain_obj);
    let bytes = serde_json::to_vec(&json!({ "domains": domains_map })).unwrap_or_default();
    Some(Frame::new(FeedId::DEFAULTS, bytes))
}

// ── defaults_feed ─────────────────────────────────────────────────────────────

/// The DEFAULTS feed as the router holds it: the snapshot a connection is
/// sent when it goes live, and the lanes of single-domain frames after it.
/// Cloned into every connection; the clones share one callback.
#[derive(Clone)]
pub struct DefaultsFeed {
    client: Arc<TugbankClient>,
    /// Changes to every domain but card state.
    deltas: broadcast::Sender<Frame>,
    /// Changes to card state, taken by shells only.
    card_state_deltas: broadcast::Sender<Frame>,
    _callback: Arc<CallbackHandle>,
}

impl DefaultsFeed {
    /// Every domain, built now: what a connection is sent once, and again
    /// when it falls behind a lane.
    pub fn snapshot(&self) -> Frame {
        build_defaults_frame(&self.client)
    }

    /// The lanes a connection takes: the shared one, and for a shell the
    /// card-state one too. Subscribe before sending the snapshot, so no
    /// change falls between the two; a change the snapshot already carries
    /// arrives again with a generation the page already holds, and is dropped.
    pub fn subscribe(&self, shell: bool) -> Vec<broadcast::Receiver<Frame>> {
        let mut lanes = vec![self.deltas.subscribe()];
        if shell {
            lanes.push(self.card_state_deltas.subscribe());
        }
        lanes
    }
}

/// Start the DEFAULTS feed: register the change callback that publishes each
/// changed domain on its lane, and return the feed for the router.
pub fn defaults_feed(client: Arc<TugbankClient>) -> DefaultsFeed {
    let (deltas, _) = broadcast::channel(DELTA_LANE_CAPACITY);
    let (card_state_deltas, _) = broadcast::channel(DELTA_LANE_CAPACITY);

    let cb_client = Arc::clone(&client);
    let cb_deltas = deltas.clone();
    let cb_card_state = card_state_deltas.clone();
    let callback = client.on_domain_changed(move |domain, _snapshot| {
        let lane = if domain == CARD_STATE_DOMAIN {
            &cb_card_state
        } else {
            &cb_deltas
        };
        // No receiver is not an error: no page is connected, and the next
        // one to connect is sent the snapshot.
        if lane.receiver_count() == 0 {
            return;
        }
        if let Some(frame) = build_domain_frame(&cb_client, domain) {
            debug!(domain = %domain, "defaults_feed: domain changed, sending it alone");
            let _ = lane.send(frame);
        }
    });

    DefaultsFeed {
        client,
        deltas,
        card_state_deltas,
        _callback: Arc::new(callback),
    }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::NamedTempFile;
    use tugbank_core::{TugbankClient, Value};

    /// The domains a DEFAULTS frame carries, by name.
    fn frame_domains(frame: &Frame) -> serde_json::Map<String, serde_json::Value> {
        let parsed: serde_json::Value = serde_json::from_slice(&frame.payload).expect("valid JSON");
        parsed
            .get("domains")
            .expect("domains key")
            .as_object()
            .expect("domains is object")
            .clone()
    }

    /// The snapshot a connection is sent carries every domain.
    #[tokio::test]
    async fn test_defaults_feed_aggregates_all_domains() {
        let tmp = NamedTempFile::new().expect("temp file");
        let client = TugbankClient::open(tmp.path()).expect("open failed");

        // Write two domains.
        client
            .set("domain.alpha", "key1", Value::String("hello".into()))
            .expect("set alpha");
        client
            .set("domain.beta", "key2", Value::I64(42))
            .expect("set beta");

        let client_arc = Arc::new(client);
        let feed = defaults_feed(Arc::clone(&client_arc));

        // The snapshot should contain both domains.
        let frame = feed.snapshot();
        assert_eq!(frame.feed_id, FeedId::DEFAULTS);
        assert!(!frame.payload.is_empty(), "payload should not be empty");

        let parsed: serde_json::Value = serde_json::from_slice(&frame.payload).expect("valid JSON");
        let domains = parsed
            .get("domains")
            .expect("domains key")
            .as_object()
            .expect("domains is object");

        assert!(domains.contains_key("domain.alpha"), "missing domain.alpha");
        assert!(domains.contains_key("domain.beta"), "missing domain.beta");

        // Verify domain.alpha has the expected entry.
        let alpha = &domains["domain.alpha"];
        let alpha_entries = alpha.get("entries").expect("entries").as_object().unwrap();
        assert!(alpha_entries.contains_key("key1"), "missing key1 in alpha");

        // Verify domain.beta has the expected entry.
        let beta = &domains["domain.beta"];
        let beta_entries = beta.get("entries").expect("entries").as_object().unwrap();
        assert!(beta_entries.contains_key("key2"), "missing key2 in beta");
    }

    /// A write goes out as the one domain it changed, at the generation it
    /// was written at, and leaves every other domain out.
    #[tokio::test]
    async fn a_change_is_sent_as_its_domain_alone() {
        let tmp = NamedTempFile::new().expect("temp file");
        let client = Arc::new(TugbankClient::open(tmp.path()).expect("open failed"));
        client
            .set("domain.alpha", "key1", Value::String("hello".into()))
            .expect("set alpha");
        let feed = defaults_feed(Arc::clone(&client));
        let mut lanes = feed.subscribe(false);

        client
            .set("domain.beta", "key2", Value::I64(42))
            .expect("set beta");
        // What tugcast's notification handler does when the write's datagram
        // arrives.
        client.refresh_domain("domain.beta");

        let frame = lanes[0].recv().await.expect("a frame for the change");
        let domains = frame_domains(&frame);
        assert_eq!(domains.len(), 1, "only the changed domain: {domains:?}");
        let beta = &domains["domain.beta"];
        assert!(
            beta["entries"].get("key2").is_some(),
            "carries the written key"
        );
        let (_, generation) = client
            .read_domain_with_generation("domain.beta")
            .expect("read beta");
        assert_eq!(beta["generation"].as_u64(), Some(generation));
    }

    /// Card state changes go to shells and to no other page; every other
    /// domain's changes go to both.
    #[tokio::test]
    async fn card_state_changes_reach_shells_only() {
        let tmp = NamedTempFile::new().expect("temp file");
        let client = Arc::new(TugbankClient::open(tmp.path()).expect("open failed"));
        let feed = defaults_feed(Arc::clone(&client));
        let mut body = feed.subscribe(false);
        let mut shell = feed.subscribe(true);
        assert_eq!(body.len(), 1);
        assert_eq!(shell.len(), 2);

        client
            .set(CARD_STATE_DOMAIN, "card-1", Value::String("{}".into()))
            .expect("set card state");
        client.refresh_domain(CARD_STATE_DOMAIN);
        client
            .set("dev.tugapp.app", "theme", Value::String("brio".into()))
            .expect("set theme");
        client.refresh_domain("dev.tugapp.app");

        // The shell's card-state lane carries the card-state change.
        let card_state = shell[1].recv().await.expect("card state for the shell");
        assert!(frame_domains(&card_state).contains_key(CARD_STATE_DOMAIN));
        // Both shared lanes carry the theme change, and only it.
        for lane in [&mut body[0], &mut shell[0]] {
            let frame = lane.recv().await.expect("theme change");
            let domains = frame_domains(&frame);
            assert!(domains.contains_key("dev.tugapp.app"));
            assert!(
                !domains.contains_key(CARD_STATE_DOMAIN),
                "card state never on the shared lane"
            );
        }
        assert!(body[0].try_recv().is_err(), "the body heard nothing more");
    }

    /// A domain that alone would blow the frame past the transport cap is
    /// shed, while the small critical domains survive — the frame stays
    /// under the cap so the web client never drops it (which would hang boot).
    #[tokio::test]
    async fn test_oversized_domain_is_shed_from_frame() {
        let tmp = NamedTempFile::new().expect("temp file");
        let client = TugbankClient::open(tmp.path()).expect("open failed");

        // A small critical domain that must always fit.
        client
            .set("dev.tugapp.app", "theme", Value::String("brio".into()))
            .expect("set app");
        // A single domain larger than the whole safe frame budget. The name is
        // synthetic: the shed is a property of the frame builder, not of any
        // particular domain, and no shipping domain is expected to reach it.
        let huge = "x".repeat(SAFE_DEFAULTS_FRAME_BYTES + 1024);
        client
            .set("dev.tugapp.test.bloat", "s1", Value::String(huge))
            .expect("set bloat");

        let frame = build_defaults_frame(&client);
        assert!(
            frame.payload.len() <= SAFE_DEFAULTS_FRAME_BYTES,
            "frame ({} bytes) must stay under the safe cap",
            frame.payload.len()
        );

        let parsed: serde_json::Value = serde_json::from_slice(&frame.payload).expect("valid JSON");
        let domains = parsed
            .get("domains")
            .expect("domains key")
            .as_object()
            .expect("domains is object");
        assert!(
            domains.contains_key("dev.tugapp.app"),
            "small critical domain must survive the shed"
        );
        assert!(
            !domains.contains_key("dev.tugapp.test.bloat"),
            "oversized domain must be shed from the boot frame"
        );
    }
}
