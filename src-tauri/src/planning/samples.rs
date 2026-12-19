//! A sample standards framework so the Outcome Mapper has something to show. The standards are
//! invented for EduDesk (not copied from any published framework). It is sample data: it goes
//! when the sample data is removed.

use super::{FrameworkInput, Standard};

const SAMPLE: [(&str, &str, &str); 12] = [
    (
        "Scientific practice",
        "SP.1",
        "Ask testable questions and form hypotheses from observations.",
    ),
    (
        "Scientific practice",
        "SP.2",
        "Plan and carry out investigations that control variables.",
    ),
    (
        "Scientific practice",
        "SP.3",
        "Analyse and interpret data, including with graphs and simple statistics.",
    ),
    (
        "Scientific practice",
        "SP.4",
        "Build explanations and arguments from evidence.",
    ),
    (
        "Scientific practice",
        "SP.5",
        "Communicate findings clearly in writing and in talk.",
    ),
    (
        "Life science",
        "LS.1",
        "Explain how the structures of cells carry out the functions of life.",
    ),
    (
        "Life science",
        "LS.2",
        "Describe how cells obtain, transform and use energy.",
    ),
    (
        "Life science",
        "LS.3",
        "Explain how genetic information is passed on and expressed.",
    ),
    (
        "Life science",
        "LS.4",
        "Relate the structure of organisms to how they survive in their environment.",
    ),
    (
        "Life science",
        "LS.5",
        "Explain how populations change over time through natural selection.",
    ),
    (
        "Quantitative reasoning",
        "QR.1",
        "Use units, scale and proportion correctly in calculations.",
    ),
    (
        "Quantitative reasoning",
        "QR.2",
        "Judge whether a result is reasonable and state its uncertainty.",
    ),
];

pub fn sample_framework() -> FrameworkInput {
    FrameworkInput {
        name: "Sample science standards".into(),
        description: "Invented standards for trying the Outcome Mapper. Replace them with your own framework, or paste one in.".into(),
        standards: SAMPLE
            .iter()
            .map(|(g, c, t)| Standard {
                id: String::new(),
                code: (*c).into(),
                text: (*t).into(),
                grouping: (*g).into(),
                links: 0,
            })
            .collect(),
    }
}
