//! Notifications Humla posts through macOS's UserNotifications: whether it
//! may, posting one with buttons, taking one back, and what the user clicked.

// Off macOS there is no UserNotifications, so its click and permission paths
// have no caller there.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

#[cfg(target_os = "macos")]
mod center;
#[cfg(not(target_os = "macos"))]
#[path = "center_other.rs"]
mod center;
#[cfg(target_os = "macos")]
mod chime;
mod in_window;
mod permission;

use std::collections::BTreeSet;
use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(target_os = "macos")]
use objc2_user_notifications::UNNotificationDefaultActionIdentifier;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;

use center::Center;
pub(crate) use in_window::Shown;
pub(crate) use permission::Authorization;

/// The event a click on a notification is emitted as, carrying a [`Response`].
/// A click that launches Humla can arrive before the window listens, so only
/// a listener added in `setup` is sure to hear that one.
pub(crate) const RESPONSE_EVENT: &str = "notification_response";

/// What the user clicked on a notification Humla posted.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Response {
    /// The id the notification was posted with.
    pub id: String,
    /// The button's id, or `None` for a click on the notification itself.
    pub action: Option<String>,
}

#[cfg(target_os = "macos")]
impl Response {
    /// The response to a click on notification `id`, from the identifier macOS
    /// reports for what was clicked.
    fn from_click(id: &str, action_identifier: &str) -> Response {
        // SAFETY: a constant string UserNotifications exports.
        let body = unsafe { UNNotificationDefaultActionIdentifier }.to_string();
        let action = (action_identifier != body).then(|| action_identifier.to_owned());
        Response { id: id.to_owned(), action }
    }
}

/// A button on a notification.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct Action {
    pub id: String,
    pub title: String,
}

/// macOS's current answer.
pub(crate) async fn status() -> Authorization {
    match Center::get() {
        Some(center) => center.authorization().await,
        None => Authorization::Unknown,
    }
}

/// Asks macOS, which shows its prompt only while nothing has been answered,
/// and waits for the answer.
pub(crate) async fn request() {
    if let Some(center) = Center::get() {
        center.request().await;
    }
}

/// Makes clicks reach the app. Runs in `setup`, since macOS hands a click that
/// launched Humla to whatever delegate is set as launching finishes.
pub(crate) fn install(app: &AppHandle) {
    if let Some(center) = Center::get() {
        center.install(app.clone());
    }
}

/// Posts notification `id` with a button per action. Asks macOS first when
/// nothing has been answered yet, and drops it when notifications are off.
pub(crate) fn notify(app: &AppHandle, id: &str, title: &str, body: &str, actions: &[Action]) {
    post(app, Notification::new(id, title, body, actions, Asking::Allowed));
}

/// [`notify`] for something the user didn't set out to be told about: left
/// out while nothing has been answered, rather than raising macOS's prompt.
pub(crate) fn notify_unasked(app: &AppHandle, id: &str, title: &str, body: &str, actions: &[Action]) {
    post(app, Notification::new(id, title, body, actions, Asking::Never));
}

/// [`notify_unasked`] with Humla's own quiet sound.
pub(crate) fn chime_unasked(app: &AppHandle, id: &str, title: &str, body: &str, actions: &[Action]) {
    post(app, Notification { chimes: true, ..Notification::new(id, title, body, actions, Asking::Never) });
}

fn post(app: &AppHandle, notification: Notification) {
    WANTED.lock().ask(&notification.id);
    let app = app.clone();
    tauri::async_runtime::spawn(async move { deliver(&app, notification).await });
}

/// Takes notification `id` off the screen and out of Notification Center.
pub(crate) fn dismiss(app: &AppHandle, id: &str) {
    WANTED.lock().take_back(id);
    in_window::remove(app, id);
    if let Some(center) = Center::get() {
        center.remove(id);
    }
}

/// The notifications up in Humla's own window.
pub(crate) fn in_window() -> Vec<Shown> {
    in_window::all()
}

/// The user pressed a button on notification `id` in the window, or closed it.
pub(crate) fn answered_in_window(app: &AppHandle, id: &str, action: Option<String>) {
    let was_up = in_window::remove(app, id);
    dismiss(app, id);
    // Pressed twice, it is answered once.
    if was_up && action.is_some() {
        report(app, Response { id: id.to_owned(), action });
    }
}

