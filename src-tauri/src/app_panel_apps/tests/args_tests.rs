use super::*;

#[test]
fn arguments_split_on_spaces_and_tabs() {
    assert_eq!(split_args("-avd Medium_Phone"), ["-avd", "Medium_Phone"]);
    assert_eq!(split_args("  a   b\tc  "), ["a", "b", "c"]);
    assert!(split_args("").is_empty());
    assert!(split_args("   ").is_empty());
}

#[test]
fn double_quotes_group_words_and_vanish() {
    assert_eq!(
        split_args(r#"-name "My Phone" x"#),
        ["-name", "My Phone", "x"]
    );
    assert_eq!(split_args(r#"a"b c"d"#), ["ab cd"]);
    assert_eq!(split_args(r#""""#), [""]);
    assert_eq!(
        split_args(r#"--path="C:\Program Files\x""#),
        [r"--path=C:\Program Files\x"]
    );
    // An unterminated quote runs to the end, as Windows does.
    assert_eq!(split_args(r#"a "b c"#), ["a", "b c"]);
}

#[test]
fn backslashes_only_count_before_a_quote() {
    assert_eq!(split_args(r"C:\dir\file a\b"), [r"C:\dir\file", r"a\b"]);
    // 2n backslashes + quote: n backslashes, the quote toggles grouping.
    assert_eq!(split_args(r#"a\\"b c" d"#), [r"a\b c", "d"]);
    // 2n+1 backslashes + quote: n backslashes and a literal quote.
    assert_eq!(split_args(r#"\"x"#), [r#""x"#]);
    assert_eq!(split_args(r#"a\\\"b"#), [r#"a\"b"#]);
    // A closing quote right after a path with a trailing doubled backslash.
    assert_eq!(split_args(r#""C:\dir\\" y"#), [r"C:\dir\", "y"]);
    // Inside a quoted part, two quotes make one literal quote.
    assert_eq!(split_args(r#""a ""b"" c""#), [r#"a "b" c"#]);
}

#[test]
fn shell_syntax_is_plain_text() {
    assert_eq!(
        split_args("a & b | c ; $env:X > out"),
        ["a", "&", "b", "|", "c", ";", "$env:X", ">", "out"]
    );
    assert_eq!(
        split_args(r"%LOCALAPPDATA%\x `echo` $(y)"),
        [r"%LOCALAPPDATA%\x", "`echo`", "$(y)"]
    );
}

#[test]
fn arguments_are_trimmed_short_and_printable() {
    assert_eq!(
        clean_args("  -avd Medium_Phone ").unwrap(),
        "-avd Medium_Phone"
    );
    assert_eq!(clean_args("").unwrap(), "");
    assert_eq!(clean_args("   ").unwrap(), "");
    for bad in ["a\nb", "a\rb", "a\0b", "a\x07b", "a\tb", "a\u{85}b"] {
        assert!(clean_args(bad).is_err(), "should refuse {bad:?}");
    }
    assert!(clean_args(&"x".repeat(MAX_ARGS_LEN)).is_ok());
    assert!(clean_args(&"x".repeat(MAX_ARGS_LEN + 1)).is_err());
    assert!(
        clean_args(&"\u{e9}".repeat(MAX_ARGS_LEN)).is_ok(),
        "the limit counts characters"
    );
}
