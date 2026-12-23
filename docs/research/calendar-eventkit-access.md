# Calendar access through EventKit on macOS 14+ (#286)

Research for the calendar map, #89. Written 2026-12-21 in a Linux cloud session, so nothing here was run on a Mac. Each claim is tagged: **[Apple]** for Apple's own documentation, **[vendor]** for another vendor's documentation, **[secondary]** for third-party write-ups and forums, **[Mac]** for something only the signed-build prototype (#289) can confirm.

## Summary

- **Humla has to ask for full access.** macOS has no read-only calendar level. Write-only access sees one empty virtual calendar. So the system prompt asks for more than Humla will use, and the usage string has to say that Humla only reads. [Apple]
- **Three things ship together:** `NSCalendarsFullAccessUsageDescription` in `src-tauri/Info.plist` and in the three `src-tauri/infoplist/*.lproj/InfoPlist.strings`, the hardened-runtime entitlement `com.apple.security.personal-information.calendars` in `src-tauri/entitlements.plist`, and a call to `requestFullAccessToEvents`. The old `requestAccess(to:)`, linked against the macOS 14 SDK, shows no prompt and fails. [Apple]
- **macOS asks once.** After a denial the only way back is System Settings → Privacy & Security → Calendars. An MDM profile can decide for the user. [Apple, secondary]
- **Keep one `EKEventStore` for the life of the process.** Apple warns that releasing the store before the objects fetched from it can cause errors. The prototype in #89's first comment found short-lived stores flaky. [Apple, secondary]
- **Recommendation: call EventKit in the app's own process through `objc2-event-kit`, not from a new `audio-capture` subcommand.** Neither of #83's reasons for keeping Core Audio in Swift applies to EventKit. Humla already runs UserNotifications in-process on the same `objc2` crates. And a long-lived store wants a long-lived process, which the sidecar's one-shot subcommands are not. Details below.

## 1. Access levels and the request API

- Since macOS 14, EventKit has three levels for events: none, **write-only** and **full access**. "Your app can't request read-only access to either events or reminders. To read events or reminders from the event store, your app needs full access." [Apple, *Accessing the event store*]
- With write-only access, "a request for a list of calendars returns a single virtual calendar, that doesn't represent any real calendar in the event store. Requests for events on the virtual calendar return no results." Useless to Humla. [Apple, same page]
- The request is `requestFullAccessToEvents(completion:)` (also `async`), macOS 14+. If the app links the macOS 14 SDK, "calling these deprecated request methods [`requestAccess(to:)`] doesn't prompt the user for access and throws an error message." [Apple, TN3152]
- `EKEventStore.authorizationStatus(for: .event)` returns `notDetermined`, `restricted`, `denied`, `fullAccess` or `writeOnly`. The old `authorized` case is deprecated and should be removed. Humla's `PermissionStatus` union (`src/lib/ipc.ts`) already has `granted` / `denied` / `restricted` / `not_determined`. `writeOnly` would read as "not enough" and send the user to System Settings. [Apple, TN3152]
- The failure mode to recognise: on iOS 17, a request from an app missing the new usage key returned `(false, nil)` with no dialog, which looks exactly like a denial. The fix reported in the thread was the missing `NSCalendars…UsageDescription` key. [secondary, Apple Developer Forums thread 738398, 2023] Expect the same shape on macOS, and possibly for a missing entitlement too. [Mac] So read the status first, request only from `notDetermined`, and in development treat a `false` that came with no prompt as a configuration fault, not an answer.

## 2. What ships in the bundle

- **Usage string.** For an app that requires macOS 14+, TN3152 says to drop `NSCalendarsUsageDescription` and add `NSCalendarsFullAccessUsageDescription`. On iOS 17+ a missing key means "iOS automatically denies any access request". The macOS behaviour isn't spelled out the same way. Assume the same and confirm it. [Apple] [Mac]
  - Humla localises its three existing usage strings in `src-tauri/infoplist/{en,nb,zh-Hans}.lproj/InfoPlist.strings`, so the new key needs all three.
  - Because the level is "full access", the system prompt reads as if Humla could change the calendar. The string should say what Humla does: it reads events to offer notes for meetings, and never changes the calendar.
