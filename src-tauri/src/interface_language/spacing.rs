
/// Spaces a value spliced between Chinese characters where it begins or ends
/// with a Latin letter or digit, as the glossary's style asks.
pub(crate) fn zh(value: &str) -> String {
    let trail = if latin(value.chars().last()) { " " } else { "" };
    format!("{}{trail}", zh_lead(value))
}

/// [`zh`] for a value followed by full-width punctuation, which takes no space.
pub(crate) fn zh_lead(value: &str) -> String {
    let lead = if latin(value.chars().next()) { " " } else { "" };
    format!("{lead}{value}")
}

pub(crate) fn latin(c: Option<char>) -> bool {
    c.is_some_and(|c| c.is_ascii_alphanumeric())
}
