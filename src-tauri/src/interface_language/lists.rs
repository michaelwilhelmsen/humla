use crate::interface_language::Locale;

pub(crate) fn list(items: &[String], sep: &str, last_sep: &str) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [init @ .., last] => format!("{}{last_sep}{last}", init.join(sep)),
    }
}

/// A list of names in a sentence.
pub(crate) fn names(locale: Locale, items: &[String]) -> String {
    match locale {
        Locale::En => list(items, ", ", " and "),
        Locale::Nb => list(items, ", ", " og "),
        Locale::ZhHans => list(items, "、", "和"),
    }
}
