# How calendar-driven prompts work elsewhere (#288)

Research for the calendar map, #89. Written 2026-12-21 from vendor documentation and third-party write-ups. Nothing was installed or run. Tags: **[vendor]** the product's own docs, **[secondary]** third-party, **[internal]** Humla's own notes.

## Summary

- **Granola prompts from the calendar on any event with two or more attendees, call or no call,** a minute before the start, and one click opens the note and starts transcribing. Its prompts for scheduled meetings and for detected calls are separate switches. Granola's answer to #89's destination question is "yes": an event with other people in it earns a prompt, and in person isn't a special case. [vendor]
- **Notion does the opposite on the desktop:** its prompt comes from microphone use (joining a call), like #83. The calendar is a place to pull from: Notion Calendar offers "Join and transcribe" and "Open meeting note" on the event itself. For in-person meetings Notion points people at its mobile and browser apps. [vendor]
- **Steno's calendar (Google and Microsoft Graph over OAuth) only names things:** it supplies the notification's body and the note's title, and its detection works without it. [internal: `docs/competitor-steno-teardown.md`, #83]
- **Nobody documents a rule just for in-person meetings.** Where the calendar prompts at all, an in-person meeting is simply "a calendar meeting with other people". The cost controls that exist are an attendee threshold, hiding declined events and non-meeting blocks, separate on/off switches, muting apps, and choosing calendars. None documents "not for this series".
- **Granola reads no Apple Calendar.** "Granola currently supports Google Calendar and Microsoft/Outlook only; Apple Calendar isn't supported." A local EventKit reader would be a difference, not a copy.

## Granola

From Granola's help centre (undated pages, read 2026-12-21):

- **Timing and filter:** "Granola sends a notification one minute before a scheduled meeting in your calendar." "Calendar notifications only appear for events with 2 or more attendees." Third-party guides disagree on the timing (one reports five minutes and again one minute before); the vendor's page says one minute. [vendor, secondary]
- **The click:** it opens "the video call URL from the calendar event" and "your Granola note for that meeting and start[s] transcribing". A December 2026 guide: "one click starts transcription". The press is the consent, as in #83. [vendor, secondary]
- **Detected calls:** "When Granola detects that your microphone is in use, it prompts you to take notes." "If you start a call within 15 minutes after a scheduled meeting on your calendar, Granola assumes it's related to that calendar event." So one meeting gets one note even when both signals fire. [vendor]
- **Switches:** in Settings → Notifications you can "turn off Scheduled meetings notifications, turn off Auto-detected meetings notifications, or mute specific apps". [vendor]
- **Which events:** declined events and non-meeting blocks (Out of Office, Focus Time) are hidden. The primary calendar syncs by default; others are toggled on in Settings → Calendar. Free/busy-only shared calendars can't be read. [vendor]
- **Event data:** Granola can "pull event details and attendees into your AI-enhanced notes". Notes in a recurring series are linked when they share "the same calendar recurring event ID" or the exact same title. [vendor]
- **In person:** the desktop app records the room through the computer's microphone, and the phone apps "handle in-person meetings and outbound phone calls only". In-person meetings get no automated consent notice. Granola's chat message and video watermark work only in video apps, so disclosure is verbal. [secondary, Dec 2026]
- **Providers:** Google and Microsoft over OAuth; Apple Calendar is not supported. [vendor]

## Notion (AI Meeting Notes)

- The desktop app "sends you a notification to start Notion Notetaker when you join a video call", and observes "if a user has a process running on their computer that is actively using their microphone". That is microphone detection, not calendar time. [vendor]
- Notion Calendar shows "Join and transcribe", "Add meeting note" and "Open meeting note" on events, from 15 minutes before. It is a pull surface: one click from the event, nothing posted. [vendor]
- In person: "The browser is best suited for in-person conversations since it can only pick up audio from your microphone"; the mobile app works best for in-person meetings. [vendor]
- "By [selecting Start transcribing], you're confirming that everyone in the meeting has given their consent." [vendor]

## Steno

