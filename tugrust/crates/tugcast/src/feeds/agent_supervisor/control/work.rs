//! The work family of CONTROL actions: the presses on an opened spike and an
//! opened checklist, on a cycle or on none.
//!
//! Each names one record by its id and makes one change to it, through the
//! same rule and under the same lock as the `tugtool spike` or `tugtool
//! checklist` verb of the same name, so a press and a verb cannot differ. The
//! changed record reaches the feed by its own file's watch, so a reply says
//! only whether anything changed, or carries the record's own refusal.
//!
//! Dropping an entry an answer made pointless is the cycle's ordinary drop,
//! `cycle_drop`, and is not here.

use super::super::*;
use serde_json::{Value, json};
use tugarc_core::checklist::{ChecklistRecord, change_checklist};
use tugarc_core::error::ArcError;
use tugarc_core::spike_record::{Effect, SpikeRecord, change_spike};
use tugcast_core::ControlAction;
use tugcore::instance::Paths;

/// One press: the record, and for an action on a part of it the number of
/// that part, which is an option, an entry or an item.
#[derive(Debug)]
struct WorkPress {
    project_dir: String,
    id: String,
    item: Option<u32>,
    /// The words of an added item.
    text: Option<String>,
}

/// Read a press's payload. `item` may arrive as a number or as text, and is
/// needed exactly by the actions that act on a part.
fn parse_work_press(action: ControlAction, payload: &[u8]) -> Result<WorkPress, String> {
    use ControlAction as A;
    let verb = action.as_str();
    let value: Value =
        serde_json::from_slice(payload).map_err(|_| format!("{verb} payload is not valid JSON"))?;
    let missing = |key: &str| format!("{verb} payload is missing {key}");
    let text = |key: &str| {
        let text = value.get(key)?.as_str()?.trim();
        (!text.is_empty()).then(|| text.to_owned())
    };
    let item = || {
        let item = value.get("item")?;
        let n = match item.as_u64() {
            Some(n) => u32::try_from(n).ok()?,
            None => item.as_str()?.trim().parse().ok()?,
        };
        Some(n)
    };
    Ok(WorkPress {
        project_dir: text("project_dir").ok_or_else(|| missing("project_dir"))?,
        id: text("id").ok_or_else(|| missing("id"))?,
        item: match action {
            A::SpikeChoose
            | A::SpikeKeep
            | A::ChecklistCheck
            | A::ChecklistDropItem
            | A::ChecklistPutBack => Some(item().ok_or_else(|| missing("item"))?),
            _ => None,
        },
        text: match action {
            A::ChecklistAdd => Some(text("text").ok_or_else(|| missing("text"))?),
            _ => None,
        },
    })
}

/// Make the change `action` asks for, and say whether it changed the record.
fn press(paths: &Paths, action: ControlAction, press: &WorkPress) -> Result<bool, ArcError> {
    use ControlAction as A;
    // Parsing gave a part's number to every action that needs one.
    let n = press.item.unwrap_or_default();
    let text = press.text.as_deref().unwrap_or_default();
    let spike = |rule: &dyn Fn(&mut SpikeRecord, &str) -> Result<bool, ArcError>| {
        change_spike(paths, &press.id, rule).map(|(_, changed)| changed)
    };
    let list = |rule: &dyn Fn(&mut ChecklistRecord, &str) -> Result<bool, ArcError>| {
        change_checklist(paths, &press.id, rule).map(|(_, changed)| changed)
    };
    match action {
        A::SpikeChoose => spike(&|s, at| s.choose(n, at)),
        A::SpikeAskAgain => spike(&|s, _| s.ask_again()),
        A::SpikeBlocks => spike(&|s, _| s.set_effect(Effect::Blocks)),
        A::SpikeInforms => spike(&|s, _| s.set_effect(Effect::Informs)),
        A::SpikeKeep => spike(&|s, _| s.keep(n)),
        A::SpikeDrop => spike(&|s, at| s.give_up(at)),
        A::ChecklistAdd => list(&|l, at| l.add_item(text, at).map(|_| true)),
        A::ChecklistCheck => list(&|l, at| l.check(n, at)),
        A::ChecklistDropItem => list(&|l, at| l.drop_item(n, at)),
        A::ChecklistPutBack => list(&|l, _| l.put_back(n)),
        A::ChecklistOrdered => list(&|l, _| l.set_ordered(true)),
        A::ChecklistUnordered => list(&|l, _| l.set_ordered(false)),
        A::ChecklistDrop => list(&|l, at| l.give_up(at)),
        other => Err(ArcError::Refused(format!(
            "{} is no press on a spike or a checklist",
            other.as_str()
        ))),
    }
}

