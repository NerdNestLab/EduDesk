use rusqlite::Connection;

use super::*;
use crate::trash::{self, Kind};

fn db() -> Connection {
    let c = crate::ai::test_db();
    c.execute_batch(
        "INSERT INTO courses (id, code, name) VALUES ('c1', 'BIO 201', 'Cell Biology'), ('c2', 'CHEM 101', 'Chemistry');
         INSERT INTO outcomes (id, course_id, code, text, position) VALUES
           ('o1', 'c1', 'CO1', 'Explain cellular respiration', 0),
           ('o2', 'c2', 'CO1', 'Balance equations', 0);
         INSERT INTO curriculum_nodes (id, course_id, parent_id, kind, title, position) VALUES
           ('u1', 'c1', NULL, 'unit', 'Cells', 0),
           ('u2', 'c2', NULL, 'unit', 'Atoms', 0);",
    )
    .unwrap();
    c
}

fn node(id: &str, label: &str) -> Node {
    Node {
        id: id.into(),
        label: label.into(),
        kind: "concept".into(),
        ..Default::default()
    }
}

fn edge(id: &str, from: &str, to: &str) -> Edge {
    Edge {
        id: id.into(),
        from_id: from.into(),
        to_id: to.into(),
        label: " leads to ".into(),
        directed: true,
    }
}

fn input() -> MapInput {
    let mut a = node("n1", " Cell ");
    a.outcome_id = Some("o1".into());
    a.resource_ids = vec!["r1".into(), "r1".into(), "bad id!".into()];
    let mut b = node("n2", "Nucleus");
    b.outcome_id = Some("o2".into()); // of another course: unlinked
    MapInput {
        title: " Cells ".into(),
        description: String::new(),
        course_id: Some("c1".into()),
        curriculum_node_id: Some("u1".into()),
        nodes: vec![a, b, node("n3", "DNA")],
        edges: vec![edge("e1", "n1", "n2"), edge("e2", "n2", "n3")],
    }
}

#[test]
fn create_and_read_back() {
    let mut c = db();
    let m = create(&mut c, input()).unwrap();
    assert_eq!(m.meta.title, "Cells");
    assert_eq!(m.meta.revision, 1);
    assert_eq!(m.meta.node_count, 3);
    assert_eq!(m.nodes[0].label, "Cell");
    assert_eq!(m.nodes[0].outcome_id.as_deref(), Some("o1"));
    assert_eq!(m.nodes[0].resource_ids, vec!["r1".to_string()]);
    assert_eq!(m.nodes[1].outcome_id, None);
    assert_eq!(m.edges.len(), 2);
    assert_eq!(m.edges[0].label, "leads to");
    assert_eq!(list(&c, Some("c1")).unwrap().len(), 1);
    assert!(list(&c, Some("c2")).unwrap().is_empty());
}

#[test]
fn validation() {
    let mut c = db();
    let mut i = input();
    i.edges.push(edge("e3", "n1", "n1"));
    assert!(create(&mut c, i).is_err(), "self-loop");
    let mut i = input();
    i.edges.push(edge("e3", "n1", "missing"));
    assert!(create(&mut c, i).is_err(), "dangling edge");
    let mut i = input();
    i.edges.push(edge("e3", "n1", "n2"));
    assert!(create(&mut c, i).is_err(), "duplicate link");
    let mut i = input();
    i.nodes.push(node("n1", "Again"));
    assert!(create(&mut c, i).is_err(), "duplicate id");
    let mut i = input();
    i.nodes[0].label = "  ".into();
    assert!(create(&mut c, i).is_err(), "empty label");
    let mut i = input();
    i.nodes[0].color = "red".into();
    assert!(create(&mut c, i).is_err(), "bad colour");
    let mut i = input();
    i.nodes[0].x = f64::NAN;
    assert!(create(&mut c, i).is_err(), "bad position");
    let mut i = input();
    i.curriculum_node_id = Some("u2".into());
    assert!(create(&mut c, i).is_err(), "unit of another course");
    let mut i = input();
    i.title = String::new();
    assert!(create(&mut c, i).is_err(), "no title");
    assert!(list(&c, None).unwrap().is_empty());
}

