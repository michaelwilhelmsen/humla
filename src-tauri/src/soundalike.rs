//! Strict sound-alike vocabulary fix for transcribers that take no prompt:
//! a vocabulary term replaces a single word that sounds like it to a
//! Norwegian ear and looks like a misheard name.

use std::collections::HashSet;

use crate::stt::Word;

/// A term's key may differ from a word's by this share of its length.
const MAX_SCORE: f64 = 0.10;
/// Terms of this many sounds or fewer must match exactly.
const SHORT_TERM: usize = 3;
/// A word's key shorter than this share of a term's is never compared.
const MIN_LENGTH_RATIO: f64 = 0.6;
/// Endings kept on a name, longest first.
const SUFFIXES: [&str; 3] = ["ens", "en", "s"];
const MIN_STEM: usize = 3;

/// A chunk after the fix. Word timings are the input's.
#[derive(Clone, Debug)]
pub struct Fixed {
    pub text: String,
    pub words: Vec<Word>,
}

/// A word as the sound key reads it: lowercase, accents stripped (æ, ø, å
/// kept; ä → æ, ö → ø, aa → å), letters only.
pub fn fold(word: &str) -> String {
    word.to_lowercase()
        .replace('ö', "ø")
        .replace('ä', "æ")
        .replace("aa", "å")
        .chars()
        .map(strip_accent)
        .filter(|c| c.is_alphabetic())
        .collect()
}

/// Replace misheard names in a chunk with the vocabulary terms they sound
/// like. `is_known` gets a word lowercased, letters only, and answers whether
/// the user's other notes already have it; such a word is never replaced.
///
/// When `words` is non-empty, a name is replaced only where it is a whole
/// word token in both the text and the words, so the two stay in step.
pub fn fix_soundalikes(
    text: &str,
    words: &[Word],
    terms: &[&str],
    is_known: impl Fn(&str) -> bool,
) -> Fixed {
    let terms: Vec<(&str, Vec<char>)> = terms
        .iter()
        .map(|t| {
            (
                *t,
                key(&t.replace(' ', ""), false).chars().collect::<Vec<_>>(),
            )
        })
        .filter(|(_, k)| !k.is_empty())
        .collect();
    let folded_terms: HashSet<String> = terms.iter().map(|(t, _)| fold(t)).collect();

    let text_tokens = tokens(text);
    let word_tokens: Vec<(usize, Token)> = words
        .iter()
        .enumerate()
        .flat_map(|(i, w)| tokens(&w.text).into_iter().map(move |t| (i, t)))
        .collect();
    let aligned = align(&text_tokens, &word_tokens);

    let mut new_text = text.to_string();
    let mut new_words = words.to_vec();
    for (i, token) in text_tokens.iter().enumerate().rev() {
        let Some(replacement) = best_term(token, &terms, &folded_terms, &is_known) else {
            continue;
        };
        if !words.is_empty() {
            let Some(j) = aligned[i] else { continue };
            let (w, wt) = &word_tokens[j];
            new_words[*w]
                .text
                .replace_range(wt.start..wt.end, &replacement);
        }
        new_text.replace_range(token.start..token.end, &replacement);
    }
    Fixed {
        text: new_text,
        words: new_words,
    }
}

struct Token<'a> {
    word: &'a str,
    start: usize,
    end: usize,
    /// Capitalised and not opening a sentence.
    capitalised: bool,
    acronym: bool,
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn tokens(text: &str) -> Vec<Token<'_>> {
    let mut out = Vec::new();
    let mut chars = text.char_indices().peekable();
    while let Some((start, c)) = chars.next() {
        if !is_word_char(c) {
            continue;
        }
        let mut end = start + c.len_utf8();
        while let Some(&(i, c)) = chars.peek() {
            if !(is_word_char(c) || c == '\'' || c == '-') {
                break;
            }
            end = i + c.len_utf8();
            chars.next();
        }
        let word = &text[start..end];
        let sentence_start = text[..start]
            .trim_end()
            .chars()
            .last()
            .is_none_or(|c| matches!(c, '.' | '?' | '!' | '…'));
        out.push(Token {
            word,
            start,
            end,
            capitalised: c.is_uppercase() && !sentence_start,
            acronym: word.chars().count() >= 2
                && word.chars().all(char::is_alphabetic)
                && word.chars().any(char::is_uppercase)
                && !word.chars().any(char::is_lowercase),
        });
    }
    out
}

