//! Outside macOS there is no EventKit, so there is never a calendar to read.

use super::details::Invitation;
use super::event::Event;
use super::{Access, Calendar};

pub(super) async fn request() {}

pub(super) fn refresh() {}

pub(super) fn observe(_changed: impl Fn() + Send + Sync + 'static) {}

pub(super) async fn current_access() -> Option<Access> {
    Some(Access::Unsupported)
}

pub(super) async fn calendars() -> Option<Result<Vec<Calendar>, Access>> {
    Some(Err(Access::Unsupported))
}

pub(super) async fn events(_calendars: Vec<Calendar>, _from: i64, _to: i64) -> Option<Vec<Event>> {
    None
}

pub(super) async fn invitations(
    _calendars: Vec<Calendar>,
    _keys: Vec<String>,
    _starts_at: i64,
) -> Option<Vec<Invitation>> {
    None
}