#[test]
fn save_replaces_the_graph_and_checks_the_revision() {
    let mut c = db();
    let m = create(&mut c, input()).unwrap();
    let mut i = input();
    i.nodes.pop();
    i.edges.pop();
    i.nodes[1].x = 120.5;
    let saved = save(&mut c, &m.meta.id, 1, i).unwrap();
    assert_eq!(saved.meta.revision, 2);
    assert_eq!(saved.nodes.len(), 2);
    assert_eq!(saved.edges.len(), 1);
    assert!((saved.nodes[1].x - 120.5).abs() < f64::EPSILON);
    let stale = save(&mut c, &m.meta.id, 1, input());
    assert!(matches!(stale, Err(AppError::Conflict(_))));
    assert_eq!(get(&c, &m.meta.id).unwrap().nodes.len(), 2);
}

#[test]
fn ids_of_another_map_are_refused_and_duplicate_gets_new_ones() {
    let mut c = db();
    let m = create(&mut c, input()).unwrap();
    assert!(create(&mut c, input()).is_err());
    let copy = duplicate(&mut c, &m.meta.id).unwrap();
    assert_eq!(copy.meta.title, "Cells (copy)");
    assert_eq!(copy.nodes.len(), 3);
    assert!(copy.nodes.iter().all(|n| !n.id.starts_with('n')));
    let ids: Vec<&str> = copy.nodes.iter().map(|n| n.id.as_str()).collect();
    assert!(
        copy.edges
            .iter()
            .all(|e| ids.contains(&e.from_id.as_str()) && ids.contains(&e.to_id.as_str()))
    );
}

#[test]
fn trash_and_course_deletion() {
    let mut c = db();
    let m = create(&mut c, input()).unwrap();
    trash::move_to_trash(&mut c, Kind::ConceptMap, &m.meta.id).unwrap();
    assert!(list(&c, None).unwrap().is_empty());
    assert!(get(&c, &m.meta.id).is_err());
    assert!(
        trash::list(&c)
            .unwrap()
            .iter()
            .any(|i| i.kind == "concept_map" && i.title == "Cells")
    );
    trash::restore(&mut c, Kind::ConceptMap, &m.meta.id).unwrap();
    assert_eq!(list(&c, None).unwrap().len(), 1);
    // Removing the unit keeps the map, unlinked; removing the course for good removes it.
    c.execute("DELETE FROM curriculum_nodes WHERE id = 'u1'", [])
        .unwrap();
    assert_eq!(get(&c, &m.meta.id).unwrap().meta.curriculum_node_id, None);
    c.execute("DELETE FROM courses WHERE id = 'c1'", [])
        .unwrap();
    let n: i64 = c
        .query_row("SELECT count(*) FROM concept_nodes", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn a_map_without_a_course() {
    let mut c = db();
    let mut i = input();
    i.course_id = None;
    i.curriculum_node_id = None;
    let m = create(&mut c, i).unwrap();
    // Without a course there are no outcomes to link to.
    assert_eq!(m.nodes[0].outcome_id, None);
    assert_eq!(list(&c, None).unwrap().len(), 1);
}

#[test]
fn sample_map() {
    let mut c = db();
    assert_eq!(add_samples(&mut c).unwrap(), 0);
    c.execute("UPDATE courses SET is_sample = 1 WHERE id = 'c1'", [])
        .unwrap();
    assert_eq!(add_samples(&mut c).unwrap(), 1);
    assert_eq!(add_samples(&mut c).unwrap(), 0);
    let maps = list(&c, Some("c1")).unwrap();
    assert!(maps[0].is_sample);
    let m = get(&c, &maps[0].id).unwrap();
    assert_eq!(m.nodes.len(), 9);
    assert_eq!(m.edges.len(), 9);
    assert_eq!(m.nodes[0].outcome_id.as_deref(), Some("o1"));
    crate::repo::remove_sample(&mut c).unwrap();
    let n: i64 = c
        .query_row("SELECT count(*) FROM concept_maps", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn pdf_of_a_drawing() {
    let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><rect x="10" y="10" width="80" height="40" fill="#ddeeff" stroke="#336"/><text x="20" y="35" font-size="12">Cell</text></svg>"##;
    let pdf = pdf("Cells", svg, crate::export::Paper::A4).unwrap();
    assert!(pdf.starts_with(b"%PDF"));
    assert!(super::pdf("x", "not svg", crate::export::Paper::A4).is_err());
}
