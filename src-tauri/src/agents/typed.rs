//! Text of the lines the app types into an agent's terminal.

/// Longest name put in a typed line, in characters.
const MAX_NAME_CHARS: usize = 80;

/// `name` for a typed line: only letters, digits, spaces and `-_.,:+=/`, so that nothing in it
/// means something to a shell should the line ever reach one. The name the user sees is not changed.
pub(super) fn typed_name(name: &str) -> String {
    let plain: String =
        name.chars().map(|c| if c.is_alphanumeric() || "-_.,:+=/".contains(c) { c } else { ' ' }).collect();
    let words: String = plain.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_NAME_CHARS).collect();
    if words.chars().any(char::is_alphanumeric) {
        words
    } else {
        "sub-agent".to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_keeps_its_words_and_loses_shell_characters() {
        assert_eq!(typed_name("Fix login (part 2)"), "Fix login part 2");
        assert_eq!(typed_name("a; rm -rf ~ | b && `c` > $d \"e\" 'f' {g}\r\nh"), "a rm -rf b c d e f g h");
        assert_eq!(typed_name("caf\u{e9}: v1.2"), "caf\u{e9}: v1.2");
    }

    #[test]
    fn a_name_without_words_gets_a_stand_in() {
        assert_eq!(typed_name("$(;)"), "sub-agent");
        assert_eq!(typed_name(""), "sub-agent");
    }
}