/// For each text token, the index of the word token with the same spelling,
/// matched in order.
fn align(text: &[Token], words: &[(usize, Token)]) -> Vec<Option<usize>> {
    let mut next = 0;
    text.iter()
        .map(|t| {
            let found = (next..words.len()).find(|&j| words[j].1.word == t.word)?;
            next = found + 1;
            Some(found)
        })
        .collect()
}

/// The term (with the word's ending) a token should become, if any.
fn best_term(
    token: &Token,
    terms: &[(&str, Vec<char>)],
    folded_terms: &HashSet<String>,
    is_known: &impl Fn(&str) -> bool,
) -> Option<String> {
    let folded = fold(token.word);
    if !(token.capitalised || token.acronym) {
        return None;
    }
    if folded.is_empty() || folded_terms.contains(&folded) {
        return None;
    }
    let mut forms = vec![(folded.as_str(), "", false)];
    if token.acronym {
        forms.push((folded.as_str(), "", true));
    }
    for suffix in SUFFIXES {
        if let Some(stem) = folded.strip_suffix(suffix) {
            if stem.chars().count() >= MIN_STEM {
                forms.push((stem, suffix, false));
            }
        }
    }

    let mut best: Option<(i64, String)> = None;
    for (stem, suffix, acronym) in forms {
        let k: Vec<char> = key(stem, acronym).chars().collect();
        for (term, tk) in terms {
            if (k.len() as f64) < MIN_LENGTH_RATIO * tk.len() as f64 {
                continue;
            }
            let d = edit_distance(&k, tk);
            let score = d / tk.len() as f64;
            let close = if tk.len() <= SHORT_TERM {
                d == 0.0
            } else {
                score <= MAX_SCORE
            };
            let rank = (score * 1000.0).round() as i64;
            if close && best.as_ref().is_none_or(|(r, _)| rank < *r) {
                best = Some((rank, format!("{term}{suffix}")));
            }
        }
    }
    let written: String = token.word.to_lowercase().chars().filter(|c| c.is_alphabetic()).collect();
    best.filter(|_| !is_known(&written)).map(|(_, replacement)| replacement)
}

fn strip_accent(c: char) -> char {
    match c {
        'à' | 'á' | 'â' | 'ã' | 'ā' | 'ă' | 'ą' => 'a',
        'ç' | 'ć' | 'ĉ' | 'ċ' | 'č' => 'c',
        'ď' => 'd',
        'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ĕ' | 'ė' | 'ę' | 'ě' => 'e',
        'ĝ' | 'ğ' | 'ġ' | 'ģ' => 'g',
        'ĥ' => 'h',
        'ì' | 'í' | 'î' | 'ï' | 'ĩ' | 'ī' | 'ĭ' | 'į' => 'i',
        'ĵ' => 'j',
        'ķ' => 'k',
        'ĺ' | 'ļ' | 'ľ' => 'l',
        'ñ' | 'ń' | 'ņ' | 'ň' => 'n',
        'ò' | 'ó' | 'ô' | 'õ' | 'ō' | 'ŏ' | 'ő' => 'o',
        'ŕ' | 'ŗ' | 'ř' => 'r',
        'ś' | 'ŝ' | 'ş' | 'š' => 's',
        'ţ' | 'ť' => 't',
        'ù' | 'ú' | 'û' | 'ü' | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' => 'u',
        'ŵ' => 'w',
        'ý' | 'ÿ' | 'ŷ' => 'y',
        'ź' | 'ż' | 'ž' => 'z',
        c => c,
    }
}

