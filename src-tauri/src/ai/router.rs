//! Router (docs/06 §6.3): which profile and model serve a task, and what to try next.
//! 1. the profile the teacher picked for this request, else the task's route, else the default
//!    profile, else the first enabled profile;
//! 2. then the route's fallback, else the first enabled local profile;
//! 3. a task marked "local only" uses local profiles only.

use rusqlite::Connection;

use super::store::{self, Profile};
use super::{AiError, Locality};
use crate::error::AppResult;

#[derive(Debug, Clone, PartialEq)]
pub struct Choice {
    pub profile: Profile,
    pub model: String,
}

pub fn candidates(
    conn: &Connection,
    task: &str,
    explicit_profile: Option<&str>,
    explicit_model: Option<&str>,
) -> AppResult<Result<Vec<Choice>, AiError>> {
    let profiles: Vec<Profile> = store::profiles(conn)?
        .into_iter()
        .filter(|p| p.enabled)
        .collect();
    let route = store::route(conn, task)?.unwrap_or_default();
    let settings = store::settings(conn)?;
    let find = |id: Option<&str>| {
        id.and_then(|id| profiles.iter().find(|p| p.id == id))
            .cloned()
    };

    let local_only = route.local_only;
    let allowed = |p: &Profile| !local_only || p.locality() == Locality::Local;

    let mut out: Vec<Choice> = Vec::new();
    let add = |p: Option<Profile>, model: Option<&str>, out: &mut Vec<Choice>| {
        let Some(p) = p.filter(allowed) else { return };
        if out.iter().any(|c| c.profile.id == p.id) {
            return;
        }
        let model = model
            .map(str::trim)
            .filter(|m| !m.is_empty())
            .map(String::from)
            .unwrap_or_else(|| p.default_model.trim().to_string());
        out.push(Choice { profile: p, model });
    };

    if let Some(id) = explicit_profile.filter(|s| !s.is_empty()) {
        add(find(Some(id)), explicit_model, &mut out);
    } else {
        let primary = find(route.profile_id.as_deref())
            .or_else(|| find(settings.default_profile_id.as_deref()))
            .or_else(|| profiles.iter().find(|p| allowed(p)).cloned());
        let model = explicit_model.or(route.model.as_deref());
        add(primary, model, &mut out);
    }
    let fallback = find(route.fallback_profile_id.as_deref()).or_else(|| {
        profiles
            .iter()
            .find(|p| p.locality() == Locality::Local)
            .cloned()
    });
    add(fallback, None, &mut out);

    if out.is_empty() {
        return Ok(Err(if local_only {
            AiError::NoProvider(
                "This task is set to use only models on this computer, and none is set up. Add Ollama or another local model in Settings → AI providers.".into(),
            )
        } else if explicit_profile.is_some() {
            AiError::NoProvider("That provider is switched off or was removed.".into())
        } else {
            AiError::NoProvider(
                "No AI provider is set up yet. Add one in Settings → AI providers.".into(),
            )
        }));
    }
    Ok(Ok(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::store::{Route, save_profile, save_routes};
    use crate::ai::{DataClass, ProviderKind};

    fn db() -> Connection {
        crate::ai::test_db()
    }

    fn profile(
        id: &str,
        kind: ProviderKind,
        base: Option<&str>,
        model: &str,
        enabled: bool,
    ) -> Profile {
        Profile {
            id: id.into(),
            name: id.into(),
            kind,
            base_url: base.map(String::from),
            default_model: model.into(),
            enabled,
            allowed_classes: vec![DataClass::UserPrompt],
            key_hint: None,
            position: 0,
        }
    }

    fn ids(c: &[Choice]) -> Vec<(&str, &str)> {
        c.iter()
            .map(|c| (c.profile.id.as_str(), c.model.as_str()))
            .collect()
    }

    #[test]
    fn route_default_and_local_fallback() {
        let mut conn = db();
        assert!(
            candidates(&conn, "chat.general", None, None)
                .unwrap()
                .is_err()
        );
        save_profile(
            &conn,
            &profile(
                "claude",
                ProviderKind::Anthropic,
                None,
                "claude-opus-5-5",
                true,
            ),
        )
        .unwrap();
        save_profile(
            &conn,
            &profile("gpt", ProviderKind::Openai, None, "m-1", true),
        )
        .unwrap();
        save_profile(
            &conn,
            &profile("llama", ProviderKind::Ollama, None, "llama", true),
        )
        .unwrap();
        save_profile(
            &conn,
            &profile("off", ProviderKind::Openai, None, "m", false),
        )
        .unwrap();

        // No route: first enabled profile, then the local one.
        let c = candidates(&conn, "chat.general", None, None)
            .unwrap()
            .unwrap();
        assert_eq!(ids(&c), [("claude", "claude-opus-5-5"), ("llama", "llama")]);

        // A route with its own model and fallback.
        save_routes(
            &mut conn,
            &[Route {
                task: "lesson.review".into(),
                profile_id: Some("gpt".into()),
                fallback_profile_id: Some("claude".into()),
                model: Some("m-2".into()),
                local_only: false,
            }],
        )
        .unwrap();
        let c = candidates(&conn, "lesson.review", None, None)
            .unwrap()
            .unwrap();
        assert_eq!(ids(&c), [("gpt", "m-2"), ("claude", "claude-opus-5-5")]);

        // The teacher's pick for this request wins; switched-off profiles never run.
        let c = candidates(&conn, "lesson.review", Some("llama"), Some("phi"))
            .unwrap()
            .unwrap();
        assert_eq!(ids(&c)[0], ("llama", "phi"));
        assert!(
            candidates(&conn, "chat.general", Some("off"), None)
                .unwrap()
                .unwrap()
                .iter()
                .all(|c| c.profile.id != "off")
        );
    }

    #[test]
    fn local_only_routes_use_this_computer() {
        let mut conn = db();
        save_profile(
            &conn,
            &profile("claude", ProviderKind::Anthropic, None, "c", true),
        )
        .unwrap();
        save_routes(
            &mut conn,
            &[Route {
                task: "differentiate".into(),
                local_only: true,
                ..Default::default()
            }],
        )
        .unwrap();
        assert!(
            candidates(&conn, "differentiate", None, None)
                .unwrap()
                .is_err()
        );
        save_profile(
            &conn,
            &profile(
                "lm",
                ProviderKind::OpenaiCompatible,
                Some("http://127.0.0.1:1234/v1"),
                "q",
                true,
            ),
        )
        .unwrap();
        let c = candidates(&conn, "differentiate", None, None)
            .unwrap()
            .unwrap();
        assert_eq!(ids(&c), [("lm", "q")]);
    }
}