/// The ids of Humla's notifications that are in Notification Center, those of
/// an earlier run included.
pub(crate) async fn delivered() -> Vec<String> {
    match Center::get() {
        Some(center) => center.delivered().await,
        None => Vec::new(),
    }
}

/// A notification on its way to the user.
struct Notification {
    id: String,
    title: String,
    body: String,
    actions: Vec<Action>,
    asking: Asking,
    chimes: bool,
}

impl Notification {
    /// A command's error passed in as the body keeps its words, never the mark
    /// meant for the UI.
    fn new(id: &str, title: &str, body: &str, actions: &[Action], asking: Asking) -> Self {
        let plain = |text: &str| crate::interface_language::errors::unmark(text).0.to_owned();
        Notification {
            id: id.to_owned(),
            title: plain(title),
            body: plain(body),
            actions: actions.to_vec(),
            asking,
            chimes: false,
        }
    }
}

/// Whether a notification may raise macOS's prompt while nothing has been answered.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Asking {
    Allowed,
    Never,
}

/// Held while deciding a route, so a second notification waits for the answer
/// to a prompt the first one raised rather than raising its own.
static DECIDING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static CATEGORIES: parking_lot::Mutex<Categories> =
    parking_lot::Mutex::new(Categories(Vec::new()));
static WANTED: parking_lot::Mutex<Wanted> = parking_lot::Mutex::new(Wanted(BTreeSet::new()));
static SAID_PLAIN: AtomicBool = AtomicBool::new(false);
static SAID_OFF: AtomicBool = AtomicBool::new(false);

async fn deliver(app: &AppHandle, notification: Notification) {
    let center = Center::get();
    let chosen = {
        let _deciding = DECIDING.lock().await;
        let chosen = route(center.is_some(), status().await, notification.asking);
        if chosen == Route::AskFirst {
            request().await;
            route(center.is_some(), status().await, notification.asking)
        } else {
            chosen
        }
    };
    let category = match (chosen, center) {
        (Route::Post, Some(center)) => registered_category(center, &notification.actions).await,
        _ => None,
    };
    // A `dismiss` can come while this one waits on macOS.
    let is_wanted = WANTED.lock().has(&notification.id);
    if !is_wanted {
        return;
    }
    match chosen {
        Route::Post => {
            let Some(center) = center else { return };
            if let Err(e) = center.post(&notification, category.as_deref()).await {
                eprintln!("[notifications] couldn't post: {e}");
            }
        }
        Route::Plain => {
            say_once(
                &SAID_PLAIN,
                "not inside an app bundle, so notifications are plain banners without buttons",
            );
            let builder = app.notification().builder();
            if let Err(e) = builder.title(&notification.title).body(&notification.body).show() {
                eprintln!("[notifications] couldn't post: {e}");
            }
        }
        Route::AskFirst => {
            eprintln!("[notifications] macOS's prompt went unanswered, so nothing was posted");
        }
        Route::Unasked => {
            eprintln!("[notifications] Humla may not notify yet and this one doesn't ask, so it wasn't posted");
        }
        Route::Drop => say_once(&SAID_OFF, "notifications are off for Humla, so none are posted"),
    }
}

/// The category a notification with `actions` posts under, once macOS holds it.
async fn registered_category(center: Center, actions: &[Action]) -> Option<String> {
    let category = category(actions)?;
    // Registered under the lock, so two new categories can't reach macOS out
    // of order and the later set leave one out.
    {
        let mut known = CATEGORIES.lock();
        if let Some(all) = known.add(category.clone()) {
            center.register(&all);
        }
    }
    center.registered().await;
    Some(category.id)
}

/// macOS asks where notification `shown` goes, since Humla is the app in front.
#[cfg(target_os = "macos")]
fn asked(app: &AppHandle, shown: Shown, window_is_seen: bool) -> InFront {
    let is_wanted = WANTED.lock().has(&shown.id);
    if is_wanted {
        in_window::show(app, shown);
    } else {
        dismiss(app, &shown.id);
    }
    in_front(is_wanted, window_is_seen)
}

/// The buttons that go with category `id`.
#[cfg(target_os = "macos")]
fn actions_of(id: &str) -> Vec<Action> {
    let known = CATEGORIES.lock();
    known.0.iter().find(|c| c.id == id).map(|c| c.actions.clone()).unwrap_or_default()
}