/// The reply to one press: `<verb>_ok` with whether the record changed, or
/// `<verb>_err` with the record's own refusal, each naming what was pressed.
fn work_press_body(paths: &Paths, action: ControlAction, request: &WorkPress) -> Value {
    let verb = action.as_str();
    let mut body = json!({ "project_dir": request.project_dir, "id": request.id });
    if let Some(item) = request.item {
        body["item"] = json!(item);
    }
    match press(paths, action, request) {
        Ok(changed) => {
            body["action"] = json!(format!("{verb}_ok"));
            body["changed"] = json!(changed);
        }
        Err(err) => {
            body["action"] = json!(format!("{verb}_err"));
            body["message"] = json!(err.to_string());
        }
    }
    body
}

impl AgentSupervisor {
    /// The work family's share of [`AgentSupervisor::handle_control`].
    pub(in crate::feeds::agent_supervisor) async fn handle_work_control(
        &self,
        action: ControlAction,
        payload: &[u8],
    ) -> ControlOutcome {
        let verb = action.as_str();
        let refusal =
            |message: String| json!({ "action": format!("{verb}_err"), "message": message });
        let body = match parse_work_press(action, payload) {
            Ok(request) => tokio::task::spawn_blocking(move || {
                work_press_body(&Paths::from_env(), action, &request)
            })
            .await
            .unwrap_or_else(|err| refusal(format!("{verb} task failed: {err}"))),
            Err(message) => refusal(message),
        };
        send_control(&self.control_tx, body);
        ControlOutcome::Handled
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tugarc_core::checklist::{NewChecklist, checklist_here, create_checklist};
    use tugarc_core::spike_record::{NewOption, NewSpike, create_spike, spike_here};
    use tugarc_core::work_log::By;

    struct Scratch {
        _dirs: (tempfile::TempDir, tempfile::TempDir),
        repo: std::path::PathBuf,
        paths: Paths,
    }

    fn scratch() -> Scratch {
        let dirs = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        Scratch {
            repo: dirs.0.path().canonicalize().unwrap(),
            paths: Paths::under(&dirs.1.path().canonicalize().unwrap()),
            _dirs: dirs,
        }
    }

    impl Scratch {
        /// Send `action` on record `id` as the wire carries it.
        fn press(&self, action: ControlAction, id: &str, more: Value) -> Value {
            let mut payload = json!({ "project_dir": self.repo.to_str().unwrap(), "id": id });
            for (key, value) in more.as_object().unwrap() {
                payload[key] = value.clone();
            }
            let request = parse_work_press(action, payload.to_string().as_bytes()).unwrap();
            work_press_body(&self.paths, action, &request)
        }
    }

    #[test]
    fn each_press_on_a_spike_makes_its_own_change() {
        use ControlAction as A;
        let s = scratch();
        let option = |label: &str, drops: &[u32]| NewOption {
            label: label.into(),
            drops: drops.to_vec(),
            ..NewOption::default()
        };
        let new = NewSpike {
            question: "One database, or a file each?".into(),
            options: vec![option("One database", &[]), option("A file each", &[4])],
            ..NewSpike::default()
        };
        let id = create_spike(&s.paths, &s.repo, &new, &By::none())
            .unwrap()
            .id;
        let read = || spike_here(&s.paths, &s.repo, &id).unwrap();

        assert_eq!(
            s.press(A::SpikeInforms, &id, json!({})),
            json!({
                "action": "spike_informs_ok", "project_dir": s.repo.to_str().unwrap(),
                "id": id, "changed": true,
            })
        );
        assert_eq!(read().effect, Effect::Informs);
        s.press(A::SpikeBlocks, &id, json!({}));
        assert_eq!(read().effect, Effect::Blocks);

        let body = s.press(A::SpikeChoose, &id, json!({ "item": 2 }));
        assert_eq!(
            (&body["action"], &body["item"], &body["changed"]),
            (&json!("spike_choose_ok"), &json!(2), &json!(true))
        );
        assert_eq!(read().chosen().unwrap().label, "A file each");
        // The same press again changes nothing and is no refusal.
        let body = s.press(A::SpikeChoose, &id, json!({ "item": "2" }));
        assert_eq!(body["changed"], false);

        s.press(A::SpikeKeep, &id, json!({ "item": 4 }));
        assert_eq!(read().kept, [4]);

        // An answered question is not dropped, in the record's own words.
        let body = s.press(A::SpikeDrop, &id, json!({}));
        assert_eq!(body["action"], "spike_drop_err");
        assert!(
            body["message"].as_str().unwrap().contains("ask it again"),
            "{body}"
        );
        s.press(A::SpikeAskAgain, &id, json!({}));
        assert!(read().open() && read().kept.is_empty());
        s.press(A::SpikeDrop, &id, json!({}));
        assert!(read().dropped.is_some());
    }

    #[test]
    fn each_press_on_a_checklist_makes_its_own_change() {
        use ControlAction as A;
        let s = scratch();
        let new = NewChecklist {
            name: "Before the beta".into(),
            items: vec!["Read offline".into()],
            ..NewChecklist::default()
        };
        let id = create_checklist(&s.paths, &s.repo, &new, &By::none())
            .unwrap()
            .id;
        let states = || -> Vec<bool> {
            let list = checklist_here(&s.paths, &s.repo, &id).unwrap();
            list.items.iter().map(|i| i.is_settled()).collect()
        };

        let body = s.press(A::ChecklistAdd, &id, json!({ "text": " Name the app " }));
        assert_eq!(body["action"], "checklist_add_ok");
        assert_eq!(states(), [false, false]);

        // In order, the second item waits for the first.
        s.press(A::ChecklistOrdered, &id, json!({}));
        let body = s.press(A::ChecklistCheck, &id, json!({ "item": 2 }));
        assert_eq!(body["action"], "checklist_check_err");
        assert_eq!(body["item"], 2);
        assert!(
            body["message"].as_str().unwrap().contains("comes first"),
            "{body}"
        );
        s.press(A::ChecklistUnordered, &id, json!({}));
        s.press(A::ChecklistCheck, &id, json!({ "item": 2 }));
        assert_eq!(states(), [false, true]);
        s.press(A::ChecklistPutBack, &id, json!({ "item": 2 }));
        assert_eq!(states(), [false, false]);
        s.press(A::ChecklistDropItem, &id, json!({ "item": 1 }));
        assert_eq!(states(), [true, false]);
        s.press(A::ChecklistDrop, &id, json!({}));
        let list = checklist_here(&s.paths, &s.repo, &id).unwrap();
        assert!(list.dropped.is_some());

        // An id nothing here holds is refused rather than lost.
        let body = s.press(A::ChecklistDrop, "00ff00ff", json!({}));
        assert_eq!(body["action"], "checklist_drop_err");
    }

    #[test]
    fn a_press_names_its_record_and_the_part_it_acts_on() {
        use ControlAction as A;
        let refused = |action, payload: &str| {
            parse_work_press(action, payload.as_bytes()).expect_err("refused")
        };
        let id = r#"{"project_dir":"/p","id":"0a1b2c3d"}"#;
        assert_eq!(
            refused(A::SpikeDrop, r#"{"project_dir":"/p"}"#),
            "spike_drop payload is missing id"
        );
        for action in [
            A::SpikeChoose,
            A::SpikeKeep,
            A::ChecklistCheck,
            A::ChecklistDropItem,
            A::ChecklistPutBack,
        ] {
            assert_eq!(
                refused(action, id),
                format!("{} payload is missing item", action.as_str())
            );
        }
        assert_eq!(
            refused(A::ChecklistAdd, id),
            "checklist_add payload is missing text"
        );
        let whole = parse_work_press(A::ChecklistDrop, id.as_bytes()).unwrap();
        assert_eq!(whole.item, None);
    }
}
