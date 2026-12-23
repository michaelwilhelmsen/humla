//! Off macOS there is no calendar banner to be seen.

pub(super) fn is_here() -> bool {
    false
}

pub(super) fn observe(_back: impl Fn() + Clone + Send + Sync + 'static) {}