/// The user clicked notification `id`, or a button on it.
#[cfg(target_os = "macos")]
fn clicked(app: &AppHandle, id: &str, action_identifier: &str) {
    in_window::remove(app, id);
    report(app, Response::from_click(id, action_identifier));
}

fn report(app: &AppHandle, response: Response) {
    eprintln!("[notifications] clicked {} (action {:?})", response.id, response.action);
    if let Err(e) = app.emit(RESPONSE_EVENT, &response) {
        eprintln!("[notifications] couldn't report a click: {e}");
    }
}

fn say_once(said: &AtomicBool, message: &str) {
    if !said.swap(true, Ordering::Relaxed) {
        eprintln!("[notifications] {message}");
    }
}

/// A set of buttons, registered with macOS under one id.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Category {
    id: String,
    actions: Vec<Action>,
}

/// The category a notification with `actions` posts under; none without buttons.
fn category(actions: &[Action]) -> Option<Category> {
    if actions.is_empty() {
        return None;
    }
    let buttons: Vec<(&str, &str)> =
        actions.iter().map(|a| (a.id.as_str(), a.title.as_str())).collect();
    let id = serde_json::to_string(&buttons).ok()?;
    Some(Category { id, actions: actions.to_vec() })
}

/// The categories handed to macOS by this process.
#[derive(Default)]
struct Categories(Vec<Category>);

impl Categories {
    /// Records `category`. When it is new, returns every category to hand
    /// macOS, since registering replaces the whole set.
    fn add(&mut self, category: Category) -> Option<Vec<Category>> {
        if self.0.iter().any(|known| known.id == category.id) {
            return None;
        }
        self.0.push(category);
        Some(self.0.clone())
    }
}

/// The ids of the notifications asked for and not taken back since. Posting
/// one takes macOS a while, and it can be taken back meanwhile.
#[derive(Default)]
struct Wanted(BTreeSet<String>);

impl Wanted {
    fn ask(&mut self, id: &str) {
        self.0.insert(id.to_owned());
    }

    fn has(&self, id: &str) -> bool {
        self.0.contains(id)
    }

    fn take_back(&mut self, id: &str) {
        self.0.remove(id);
    }
}

/// Where a notification goes while Humla is the app in front.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum InFront {
    /// Into Humla's window.
    Window,
    /// The window can't be seen, so macOS shows its banner too.
    Banner,
    /// It was taken back on its way.
    Nowhere,
}

fn in_front(is_wanted: bool, window_is_seen: bool) -> InFront {
    match (is_wanted, window_is_seen) {
        (true, true) => InFront::Window,
        (true, false) => InFront::Banner,
        (false, _) => InFront::Nowhere,
    }
}

/// How a notification reaches the user.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Route {
    /// Through UserNotifications.
    Post,
    /// Nothing has been answered yet: ask macOS, then post.
    AskFirst,
    /// Nothing has been answered yet, and this notification may not ask.
    Unasked,
    /// The plugin's plain banner, with no buttons and no clicks.
    Plain,
    /// Notifications are off for Humla.
    Drop,
}