fn letter_name(c: char) -> &'static str {
    match c {
        'a' => "a",
        'b' => "be",
        'c' => "se",
        'd' => "de",
        'e' => "e",
        'f' => "eff",
        'g' => "ge",
        'h' => "hå",
        'i' => "i",
        'j' => "je",
        'k' => "kå",
        'l' => "ell",
        'm' => "emm",
        'n' => "enn",
        'o' => "o",
        'p' => "pe",
        'q' => "ku",
        'r' => "ærr",
        's' => "ess",
        't' => "te",
        'u' => "u",
        'v' => "ve",
        'w' => "dobbeltve",
        'x' => "eks",
        'y' => "y",
        'z' => "sett",
        'æ' => "æ",
        'ø' => "ø",
        'å' => "å",
        _ => "",
    }
}

fn is_vowel(c: char) -> bool {
    matches!(c, 'a' | 'e' | 'i' | 'o' | 'u' | 'y' | 'æ' | 'ø' | 'å')
}

/// A spelling as sound classes. Consonants stay letters; vowels become
/// A (a), E (e, æ), I (i, y), O (o, å, u) and Ø (ø). X is sj/skj/sh/sch/rs,
/// C is kj/tj, T is the retroflex rd/rt. Repeats collapse to one.
fn key(word: &str, acronym: bool) -> String {
    let mut w = fold(word);
    if acronym {
        w = w
            .chars()
            .map(|c| match letter_name(c) {
                "" => c.to_string(),
                name => name.to_string(),
            })
            .collect();
    }
    for (from, to) in [
        ("sch", "X"),
        ("skj", "X"),
        ("sj", "X"),
        ("sh", "X"),
        ("kj", "C"),
        ("tj", "C"),
        ("ch", "k"),
        ("ck", "k"),
        ("ph", "f"),
        ("th", "t"),
        ("qu", "kv"),
        ("q", "k"),
        ("w", "v"),
        ("x", "ks"),
        ("z", "s"),
        ("gj", "j"),
        ("hj", "j"),
        ("lj", "j"),
    ] {
        w = w.replace(from, to);
    }
    if let Some(rest) = w.strip_prefix("hv") {
        w = format!("v{rest}");
    }

    let mut c: Vec<char> = w.chars().collect();
    for i in 0..c.len() {
        if c[i] == 'c' {
            c[i] = if matches!(c.get(i + 1), Some('e' | 'i' | 'y')) {
                's'
            } else {
                'k'
            };
        }
    }
    if c.first() == Some(&'y') && c.get(1).is_some_and(|&n| is_vowel(n) && n != 'y') {
        c[0] = 'j';
    }
    if c.ends_with(&['i', 'g']) {
        c.pop();
    }
    // Norwegian retroflexes: rd, rt and rs.
    c = merge_pairs(&c, 'r', &['d', 't'], 'T');
    c = merge_pairs(&c, 'r', &['s'], 'X');
    // d after l or n is silent.
    c = (0..c.len())
        .filter(|&i| !(c[i] == 'd' && i > 0 && matches!(c[i - 1], 'l' | 'n')))
        .map(|i| c[i])
        .collect();
    // h is heard only between vowels or before one at the start.
    c = (0..c.len())
        .filter(|&i| {
            c[i] != 'h'
                || !((i > 0 && !is_vowel(c[i - 1])) || c.get(i + 1).is_none_or(|&n| !is_vowel(n)))
        })
        .map(|i| c[i])
        .collect();
    let mut c: Vec<char> = c
        .into_iter()
        .map(|ch| match ch {
            'a' => 'A',
            'e' | 'æ' => 'E',
            'i' | 'y' => 'I',
            'o' | 'å' | 'u' => 'O',
            'ø' => 'Ø',
            ch => ch,
        })
        .collect();
    c.dedup();
    c.into_iter().collect()
}

