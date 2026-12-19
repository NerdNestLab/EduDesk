//! Policy gate (docs/06 §6.5): which pieces of context a request may carry to a profile.
//! Student names and records never go to a provider on the internet; for a local model they need
//! the teacher's consent for that request and the profile's permission.

use serde::Serialize;

use super::{DataClass, Fragment, Locality};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dropped {
    pub label: String,
    pub class: DataClass,
    pub reason: String,
}

#[derive(Debug, Default)]
pub struct Gated {
    pub kept: Vec<Fragment>,
    pub dropped: Vec<Dropped>,
}

pub fn gate(
    fragments: Vec<Fragment>,
    task_classes: &[DataClass],
    profile_classes: &[DataClass],
    locality: Locality,
    student_consent: bool,
) -> Gated {
    let mut out = Gated::default();
    for f in fragments {
        let reason = match f.class {
            // What the teacher typed for this request is what the request is.
            DataClass::UserPrompt => None,
            DataClass::StudentIdentifiable if locality == Locality::Remote => Some(
                "student names and records are never sent to providers on the internet".to_string(),
            ),
            DataClass::StudentIdentifiable if !student_consent => {
                Some("student records need your permission for each request".to_string())
            }
            c if !task_classes.contains(&c) => {
                Some(format!("this task does not use {}", c.label()))
            }
            c if !profile_classes.contains(&c) => Some(format!(
                "this provider is not allowed to receive {}",
                c.label()
            )),
            _ => None,
        };
        match reason {
            None => out.kept.push(f),
            Some(reason) => out.dropped.push(Dropped {
                label: f.label,
                class: f.class,
                reason,
            }),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frag(class: DataClass) -> Fragment {
        Fragment {
            class,
            label: format!("{class:?}"),
            source: "x".into(),
            text: "t".into(),
        }
    }

    #[test]
    fn student_records_never_go_remote_even_when_allowed() {
        let all = DataClass::ALL;
        let g = gate(
            vec![frag(DataClass::StudentIdentifiable)],
            &all,
            &all,
            Locality::Remote,
            true,
        );
        assert!(g.kept.is_empty());
        assert!(g.dropped[0].reason.contains("never"));
        // Locally only with consent.
        let g = gate(
            vec![frag(DataClass::StudentIdentifiable)],
            &all,
            &all,
            Locality::Local,
            false,
        );
        assert!(g.kept.is_empty());
        let g = gate(
            vec![frag(DataClass::StudentIdentifiable)],
            &all,
            &all,
            Locality::Local,
            true,
        );
        assert_eq!(g.kept.len(), 1);
    }

    #[test]
    fn task_and_profile_both_narrow_the_classes() {
        let task = [DataClass::UserPrompt, DataClass::LessonContent];
        let profile = [DataClass::LessonContent, DataClass::CourseMeta];
        let g = gate(
            vec![
                frag(DataClass::UserPrompt),
                frag(DataClass::LessonContent),
                frag(DataClass::CourseMeta),
                frag(DataClass::Outcomes),
            ],
            &task,
            &profile,
            Locality::Remote,
            false,
        );
        let kept: Vec<_> = g.kept.iter().map(|f| f.class).collect();
        assert_eq!(kept, [DataClass::UserPrompt, DataClass::LessonContent]);
        assert_eq!(g.dropped.len(), 2);
    }
}