fn route(bundled: bool, authorization: Authorization, asking: Asking) -> Route {
    if !bundled {
        return Route::Plain;
    }
    match authorization {
        Authorization::Granted | Authorization::Unknown => Route::Post,
        Authorization::NotDetermined if asking == Asking::Allowed => Route::AskFirst,
        Authorization::NotDetermined => Route::Unasked,
        Authorization::Denied => Route::Drop,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_notification_never_carries_the_settings_mark() {
        let marked = crate::interface_language::errors::ErrorText::MicPermissionRequired
            .for_command(crate::interface_language::Locale::En);
        assert!(marked.contains('\u{1f}'));
        let n = Notification::new("id", &marked, &marked, &[], Asking::Allowed);
        assert!(!n.body.contains('\u{1f}'), "{:?}", n.body);
        assert!(!n.title.contains('\u{1f}'));
        assert_eq!(n.body, crate::interface_language::errors::ErrorText::MicPermissionRequired.get(crate::interface_language::Locale::En));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_click_on_the_notification_itself_carries_no_action() {
        // SAFETY: a constant string UserNotifications exports.
        let body = unsafe { UNNotificationDefaultActionIdentifier }.to_string();
        assert_eq!(Response::from_click("n-1", &body), Response { id: "n-1".into(), action: None });
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_button_click_carries_the_buttons_id() {
        assert_eq!(
            Response::from_click("n-1", "open"),
            Response { id: "n-1".into(), action: Some("open".into()) }
        );
    }

    fn button(id: &str, title: &str) -> Action {
        Action { id: id.into(), title: title.into() }
    }

    #[test]
    fn a_notification_without_buttons_has_no_category() {
        assert_eq!(category(&[]), None);
    }

    #[test]
    fn the_same_buttons_post_under_one_category() {
        let first = category(&[button("open", "Open")]).expect("buttons need a category");
        let again = category(&[button("open", "Open")]).expect("buttons need a category");
        assert_eq!(first.id, again.id);
    }

    #[test]
    fn renaming_a_button_makes_another_category() {
        let open = category(&[button("open", "Open")]).expect("buttons need a category");
        let renamed = category(&[button("open", "Open note")]).expect("buttons need a category");
        assert_ne!(open.id, renamed.id);
    }

    #[test]
    fn a_category_is_handed_to_macos_once() {
        let open = category(&[button("open", "Open")]).expect("buttons need a category");
        let mut known = Categories::default();
        assert_eq!(known.add(open.clone()), Some(vec![open.clone()]));
        assert_eq!(known.add(open), None);
    }

    #[test]
    fn a_new_category_is_handed_over_with_every_earlier_one() {
        let open = category(&[button("open", "Open")]).expect("buttons need a category");
        let later = category(&[button("later", "Later")]).expect("buttons need a category");
        let mut known = Categories::default();
        known.add(open.clone());
        assert_eq!(known.add(later.clone()), Some(vec![open, later]));
    }

    #[test]
    fn outside_an_app_bundle_only_the_plain_banner_is_posted() {
        use Authorization::*;
        for answer in [Granted, Denied, NotDetermined, Unknown] {
            assert_eq!(route(false, answer, Asking::Allowed), Route::Plain, "{answer:?}");
        }
    }

    #[test]
    fn an_app_allowed_to_notify_posts() {
        assert_eq!(route(true, Authorization::Granted, Asking::Allowed), Route::Post);
    }

    #[test]
    fn an_app_macos_never_asked_asks_before_it_posts() {
        assert_eq!(route(true, Authorization::NotDetermined, Asking::Allowed), Route::AskFirst);
    }

    #[test]
    fn one_that_may_not_ask_is_left_out_until_macos_has_an_answer() {
        assert_eq!(route(true, Authorization::NotDetermined, Asking::Never), Route::Unasked);
        assert_eq!(route(true, Authorization::Granted, Asking::Never), Route::Post);
        assert_eq!(route(true, Authorization::Denied, Asking::Never), Route::Drop);
        assert_eq!(route(false, Authorization::NotDetermined, Asking::Never), Route::Plain);
    }

    #[test]
    fn notifications_turned_off_are_dropped() {
        assert_eq!(route(true, Authorization::Denied, Asking::Allowed), Route::Drop);
    }

    #[test]
    fn an_answer_macos_didnt_give_in_time_still_posts() {
        assert_eq!(route(true, Authorization::Unknown, Asking::Allowed), Route::Post);
    }

    #[test]
    fn a_notification_dismissed_before_it_goes_out_never_does() {
        let mut wanted = Wanted::default();
        wanted.ask("n-1");
        wanted.take_back("n-1");
        assert!(!wanted.has("n-1"));
    }

    #[test]
    fn a_notification_asked_for_again_after_it_was_dismissed_goes_out() {
        let mut wanted = Wanted::default();
        wanted.ask("n-1");
        wanted.take_back("n-1");
        wanted.ask("n-1");
        assert!(wanted.has("n-1") && !wanted.has("n-2"));
    }

    #[test]
    fn in_front_a_notification_goes_to_the_window_if_that_can_be_seen() {
        assert_eq!(in_front(true, true), InFront::Window);
        assert_eq!(in_front(true, false), InFront::Banner);
    }

    #[test]
    fn one_dismissed_on_its_way_to_the_screen_never_gets_there() {
        assert_eq!(in_front(false, true), InFront::Nowhere);
        assert_eq!(in_front(false, false), InFront::Nowhere);
    }
}
