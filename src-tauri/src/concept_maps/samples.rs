//! The sample concept map: cellular respiration, laid out top-down, for the first sample course.

use super::{Edge, MapInput, Node};

pub fn sample_map(course_id: &str, outcome_id: Option<String>) -> MapInput {
    // (key, label, kind, x, y, description)
    let nodes: [(&str, &str, &str, f64, f64, &str); 9] = [
        (
            "resp",
            "Cellular respiration",
            "concept",
            400.0,
            40.0,
            "How cells release energy stored in glucose.",
        ),
        (
            "glyc",
            "Glycolysis",
            "concept",
            120.0,
            200.0,
            "In the cytoplasm; needs no oxygen.",
        ),
        (
            "krebs",
            "Krebs cycle",
            "concept",
            400.0,
            200.0,
            "In the mitochondrial matrix.",
        ),
        (
            "etc",
            "Electron transport chain",
            "concept",
            680.0,
            200.0,
            "On the inner mitochondrial membrane.",
        ),
        ("pyr", "Pyruvate", "example", 120.0, 360.0, ""),
        ("nadh", "NADH and FADH2", "example", 400.0, 360.0, ""),
        (
            "atp",
            "ATP",
            "concept",
            680.0,
            360.0,
            "The cell's energy currency.",
        ),
        (
            "o2",
            "Oxygen",
            "example",
            900.0,
            360.0,
            "The final electron acceptor.",
        ),
        (
            "q",
            "Why does a cell without oxygen make so little ATP?",
            "question",
            400.0,
            500.0,
            "",
        ),
    ];
    let edges: [(&str, &str, &str); 9] = [
        ("resp", "glyc", "starts with"),
        ("resp", "krebs", "continues in"),
        ("resp", "etc", "ends in"),
        ("glyc", "pyr", "produces"),
        ("pyr", "krebs", "feeds"),
        ("krebs", "nadh", "produces"),
        ("nadh", "etc", "carry electrons to"),
        ("etc", "atp", "makes most of the"),
        ("o2", "etc", "is needed by"),
    ];
    let id = |k: &str| {
        format!(
            "sample-{k}-{}",
            course_id
                .chars()
                .filter(char::is_ascii_alphanumeric)
                .collect::<String>()
        )
    };
    MapInput {
        title: "Cellular respiration".into(),
        description: "Sample map: how the stages of respiration connect.".into(),
        course_id: Some(course_id.into()),
        curriculum_node_id: None,
        nodes: nodes
            .iter()
            .map(|(k, label, kind, x, y, d)| Node {
                id: id(k),
                label: (*label).into(),
                description: (*d).into(),
                kind: (*kind).into(),
                color: String::new(),
                x: *x,
                y: *y,
                outcome_id: if *k == "resp" {
                    outcome_id.clone()
                } else {
                    None
                },
                resource_ids: Vec::new(),
            })
            .collect(),
        edges: edges
            .iter()
            .enumerate()
            .map(|(i, (a, b, label))| Edge {
                id: id(&format!("e{i}")),
                from_id: id(a),
                to_id: id(b),
                label: (*label).into(),
                directed: true,
            })
            .collect(),
    }
}