- **Entitlement.** `com.apple.security.personal-information.calendars`: "To add this entitlement to your app, first enable the App Sandbox or Hardened Runtime capability". It is one of the hardened runtime's resource-access entitlements, beside `device.audio-input`, which Humla already carries. Humla is hardened-runtime and not sandboxed, so the entitlement belongs in `src-tauri/entitlements.plist`. Without it, a hardened-runtime app gets no prompt, its status stays `notDetermined`, and it never appears in Privacy settings; TCC's log names the missing entitlement. [Apple; secondary, reported on macOS 26.6 and 27.2] [Mac]
- **macOS 13.** Humla's `minimumSystemVersion` is 13.0, and `requestFullAccessToEvents` is 14 and later. Calendar code needs the same gate as meeting detection (`mic_monitor::supported`).

## 3. Whose name the prompt is in

- TCC asks for, and stores, the permission of the **responsible process**. A helper launched by the app is attributed to the app, and "the only way to make the application work was to add the description to the responsible process", i.e. Humla's `Info.plist`. [secondary, Qt blog, 2022, updated 2024; Apple Developer Forums on "responsible code"]
- The same post notes that hardened-runtime entitlements follow responsibility too: a child that disclaims responsibility "will no longer inherit hardened runtime entitlements" from its parent. Whether a non-disclaimed sidecar needs its own copy of the calendars entitlement is not documented. `audio-capture` carries `device.audio-input` in `sidecar.entitlements` *and* the app carries it, which is the belt-and-braces precedent. [secondary] [Mac]
- **`pnpm tauri dev` runs a bare binary from a terminal, so TCC makes the terminal responsible.** The prompt would be Terminal's (or iTerm's), and the grant lands on it. Like notifications (`notifications/center.rs`, which refuses to run outside a bundle), calendar access can only be checked in a built `.app`. [secondary]

## 4. Asking twice, and who else can answer

- macOS remembers the first answer: "After the person grants or denies your app's request for access, the system remembers their choice." [Apple, *Resetting access to protected resources in macOS*] After a denial the request returns without UI, and the user has to change it in System Settings. The deep link would follow the pattern `commands/permissions.rs` already uses for the other kinds, `x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars` (a widely used anchor, not one Apple documents). [Mac]
- For testing, `tccutil reset Calendar no.humla.app` makes macOS ask again; `Calendar` is the service for both calendar usage keys. [Apple, same page]
- An MDM **Privacy Preferences Policy Control** profile (`com.apple.TCC.configuration-profile-policy`) has a Calendar service ("Allows specified apps access to event information managed by Calendar"), so an organisation can decide for its Macs. Humla would then see `restricted` or a grant it never asked for. [Apple deployment guide, secondary]

## 5. One store, kept

- "Releasing an event store instance before other EventKit objects may result in an error." [Apple, *Accessing the event store*] And: "After receiving an object from an event store, don't use that object with a different event store." [Apple, *EKEventStore*] Objects are tied to the store that fetched them, so the store has to outlive them.
- #89's first comment, from a prototype: "We encountered intermittent reads while creating short-lived EventKit stores and changed the bridge to retain one store, with a bounded permission-request wait." [secondary, one prototype]
- `EKEventStore.EventStoreChanged` (`EKEventStoreChangedNotification`) is "posted when changes are made to the Calendar or Reminders database": a sync or an edit in Calendar.app. "The system posts this notification on the main actor", so a store on its own thread has to observe it on main. That is how a prompt planned for 14:00 learns the meeting moved. `refreshSourcesIfNecessary()` "pulls new data from remote sources, if necessary". [Apple, *EKEventStore*]
- A store used before access is granted needs `reset()` afterwards "to receive data after they grant access". [Apple, *requestFullAccessToEvents*]
- `EKCalendar.calendarIdentifier` isn't permanent: "A full sync with the calendar will lose this identifier. You should have a plan for dealing with a calendar whose identifier is no longer fetch-able by caching its other properties." [Apple, *calendarIdentifier*]
- EventKit has no documented way to fetch one occurrence of a recurring event. The documented route is a date range and a filter of your own. [Apple, *TN3130*]
- Apple's own one-line summary of the request makes the overreach explicit: `requestFullAccessToEvents` "prompts people to grant or deny read and write access to event data". [Apple, *EKEventStore*]