/// Replace `first` followed by one of `second` with `to`, left to right.
fn merge_pairs(c: &[char], first: char, second: &[char], to: char) -> Vec<char> {
    let mut out = Vec::with_capacity(c.len());
    let mut i = 0;
    while i < c.len() {
        if c[i] == first && c.get(i + 1).is_some_and(|n| second.contains(n)) {
            out.push(to);
            i += 2;
        } else {
            out.push(c[i]);
            i += 1;
        }
    }
    out
}

fn is_vowel_class(c: char) -> bool {
    matches!(c, 'A' | 'E' | 'I' | 'O' | 'Ø')
}

const CLOSE_CONSONANTS: [&str; 9] = ["bp", "dtT", "rT", "gk", "vf", "sXC", "jI", "mn", "rl"];

fn substitution_cost(a: char, b: char) -> f64 {
    if a == b {
        0.0
    } else if is_vowel_class(a) && is_vowel_class(b) {
        0.4
    } else if CLOSE_CONSONANTS
        .iter()
        .any(|g| g.contains(a) && g.contains(b))
    {
        0.5
    } else {
        1.0
    }
}

fn indel_cost(c: char) -> f64 {
    if is_vowel_class(c) {
        0.4
    } else if matches!(c, 'h' | 'r' | 'j') {
        0.5
    } else {
        1.0
    }
}

