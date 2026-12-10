//! Minimal Tiptap-HTML → plain-text conversion, shared across the app.
//!
//! Not a full HTML parser: it handles the tags the Tiptap editor emits
//! (paragraphs, line breaks, headings, list items, blockquotes, tables) and
//! unescapes the common entities.

use std::ops::Range;

/// Strip Tiptap-emitted HTML to plain text, preserving paragraph and list
/// structure. Collapses runs of 3+ newlines to 2 so paragraph breaks survive
/// without unbounded whitespace, and trims the result.
pub fn html_to_text(html: &str) -> String {
    let s = tables_to_rows(html)
        .replace("<br>", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("</p>", "\n")
        .replace("</li>", "\n")
        .replace("</h1>", "\n")
        .replace("</h2>", "\n")
        .replace("</h3>", "\n")
        .replace("</h4>", "\n")
        .replace("</blockquote>", "\n")
        .replace("<li>", "- ");
    let out = strip_tags(&s, "")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ");
    let mut collapsed = String::with_capacity(out.len());
    let mut nl = 0;
    for c in out.chars() {
        if c == '\n' {
            nl += 1;
            if nl <= 2 {
                collapsed.push(c);
            }
        } else {
            nl = 0;
            collapsed.push(c);
        }
    }
    collapsed.trim().to_string()
}

/// `html` without its tags, `sep` in place of each.
fn strip_tags(html: &str, sep: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => {
                in_tag = true;
                out.push_str(sep);
            }
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out
}

/// Replace each `<table>` with Markdown pipe rows, its first row as the header,
/// so a reader of the text still sees which cell belongs to which column. A
/// table inside a cell becomes that cell's text.
fn tables_to_rows(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some((start, inner, end)) = next_element(rest, &["table"]) {
        out.push_str(&rest[..start]);
        let rows: Vec<Vec<String>> = inner_html_of(&rest[inner], &["tr"])
            .into_iter()
            .map(|row| inner_html_of(row, &["th", "td"]).into_iter().map(cell_text).collect())
            .filter(|cells: &Vec<String>| !cells.is_empty())
            .collect();
        out.push_str("\n\n");
        for (i, cells) in rows.iter().enumerate() {
            out.push_str(&format!("| {} |\n", cells.join(" | ")));
            if i == 0 {
                out.push_str(&format!("|{}\n", " --- |".repeat(cells.len())));
            }
        }
        out.push('\n');
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

/// The inner HTML of each top-level `<tag …>…</tag>` in `html` named one of
/// `tags`, in document order.
fn inner_html_of<'a>(html: &'a str, tags: &[&str]) -> Vec<&'a str> {
    let mut found = Vec::new();
    let mut rest = html;
    while let Some((_, inner, end)) = next_element(rest, tags) {
        found.push(&rest[inner]);
        rest = &rest[end..];
    }
    found
}

/// The first element in `html` named one of `tags`: where it opens, its inner
/// HTML and where it ends, its close matched past any element of the same name
/// nested inside it.
fn next_element(html: &str, tags: &[&str]) -> Option<(usize, Range<usize>, usize)> {
    let mut from = 0;
    let (start, tag) = loop {
        let lt = from + html[from..].find('<')?;
        match opens(&html[lt..], tags) {
            Some(tag) => break (lt, tag),
            None => from = lt + 1,
        }
    };
    let inner_start = start + html[start..].find('>')? + 1;
    let close = format!("</{tag}>");
    let mut depth = 1;
    let mut at = inner_start;
    loop {
        let lt = at + html[at..].find('<')?;
        if html[lt..].starts_with(&close) {
            depth -= 1;
            if depth == 0 {
                return Some((start, inner_start..lt, lt + close.len()));
            }
        } else if opens(&html[lt..], &[tag]).is_some() {
            depth += 1;
        }
        at = lt + 1;
    }
}

/// Which of `tags` the tag at the start of `s` opens. `<th` is not `<thead`.
fn opens<'t>(s: &str, tags: &[&'t str]) -> Option<&'t str> {
    let name = s.strip_prefix('<')?;
    tags.iter()
        .copied()
        .find(|t| name.strip_prefix(*t).is_some_and(|r| r.starts_with(['>', ' '])))
}

/// A cell's text on one line, a `|` in it escaped. Entities stay encoded for
/// `html_to_text` to unescape with the rest.
fn cell_text(html: &str) -> String {
    strip_tags(html, " ").split_whitespace().collect::<Vec<_>>().join(" ").replace('|', "\\|")
}

#[cfg(test)]
mod tests {
    use super::html_to_text;

    // What Tiptap's table extension writes for a pasted action-item table.
    const TABLE: &str = concat!(
        "<p>Action items</p>",
        r#"<table style="min-width: 75px;"><colgroup><col style="min-width: 25px;"><col style="min-width: 25px;"><col style="min-width: 25px;"></colgroup><tbody>"#,
        r#"<tr><th colspan="1" rowspan="1"><p>Action</p></th><th colspan="1" rowspan="1"><p>Owner</p></th><th colspan="1" rowspan="1"><p>Deadline</p></th></tr>"#,
        r#"<tr><td colspan="1" rowspan="1"><p>Send updated quote</p></td><td colspan="1" rowspan="1"><p>Alice</p></td><td colspan="1" rowspan="1"><p>Friday</p></td></tr>"#,
        "</tbody></table>",
        "<p>Next meeting Monday</p>",
    );

    #[test]
    fn paragraphs_and_lists_keep_their_lines() {
        assert_eq!(
            html_to_text("<h2>Agenda</h2><p>One &amp; two</p><ul><li><p>a</p></li><li><p>b</p></li></ul>"),
            "Agenda\nOne & two\n- a\n\n- b"
        );
    }

    #[test]
    fn a_table_becomes_markdown_rows_with_its_first_row_as_the_header() {
        assert_eq!(
            html_to_text(TABLE),
            "Action items\n\n| Action | Owner | Deadline |\n| --- | --- | --- |\n| Send updated quote | Alice | Friday |\n\nNext meeting Monday"
        );
    }

    #[test]
    fn a_cell_keeps_its_paragraphs_on_one_line_and_escapes_pipes() {
        let html = concat!(
            "<table><tbody>",
            "<tr><th><p>Q</p></th><th><p>A</p></th></tr>",
            "<tr><td><p>this | that</p><p>and more</p></td><td><p>x &lt; y</p></td></tr>",
            "<tr><td><p></p></td><td><p>b<br>c</p></td></tr>",
            "</tbody></table>",
        );
        assert_eq!(
            html_to_text(html),
            "| Q | A |\n| --- | --- |\n| this \\| that and more | x < y |\n|  | b c |"
        );
    }

    #[test]
    fn a_table_inside_a_cell_stays_inside_that_cell() {
        let inner = "<table><tbody><tr><td><p>in1</p></td><td><p>in2</p></td></tr></tbody></table>";
        let html = format!(
            "<table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr>\
             <tr><td>{inner}</td><td><p>b</p></td></tr></tbody></table><p>after</p>"
        );
        assert_eq!(html_to_text(&html), "| A | B |\n| --- | --- |\n| in1 in2 | b |\n\nafter");
    }
}