## 6. Where the calls should live

| | In-process (`objc2-event-kit`) | `audio-capture` subcommand (Swift) |
|---|---|---|
| Binding | `objc2-event-kit` 0.3.2 (2025-10-04): `requestFullAccessToEventsWithCompletion` (feature `block2`), `authorizationStatusForEntityType`, `calendarsForEntityType`, `predicateForEventsWithStartDate_endDate_calendars`, `eventsMatchingPredicate`, `refreshSourcesIfNecessary`. Same `objc2` 0.6 / `objc2-foundation` 0.3 family as `objc2-user-notifications` in `src-tauri/Cargo.toml`. [docs.rs] | Native Swift, the language EventKit's examples are in. |
| Store lifetime | One store for the life of the app (menu-bar mode keeps the app alive) | Subcommands are one-shot (`status`, `request-*`), so each query gets a new store, which is the flaky shape. The long-lived process is `monitor`, which runs only while `auto_detect_meetings` is on and exists for microphone use. |
| Permission | Humla's own `Info.plist` and `entitlements.plist` | Attributed to Humla as responsible process. Whether `sidecar.entitlements` also needs the entitlement is unknown. [Mac] |
| What crosses a process boundary | Nothing | Every event Humla looks at (titles, invitees) goes over stdout as JSON, and needs the care `redact_sidecar_line` takes with device names |
| Precedent in Humla | `notifications/center.rs`: `RcBlock` callbacks into `oneshot` channels with timeouts (`REPLY_WAIT`, `ANSWER_WAIT`), scoped so nothing that isn't `Send` is held across an `.await` | #83's monitor |

#83 put the microphone monitor in Swift because `objc2-core-audio`'s coverage of the 14+ process-object API was unverified, and because there was no reference implementation to work from. For EventKit, the binding's coverage is listed on docs.rs, and the in-house reference is `notifications/center.rs`, which already does the same thing for UserNotifications: request with a completion block, wait with a timeout, report a status. Neither reason carries over.

**Recommendation: in-process.** Retained objc2 objects aren't `Send`, so the store would live on one thread, the way `center()` is used today, and be reached by message. Settle that in the PRD, not here.

## 7. What only a Mac can settle (#289)

- The prompt's wording in English, Norwegian and Chinese, and that it names Humla.
- What a hardened-runtime build without the entitlement does, and what a missing usage key does on macOS.
- Whether `requestFullAccessToEvents` from the app process works first time from a signed `.app`, and what `tauri dev` does.
- The cost of a day's query, and that `EKEventStoreChangedNotification` arrives.
- Only if in-process hits a wall: the sidecar route and its entitlements.

## Sources

- Apple, *Accessing the event store* — https://developer.apple.com/documentation/eventkit/accessing-the-event-store
- Apple, *EKEventStore* — https://developer.apple.com/documentation/eventkit/ekeventstore
- Apple, *Resetting access to protected resources in macOS* — https://developer.apple.com/documentation/xcode/resetting-access-to-protected-resources-in-macos
- Apple, *TN3152: Migrating to the latest Calendar access levels* (2023-06-06) — https://developer.apple.com/documentation/technotes/tn3152-migrating-to-the-latest-calendar-access-levels
- Apple, *Calendars entitlement* — https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.personal-information.calendars
- Apple, *Hardened Runtime* (resource-access entitlements) — https://developer.apple.com/documentation/security/hardened-runtime
- Apple, *EKParticipant*, *EKEvent*, *EKCalendarItem* — https://developer.apple.com/documentation/eventkit
- Apple Developer Forums, `requestFullAccessToEvents(completion:)` does not work (thread 738398, 2023) — https://developer.apple.com/forums/thread/738398
- Qt blog, *The curious case of the responsible process* (2022, updated 2024) — https://www.qt.io/blog/the-curious-case-of-the-responsible-process
- Apple Platform Deployment, *Privacy Preferences Policy Control payload* — https://support.apple.com/guide/deployment/dep38df53c2a
- docs.rs, `objc2-event-kit` 0.3.2 — https://docs.rs/objc2-event-kit/latest/objc2_event_kit/struct.EKEventStore.html
- #89, first comment (prototype on Humla 0.62.0, 2026-09-21)
