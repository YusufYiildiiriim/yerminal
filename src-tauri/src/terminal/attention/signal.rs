//! Finds "needs attention" signals in decoded PTY output: OSC 9 (iTerm2/Windows
//! Terminal style), OSC 777 `notify`, the simple form of kitty's OSC 99, and a
//! standalone BEL. Only observes; the text itself goes to xterm unchanged. Keeps
//! its state between chunks, so a sequence split across reads is still found.

/// An OSC longer than this is dropped (its terminator is still awaited).
pub(super) const MAX_OSC_BYTES: usize = 4096;
/// Title and body are cut to this many characters.
pub(super) const MAX_TEXT_CHARS: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SignalKind {
    Osc9,
    Osc777,
    Osc99,
    Bell,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct AttentionSignal {
    pub(crate) kind: SignalKind,
    pub(crate) title: Option<String>,
    pub(crate) body: Option<String>,
}

#[derive(Default)]
enum State {
    #[default]
    Normal,
    Escape,
    Osc,
    /// ESC seen inside an OSC: `\` ends it (ST), anything else aborts it.
    OscEscape,
}

#[derive(Default)]
pub(crate) struct AttentionSignalParser {
    state: State,
    osc: String,
    overflow: bool,
}

impl AttentionSignalParser {
    pub(crate) fn feed(&mut self, text: &str) -> Vec<AttentionSignal> {
        let mut signals = Vec::new();
        for character in text.chars() {
            self.step(character, &mut signals);
        }
        signals
    }

    fn step(&mut self, character: char, signals: &mut Vec<AttentionSignal>) {
        match self.state {
            State::Normal => match character {
                '\x1b' => self.state = State::Escape,
                '\x07' => signals.push(AttentionSignal { kind: SignalKind::Bell, title: None, body: None }),
                _ => {}
            },
            State::Escape => match character {
                ']' => {
                    self.osc.clear();
                    self.overflow = false;
                    self.state = State::Osc;
                }
                '\x1b' => {}
                _ => self.state = State::Normal,
            },
            State::Osc => match character {
                '\x07' => self.finish_osc(signals),
                '\x1b' => self.state = State::OscEscape,
                // CAN and SUB cancel the sequence.
                '\x18' | '\x1a' => self.state = State::Normal,
                _ if self.overflow => {}
                _ if self.osc.len() + character.len_utf8() > MAX_OSC_BYTES => self.overflow = true,
                _ => self.osc.push(character),
            },
            State::OscEscape => {
                if character == '\\' {
                    self.finish_osc(signals);
                } else {
                    self.state = State::Escape;
                    self.step(character, signals);
                }
            }
        }
    }

    fn finish_osc(&mut self, signals: &mut Vec<AttentionSignal>) {
        self.state = State::Normal;
        if self.overflow {
            return;
        }
        if let Some(signal) = interpret_osc(&self.osc) {
            signals.push(signal);
        }
    }
}

fn interpret_osc(osc: &str) -> Option<AttentionSignal> {
    let (code, rest) = osc.split_once(';')?;
    match code {
        "9" => osc9(rest),
        "777" => osc777(rest),
        "99" => osc99(rest),
        _ => None,
    }
}

/// `9;<message>`. ConEmu uses `9;<number>;...` for other things (4 = progress,
/// 9 = working directory), so a numeric first field is not a notification.
fn osc9(message: &str) -> Option<AttentionSignal> {
    let first = message.split(';').next().unwrap_or_default();
    if !first.is_empty() && first.chars().all(|character| character.is_ascii_digit()) {
        return None;
    }
    Some(AttentionSignal { kind: SignalKind::Osc9, title: None, body: text(message) })
}

/// `777;notify;<title>;<body>`; other 777 commands are ignored.
fn osc777(rest: &str) -> Option<AttentionSignal> {
    let payload = rest.strip_prefix("notify;")?;
    let (title, body) = payload.split_once(';').unwrap_or((payload, ""));
    Some(AttentionSignal { kind: SignalKind::Osc777, title: text(title), body: text(body) })
}

/// `99;<metadata>;<payload>`, plain-text payload only. `p=title` (default) or
/// `p=body` place the payload; queries and other parts are ignored.
fn osc99(rest: &str) -> Option<AttentionSignal> {
    let (metadata, payload) = rest.split_once(';')?;
    let mut part = "title";
    for entry in metadata.split(':') {
        match entry.split_once('=') {
            Some(("p", value)) => part = value,
            Some(("e", "1")) => return None,
            _ => {}
        }
    }
    let payload = text(payload)?;
    let (title, body) = match part {
        "title" => (Some(payload), None),
        "body" => (None, Some(payload)),
        _ => return None,
    };
    Some(AttentionSignal { kind: SignalKind::Osc99, title, body })
}

fn text(value: &str) -> Option<String> {
    let trimmed = value.trim();
    (!trimmed.is_empty()).then(|| trimmed.chars().take(MAX_TEXT_CHARS).collect())
}

#[cfg(test)]
mod tests;
