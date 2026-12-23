//! The way back from a macOS completion handler to the task waiting on it.

use std::time::Duration;

use parking_lot::Mutex;
use tokio::sync::oneshot;

/// Handlers are `Fn` blocks, so the sender is taken out on the first call.
pub(crate) struct Reply<T>(Mutex<Option<oneshot::Sender<T>>>);

impl<T> Reply<T> {
    pub(crate) fn send(&self, value: T) {
        if let Some(tx) = self.0.lock().take() {
            let _ = tx.send(value);
        }
    }
}

pub(crate) fn reply<T>() -> (Reply<T>, oneshot::Receiver<T>) {
    let (tx, rx) = oneshot::channel();
    (Reply(Mutex::new(Some(tx))), rx)
}

pub(crate) async fn within<T>(wait: Duration, answer: oneshot::Receiver<T>) -> Option<T> {
    tokio::time::timeout(wait, answer).await.ok().and_then(Result::ok)
}