- Calendar over Google and Microsoft Graph OAuth. `getCalendarEventForNow` refreshes a token and calls the cloud API with a 1.5 s timeout. The event supplies the notification body and the note title, and auto-detect is fully functional without it. #83 ruled the OAuth shape out for Humla. [internal: #83, #89, `docs/competitor-steno-teardown.md`]
- The pre-meeting heads-up fires about two minutes ahead and only brings the app forward, never records. [internal: #89]

## Others, briefly

- **MeetingBar** reads Apple Calendar through EventKit (or Google over OAuth) and finds meeting links in events. It is a launcher, not a recorder: the useful precedent is its link detection and event filters, not a prompt. [secondary]
- **anarlog** (Fastrepl's local-first notetaker, formerly Hyprnote, then Char) is a Tauri app whose listings name an Apple Calendar integration on macOS that surfaces upcoming meetings. Its implementation wasn't read for this note: it would be the closest precedent for EventKit inside a Tauri app, worth a look when #289 starts. [secondary]

## What macOS does with a prompt

Added after the PRD's review (#298).

- **A banner is brief.** Banner-style notifications leave the screen after a few seconds (one report says about five) and stay in Notification Center. [secondary]
- **Anything capturing the screen hides it, by default.** "Allow notifications when mirroring or sharing the display" is off unless the user turns it on, and developers report that any ScreenCaptureKit stream counts as sharing, as do DisplayLink docks. Humla's own ScreenCaptureKit fallback for system audio is such a stream, so a banner posted while it records is hidden too. [secondary; `audio-capture/Sources/audio-capture/main.swift`]
- **Waking isn't unlocking.** `NSWorkspace.didWakeNotification` can fire while the Mac is still on the lock screen. macOS documents no unlock notification; `com.apple.screenIsUnlocked` is widely used. [secondary]

## What this means for #290

1. **The market leader prompts on scheduled meetings with people in them, in person or not, and records on the click.** That is the strongest available evidence that a calendar prompt is acceptable to users at scale. Granola has the prompt on by default, keeps it on a switch separate from detected calls, and its only documented precision control is "two or more attendees".
2. **Granola and Humla start from opposite ends.** Granola's calendar prompt is its main path and microphone detection covers ad-hoc calls. Humla shipped detection first (#83), which already covers every remote call with high precision. The calendar's *marginal* job in Humla is the meetings detection can't see: in person, and hybrid where the user never joins the call. That argues for a narrower rule than Granola's, e.g. "only when #83 stays silent" (`docs/research/calendar-event-signals.md` §3).
3. **One meeting, one note** has a precedent: Granola's 15-minute association between a scheduled meeting and a detected call (#290).
4. **The pull alternative is real.** Notion puts the calendar's offer on the event rather than on the screen. If #290 decides a push prompt costs too much, an "Up next" row with one click is the shape with a precedent.
5. **None of the three stores attendees as people.** Granola pulls them into the enhanced note's text; nobody documents speaker suggestions from invitees. #290 decides this against ADR-0002, without a template to copy.

## Sources

- Der Flounder, *Allowing Notification Center notifications to appear during screen recordings* (2025-02-24) — https://derflounder.wordpress.com/2025/02/24/allowing-notification-center-notifications-to-appear-during-screen-recordings-on-macos-sequoia/
- iMore, on the setting being off by default (2024-06) — https://www.imore.com/apps/mac-apps/i-didnt-get-slack-notifications-on-my-mac-for-over-a-year-because-of-one-hidden-setting
- Apple Support, *Notifications settings on Mac* — https://support.apple.com/guide/mac-help/notifications-settings-mh40583/27/mac/27
- Granola, *Notifications* — https://docs.granola.ai/help-center/taking-notes/notifications
- Granola, *Syncing your calendars* — https://docs.granola.ai/help-center/getting-started/syncing-your-calendars
- Professional's Toolkit, *How to Use Granola: Zoom, Teams, Meet, In-Person and Headphones* (up to date as of Dec 2026) — https://professionalstoolkit.com/articles/how-to-use-granola
- Notion, *AI Meeting Notes* — https://www.notion.com/help/ai-meeting-notes
- Humla, `docs/competitor-steno-teardown.md` (2026-07-25); #83; #89
- anarlog — https://anarlog.so/about/ ; listings at https://openapps.pro/apps/anarlog
