//! Whether the user is at the Mac, and when they come back to it.

use std::ffi::c_void;
use std::ptr::{self, NonNull};

use block2::RcBlock;
use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::CFDictionary;
use core_foundation::number::CFNumber;
use core_foundation::string::CFString;
use core_foundation_sys::dictionary::CFDictionaryRef;
use core_foundation_sys::notification_center::{
    CFNotificationCenterAddObserver, CFNotificationCenterGetDistributedCenter,
    CFNotificationCenterRef, CFNotificationName, CFNotificationSuspensionBehaviorDeliverImmediately,
};
use objc2_app_kit::{
    NSWorkspace, NSWorkspaceDidWakeNotification, NSWorkspaceScreensDidWakeNotification,
    NSWorkspaceSessionDidBecomeActiveNotification,
};
use objc2_core_graphics::{CGDisplayIsAsleep, CGMainDisplayID, CGSessionCopyCurrentDictionary};
use objc2_foundation::NSNotification;

/// Whether this user's desktop is on screen: unlocked, and on a screen that is
/// awake.
pub(super) fn is_here() -> bool {
    let Some(session) = CGSessionCopyCurrentDictionary() else { return false };
    // SAFETY: the session outlives this use of it, and its keys are strings.
    let session: CFDictionary<CFString, CFType> = unsafe {
        CFDictionary::wrap_under_get_rule((&raw const *session).cast::<c_void>() as CFDictionaryRef)
    };
    let says = |key| session.find(CFString::from_static_string(key)).is_some_and(|value| is_true(&value));
    says("kCGSSessionOnConsoleKey")
        && !says("CGSSessionScreenIsLocked")
        && !CGDisplayIsAsleep(CGMainDisplayID())
}

fn is_true(value: &CFType) -> bool {
    let number = || value.downcast::<CFNumber>().and_then(|n| n.to_i64()).is_some_and(|n| n != 0);
    value.downcast::<CFBoolean>().map_or_else(number, bool::from)
}

/// Calls `back` when the Mac or its screens wake, when this user's session
/// comes to the front, and when the screen is unlocked. Runs in `setup`, whose
/// thread the calls come on.
pub(super) fn observe(back: impl Fn() + Clone + Send + Sync + 'static) {
    let woke = back.clone();
    let handler = RcBlock::new(move |_: NonNull<NSNotification>| woke());
    let center = NSWorkspace::sharedWorkspace().notificationCenter();
    // SAFETY: the names are AppKit's own, and the block can run on any thread.
    unsafe {
        for name in [
            NSWorkspaceDidWakeNotification,
            NSWorkspaceScreensDidWakeNotification,
            NSWorkspaceSessionDidBecomeActiveNotification,
        ] {
            let observer =
                center.addObserverForName_object_queue_usingBlock(Some(name), None, None, &handler);
            std::mem::forget(observer);
        }
    }

    // macOS announces an unlock only here, and holds it back from an app that
    // isn't active unless asked not to.
    let back: Back = Box::new(back);
    let name = CFString::from_static_string("com.apple.screenIsUnlocked");
    // SAFETY: `back` is never freed, and `unlocked` reads it as what it is.
    unsafe {
        CFNotificationCenterAddObserver(
            CFNotificationCenterGetDistributedCenter(),
            Box::into_raw(Box::new(back)).cast(),
            unlocked,
            name.as_concrete_TypeRef(),
            ptr::null(),
            CFNotificationSuspensionBehaviorDeliverImmediately,
        );
    }
}

type Back = Box<dyn Fn() + Send + Sync>;

extern "C" fn unlocked(
    _center: CFNotificationCenterRef,
    observer: *mut c_void,
    _name: CFNotificationName,
    _object: *const c_void,
    _info: CFDictionaryRef,
) {
    // SAFETY: the pointer `observe` registered.
    let back = unsafe { &*observer.cast::<Back>() };
    back();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_session_says_yes_as_a_boolean_or_a_number() {
        assert!(is_true(&CFBoolean::true_value().as_CFType()));
        assert!(!is_true(&CFBoolean::false_value().as_CFType()));
        assert!(is_true(&CFNumber::from(1).as_CFType()));
        assert!(!is_true(&CFNumber::from(0).as_CFType()));
        assert!(!is_true(&CFString::from_static_string("1").as_CFType()));
    }
}