/// Weighted edit distance between two keys.
fn edit_distance(a: &[char], b: &[char]) -> f64 {
    let mut prev: Vec<f64> = Vec::with_capacity(b.len() + 1);
    prev.push(0.0);
    for &cb in b {
        prev.push(prev.last().unwrap() + indel_cost(cb));
    }
    for &ca in a {
        let mut row = Vec::with_capacity(b.len() + 1);
        row.push(prev[0] + indel_cost(ca));
        for (j, &cb) in b.iter().enumerate() {
            let cost = (prev[j + 1] + indel_cost(ca))
                .min(row[j] + indel_cost(cb))
                .min(prev[j] + substitution_cost(ca, cb));
            row.push(cost);
        }
        prev = row;
    }
    prev[b.len()]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dist(a: &str, b: &str) -> f64 {
        let a: Vec<char> = a.chars().collect();
        let b: Vec<char> = b.chars().collect();
        edit_distance(&a, &b)
    }

    fn never(_: &str) -> bool {
        false
    }

    fn fix(text: &str, terms: &[&str]) -> String {
        fix_soundalikes(text, &[], terms, never).text
    }

    fn word(text: &str, start_ms: u64, end_ms: u64) -> Word {
        Word {
            text: text.into(),
            start_ms,
            end_ms,
        }
    }

    #[test]
    fn keys_map_spellings_to_sound_classes() {
        for (spelling, expected) in [
            ("Mikael", "mIkAEl"),
            ("Michael", "mIkAEl"),
            ("Schrövel", "XrØvEl"),
            ("Kjetrud", "CEtrOd"),
            ("Thorsvam", "tOXvAm"),
            ("Haalumo", "hOlOmO"),
            ("Cecivra", "sEsIvrA"),
            ("Yngmar", "IngmAr"),
            ("Yarvik", "jArvIk"),
            ("Rodtvane", "rOdtvAnE"),
            ("Pehh", "pE"),
            ("Øyvald", "ØIvAl"),
            ("Ærlig", "ErlI"),
            ("Quobble", "kvOblE"),
            ("Lddo", "ldO"),
            ("Zixxa", "sIksksA"),
            ("Hvalmo", "vAlmO"),
            ("Gjerdo", "jETO"),
            ("Phillam", "fIlAm"),
            ("Brecklo", "brEklO"),
            ("Fulldrig", "fOlrI"),
            ("Ahha", "A"),
            ("Céline", "sElInE"),
            ("Naïma", "nAImA"),
            ("Grönvik", "grØnvIk"),
            ("Säter", "sEtEr"),
            ("123", ""),
        ] {
            assert_eq!(key(spelling, false), expected, "{spelling}");
        }
    }

    #[test]
    fn abbreviations_are_keyed_by_norwegian_letter_names() {
        assert_eq!(key("SGO", true), "EsgEO");
        assert_eq!(key("FKT", true), "EfkOtE");
        assert_eq!(key("TAB", true), "tEAbE");
    }

    #[test]
    fn distance_weighs_close_sounds_lightly() {
        assert_eq!(dist("mIkAEl", "mIkAEl"), 0.0);
        assert!((dist("kAEl", "mIkAEl") - 1.4).abs() < 1e-9);
        assert!((dist("vAlOrEn", "vAlOr") - 1.4).abs() < 1e-9);
        assert!((dist("sXC", "XsC") - 1.0).abs() < 1e-9);
        assert!((dist("bpØ", "pbO") - 1.4).abs() < 1e-9);
        assert!((dist("rlj", "lrI") - 1.5).abs() < 1e-9);
        assert!((dist("abc", "") - 3.0).abs() < 1e-9);
    }

    #[test]
    fn fold_is_what_the_sound_key_reads() {
        assert_eq!(fold("Ångström-Øl 3x"), "ångstrømølx");
        assert_eq!(fold("Crème"), "creme");
        assert_eq!(fold("Gaarder"), "gårder");
    }

    #[test]
    fn a_misheard_name_mid_sentence_becomes_the_term() {
        assert_eq!(
            fix("Vi spurte Mikael om tallene.", &["Michael"]),
            "Vi spurte Michael om tallene."
        );
    }

    #[test]
    fn a_norwegian_ending_stays_on_the_name() {
        assert_eq!(
            fix("Det var Mikaels idé.", &["Michael"]),
            "Det var Michaels idé."
        );
        assert_eq!(
            fix("Vi brukte Valdoren i går.", &["Walldor"]),
            "Vi brukte Walldoren i går."
        );
    }

    #[test]
    fn an_abbreviation_matches_a_term_spelled_as_it_sounds() {
        assert_eq!(
            fix("Hun jobber i SGO nå.", &["Esgeo"]),
            "Hun jobber i Esgeo nå."
        );
    }

    #[test]
    fn the_closest_term_wins() {
        assert_eq!(
            fix(
                "Vi spurte Mikael om det.",
                &["Mikkelsen", "Michael", "Mikaela"]
            ),
            "Vi spurte Michael om det."
        );
    }

    #[test]
    fn a_lowercase_word_that_sounds_like_a_term_is_kept() {
        assert_eq!(
            fix("Vi må hvile litt nå.", &["Vile"]),
            "Vi må hvile litt nå."
        );
        assert_eq!(
            fix("Vi må Hvile litt nå.", &["Vile"]),
            "Vi må Vile litt nå."
        );
    }

    #[test]
    fn a_capitalised_word_opening_a_sentence_is_kept() {
        assert_eq!(fix("Mikael kom sent.", &["Michael"]), "Mikael kom sent.");
        assert_eq!(
            fix("Det var sent. Mikael kom!", &["Michael"]),
            "Det var sent. Mikael kom!"
        );
        assert_eq!(fix("Hvem? Mikael.", &["Michael"]), "Hvem? Mikael.");
    }

    #[test]
    fn a_word_the_other_notes_have_is_kept() {
        let fixed = fix_soundalikes("Vi spurte Mikael om det.", &[], &["Michael"], |w| {
            w == "mikael"
        });
        assert_eq!(fixed.text, "Vi spurte Mikael om det.");
    }

    #[test]
    fn the_known_word_check_sees_the_word_as_written() {
        let asked = std::cell::RefCell::new(Vec::new());
        fix_soundalikes("Vi spurte Gaarder og Grönvik.", &[], &["Garder", "Grenvik"], |w| {
            asked.borrow_mut().push(w.to_string());
            false
        });
        let mut asked = asked.into_inner();
        asked.sort();
        assert_eq!(asked, ["gaarder", "grönvik"]);
    }

    #[test]
    fn ordinary_words_that_sound_like_first_names_are_kept() {
        let names = ["Live", "Even", "Vile", "Hege", "Sol"];
        for text in [
            "Vi hadde live musikk i går.",
            "Det er even bedre nå.",
            "Vi må hvile litt etter lunsj.",
            "Hun satt i hagen hele dagen.",
            "Det var sol og varmt.",
            "Hage er fint om våren.",
        ] {
            assert_eq!(fix(text, &names), text);
        }
    }

    #[test]
    fn a_word_with_no_close_term_is_kept() {
        assert_eq!(
            fix("Vi spurte Torvald om det.", &["Michael"]),
            "Vi spurte Torvald om det."
        );
    }

    #[test]
    fn a_word_already_spelled_as_a_term_is_kept() {
        assert_eq!(
            fix("Vi spurte MICHAEL om det.", &["Michael"]),
            "Vi spurte MICHAEL om det."
        );
    }

    #[test]
    fn several_words_are_never_joined_into_one_term() {
        assert_eq!(
            fix("Vi spurte Mi Kael om det.", &["Michael"]),
            "Vi spurte Mi Kael om det."
        );
    }

    #[test]
    fn a_short_term_needs_an_exact_sound_match() {
        assert_eq!(
            fix("Vi ringte Olla i går.", &["Ola"]),
            "Vi ringte Ola i går."
        );
        assert_eq!(
            fix("Vi ringte Ole i går.", &["Ola"]),
            "Vi ringte Ole i går."
        );
    }

    #[test]
    fn no_vocabulary_changes_nothing() {
        let words = [
            word("Vi", 0, 200),
            word(" spurte", 200, 500),
            word(" Mikael.", 500, 900),
        ];
        let fixed = fix_soundalikes("Vi spurte Mikael.", &words, &[], never);
        assert_eq!(fixed.text, "Vi spurte Mikael.");
        assert_eq!(fixed.words.len(), 3);
        assert_eq!(fixed.words[2].text, " Mikael.");
    }

    #[test]
    fn words_are_replaced_like_the_text_and_keep_their_timings() {
        let words = [
            word(" Mikael", 0, 400),
            word(" ga", 400, 600),
            word(" Mikaels,", 600, 1000),
            word(" notat", 1000, 1300),
            word(" til", 1300, 1400),
            word(" SGO.", 1400, 1900),
        ];
        let fixed = fix_soundalikes(
            "Mikael ga Mikaels, notat til SGO.",
            &words,
            &["Michael", "Esgeo"],
            never,
        );
        assert_eq!(fixed.text, "Mikael ga Michaels, notat til Esgeo.");
        let texts: Vec<_> = fixed.words.iter().map(|w| w.text.as_str()).collect();
        assert_eq!(
            texts,
            [" Mikael", " ga", " Michaels,", " notat", " til", " Esgeo."]
        );
        let times: Vec<_> = fixed.words.iter().map(|w| (w.start_ms, w.end_ms)).collect();
        assert_eq!(
            times,
            [
                (0, 400),
                (400, 600),
                (600, 1000),
                (1000, 1300),
                (1300, 1400),
                (1400, 1900)
            ]
        );
    }

    #[test]
    fn a_name_the_words_split_differently_is_kept_in_both() {
        let words = [
            word("Vi", 0, 100),
            word(" spurte", 100, 300),
            word(" Mika", 300, 450),
            word("el.", 450, 600),
        ];
        let fixed = fix_soundalikes("Vi spurte Mikael.", &words, &["Michael"], never);
        assert_eq!(fixed.text, "Vi spurte Mikael.");
        let texts: Vec<_> = fixed.words.iter().map(|w| w.text.as_str()).collect();
        assert_eq!(texts, ["Vi", " spurte", " Mika", "el."]);
    }
}
