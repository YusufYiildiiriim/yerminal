use super::*;

#[test]
fn ids_are_generated_here_and_never_collide() {
    let mut list = Vec::new();
    let a = add(&mut list, "A", CHARMAP, "", 7).unwrap();
    let b = add(&mut list, "B", r"C:\Tools\b.exe", "", 7).unwrap();
    assert!(a.id.starts_with("custom-"));
    assert_ne!(a.id, b.id);
    assert_eq!(a.kind, "custom");
    assert!(builtin(&a.id).is_none());
}

#[test]
fn the_same_exe_is_not_listed_twice() {
    let mut list = Vec::new();
    add(&mut list, "A", CHARMAP, "", 1).unwrap();
    assert!(add(
        &mut list,
        "B",
        &CHARMAP.to_lowercase().replace('\\', "/"),
        "",
        2
    )
    .is_err());
    assert_eq!(list.len(), 1);
}

#[test]
fn update_and_remove_work_on_custom_apps_only() {
    let mut list = Vec::new();
    let app = add(&mut list, "A", CHARMAP, "", 1).unwrap();
    update(&mut list, &app.id, " Map ", " -x  y ").unwrap();
    assert_eq!(
        (list[0].name.as_str(), list[0].args.as_str()),
        ("Map", "-x  y")
    );
    assert!(update(&mut list, &app.id, "", "").is_err());
    assert!(update(&mut list, &app.id, "Map", "a\nb").is_err());
    assert_eq!(list[0].args, "-x  y", "a refused update changes nothing");
    assert!(update(&mut list, "youtube", "Y", "").is_err());
    assert!(remove(&mut list, "youtube").is_err());
    assert_eq!(remove(&mut list, &app.id).unwrap().exe_path, CHARMAP);
    assert!(list.is_empty());
}
