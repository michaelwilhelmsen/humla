# The calendar (#298)

Humla reads the calendars in macOS's Calendar app through EventKit and never changes them. Home's **Up next** lists the coming meetings and opens a note for each. A banner offers to take notes as a meeting starts, and one more offers to stop the recording when a meeting without a call was due to end. A meeting's note shows what the calendar has on it, and its speaker picker offers the people invited. Settings → Calendar connects the calendar, and has a switch per calendar and per account and one for the banner. It needs macOS 14, where full access, the only level that can read, was introduced. Humla still runs on macOS 13, where no EventKit call is made (`calendar::supported`).

`src-tauri/src/calendar/` holds the rules, which are pure and tested on any platform, `store.rs`, which makes every EventKit call, and `banner.rs`, the task behind the banner. What a recording does when its meeting ends is in `auto_detect.rs`, with meeting detection.

## What counts as a meeting

`Event::is_meeting` (`event.rs`) decides, for one occurrence of an event:

- Someone else is on it, or it links to a call. Someone else is a guest who isn't the user, a room or a resource, or an organizer who isn't the user: some accounts leave the organizer out of the guests.
- It isn't all-day.
- On a calendar the user can't edit it also has to name them. Their own calendars don't, because macOS can't always tell which guest they are. On one they manage for someone else nothing counts: macOS calls that person "me" there.

A meeting that is cancelled, or that the user has declined, is off (`Event::is_off`) and isn't listed.

`links::call` looks for the call in the event's URL, location and notes, in that order, by the patterns in `MARKS`. Only the first link counts, since an invitation goes on to link to apps and phone numbers. A text without one is read again percent-decoded, because mail filters such as Outlook's Safe Links wrap the link in one of their own.

## One meeting, listed once

- `occurrence_key` names an occurrence. A one-off event's external identifier is enough, and survives the event being moved. A recurring one adds `/RID=` and the occurrence's original slot, which is how macOS writes an edited occurrence itself.
- Events with the same key, or with the same start and the same call, are one meeting (`up_next::meetings`), and so are two that share nothing but a third copy. It carries all their keys. The fullest event is the one shown: one with other people on it, then on the user's own calendar, then one that isn't off, then one that names the user.
- That event also says when the meeting is. One with its key and another start is out of date and is skipped, or a new meeting on the same call at the old time would be taken for this one.
- And it says whether the meeting is off. A declined invitation takes its bare copy in another calendar with it, and an invitation accepted at one address stays when the same one is declined at another.

A one-off event that is later made recurring gets a new key, and with it a new note.

## Up next

`calendar_up_next` answers one of three:

| Answer | When | Home shows |
|---|---|---|
| `off` | Humla was never let in, or every calendar is switched off | nothing |
| `blocked` | It has read the calendar before (`calendar_connected`) and can't now | a card with Connect calendar while macOS will still ask (`access` is `not_determined`), else Open System Settings, and Hide, which lasts until access is back |
| `meetings` | Otherwise | the meetings on now until they end, then the next three within seven days |

The meetings are grouped by day (`byDay`), and one that is on is under today even if it started yesterday. A whole row opens the note. Only the meeting that is on, or the first when none is, shows the **Open note** button, so the next thing to do stands out.

`useCalendar` reads again on `calendar_changed` and when the window comes back, and `UpNext` every minute while it lists meetings. While the window can't be seen (`document.hidden`) neither does, and it reads once when it can be again. It runs one read at a time with a pause between, because an account that syncs reports a change per event, and the pause doubles from half a second to four while the changes keep coming. A read that fails keeps the last answer, less what has ended since. A read that overlaps a switch being saved is dropped, or the switch would jump back. A switch shows its new position at once (`change`), and goes back if saving fails, whether or not the calendar can be read then.

## The banner

"Take notes for Weekly sync?" comes a minute before a meeting starts. `banner.rs` runs one task for the life of the app: it reads the day ahead, posts and takes back the banners `Planner` asks for, and waits for the next time that matters or for `look_again`. Every time is wall-clock, since a timer stands still while the Mac sleeps.

- A meeting is offered once for each time it has, so one that moves is offered again. Its id is made from its key, and is the same after a restart.
- The banner goes when the meeting ends, moves, is called off or declined, when its series is silenced, when its calendar or the banner (`calendar_prompts`) is switched off, and when any recording starts. Those an earlier run left in Notification Center go at launch (`take_back_earlier`), and a meeting that is still on is offered again.
- One that a recording took back before anyone answered it comes again when that stops, and so does the meeting whose prompt from meeting detection it took back (`Planner::withdraw_all`). It doesn't if the recording was of a call or of another meeting, which the user chose over this one (`chosen`), or counts as this one's ([below](#around-a-recording)). Closing the banner in Humla's window is an answer too (`closed`); macOS doesn't report it when one of its own is closed.
- A meeting whose note has a recording from 10 minutes before the start or later isn't offered (`has_recording`). An older one, made while preparing, doesn't count.
- It is posted only where it would be seen (`would_be_seen`): this user's desktop is on an awake, unlocked screen and notifications are on. A meeting that waits for that is offered once the user is back (`presence.rs`), if it is still on.
- It comes with Humla's own quiet sound (`chime_unasked`), once however many come together. There is none while anything is being recorded, since it would end up in the audio.
- With Humla in front, its own window shows it: see [notifications](../architecture/audio-capture-and-notifications.md#notifications-notifications-85-91).
- The calendar is read again before a banner goes out, unless that was done within 20 seconds, so a meeting that was just called off isn't offered.
- The banner and **Take notes** record into the meeting's note. **Not for this series**, on a recurring event only, stores the series and its title in `calendar_silenced`, and Settings → Calendar turns it on again. Meeting detection still prompts for its calls.
- A press can launch Humla. It is held until the window listens (`deep_link::once_listening`), no meeting is offered meanwhile (`Planner::press`), since it may start a recording, and it is looked up by the banner's id.

### Around a recording

`Slot` is what the live recording leaves room for:

| Slot | The recording | The next meeting is offered |
|---|---|---|
| `Free` | none | a minute before its start |
| `Paused` | Humla paused it: its call ended, or the Mac slept | a minute before its start |
| `InPerson` | follows no call, or the user went on with it after its call | at its start |
| `ByHand` | was started by hand, in a note of no meeting that is on | at its start, unless the recording is taken for it |
| `Taken` | follows a call, or something is starting, being saved or being imported | when that is over |

A banner during a recording says which note is saved first. Pressing it stops the recording, and the next one starts when it is saved, unless its meeting is over by then (`auto_detect::take_notes_for`, `carry_on`). An import is never stopped: the recording waits for it.

Two recordings count as a meeting's without a press on its prompt (`Around::recorded_from`):

- One in the meeting's own note, however early it began, from 10 minutes before the start. Every turn looks for it (`auto_detect::follow_meeting_of_note`). A meeting that moves while it is recorded is offered again only if the recording has stopped by 10 minutes before its new start.
- One started by hand in an ordinary note, at most 10 minutes before the start or during the meeting. It holds the banner back, and the meeting is offered if it stops after less than 5 minutes of the meeting (`BY_HAND`), since it was a test or a memo then.

### One meeting, one prompt, one note

A call belongs to a meeting when its app takes the microphone between 10 minutes before the start and 15 minutes after it (`Planner::meeting_of_call`). Of several, one the user called or has accepted comes first, then the one whose start is nearest. The one being recorded keeps a call it fits, unless another starts nearer (`Followed::is_call`). A call that was going on when Humla was opened (`Call::is_older`) can belong to a meeting until that ends, since nobody knows when it began, and sooner to one that is on than to the next. While meeting detection has a prompt up for that call, the calendar has none, and a banner that was up makes way. If the app has let go by the start, it was testing the microphone, and the meeting is offered once that prompt is gone, unless the user has recorded another call or meeting meanwhile. Whichever prompt is pressed, the recording goes into the meeting's note. A call of no meeting never goes into one's note, not even an empty one on screen (`destination`).

An app back on the microphone is in the same call. It is in a new one, with a prompt of its own, once it has been away for 5 minutes, or for 3 seconds and is back for the next meeting (`MicHolders::took`). That is so once its own meeting is over, and while its own is on, only within 5 minutes of the next one's start (`is_next`, `NEAR_START`): someone thrown out of a long meeting joins that one again. A call of no meeting has no end to go by, so there it is so from 5 minutes before the next one's start.

### When the meeting ends

With a call, its app says when: see [when the meeting ends](../architecture/audio-capture-and-notifications.md#when-the-meeting-ends-87). Without one, or when the user goes on recording after it, the scheduled end does, as the calendar has it now; going on after that too gets no offer. The recording bar (`meeting_due_to_end` → `dueToEnd` in `store.ts`) and a banner offer **Stop recording**, once for each end (`StopOffer`). In Humla's window the banner is left out where the bar is on screen, and closing it in the bar closes it everywhere. Nothing stops without a press. When the next meeting's banner is due at the same moment it is the only one, since it asks the same question.

### When the calendar is read for it

`Reading` decides: at launch if Humla has been let in before, then every half hour, three seconds after a change, and never twice within 20 seconds, so a sync of a hundred events costs one read or two. What Home reads counts too (`read_meetings`). Without access nothing is read until something changes. A look at the plan takes no read.

## The note

`calendar_open_note` returns the note the occurrence has under any of its keys, or makes one (`note_for`). The banner and meeting detection go through it too (`note_to_record`), and they can pass on the note on screen: it becomes the meeting's if nothing is recorded into it, it isn't another occurrence's, nobody else can see it (`is_only_mine`: it is in Personal, or private and shared with no one), and the meeting has none of its own. A shared note on screen is left as it is, and the meeting gets a private one.

- Its title is the event's, on one line. That is a user-owned title, so automatic titles (#90) leave it alone. An event without one gets `meeting_note_title`, which they may replace.
- A note it has already gets the event's title too, but only over a title Humla may replace, and only while nobody else can see the note (`takes_title`).
- In a shared workspace it is private before the title is written, whatever the workspace's sticky default says, and the default stays as it was.
- `note_events` ties it to every key the occurrence goes by, with its start. The table is local, never syncs, and is emptied by `db::purge_note_rows`. A note in the Trash isn't the occurrence's note. One in another workspace is, when the active workspace has none.

## The details panel

A note in `note_events` has **Meeting details** beside its date (`MeetingDetails`), which opens a panel with the time, the call's link, the people invited and the agenda. It is read from the calendar while the panel is open and stored nowhere, and the summary doesn't read it.

| Command | Answers | Asked |
|---|---|---|
| `calendar_has_meeting` | whether the note is a meeting's, from the database alone | when the note opens, and on `notes_changed` until it is (`useHasMeeting`) |
| `calendar_note_meeting` | `found` with the details, `missing`, or `blocked` with the access | while the panel is open (`useCalendar`), and once when a speaker's name is opened |

EventKit has no documented way to fetch one occurrence. `store::invitations` searches a day to each side of the start in `note_events`, and looks each key up as an identifier, which finds a one-off event wherever it has moved. If neither turns up the note's occurrence it searches 31 days to each side, for one that was moved and isn't found by its identifier. Only calendars that are on are read.

`missing` reads "Humla can't find this meeting in Calendar", not that it was deleted: a calendar can be gone for a while and come back. Nothing about the note changes because of it.

`details::details` makes one answer of the copies found:

- The fullest copy (`Event::rank`) says when the meeting is, whether it is cancelled and who is invited. The link and the agenda come from the first copy that has one.
- The event's title is there only when the note is called something else.
- `links::link` takes the call's link out of a mail filter's. It can be copied, and Humla never opens it.
- Rooms and resources are left out. The organizer comes first, also where the account leaves them out of the guests, and those who declined come last. Someone the invitation names by their address has no `name`.
- The agenda is the event's text without what Google Meet and Teams put in it. Their text comes after a line of their own (`is_rule`), links to the call (`is_from_service`) and goes on to the next line like the first, since Teams has a shorter one in the middle. What stands before the first line is the organizer's, whatever it links to.

### The people invited, in the speaker picker

Opening a speaker's name in the transcript reads the invitation (`readInvited`) and offers the people on it, except those who declined and those with only an address. `suggestSpeakerLabels` ranks them:

- Until something is typed they come first, without those the note already names. After that they come before the other names that match as well.
- A label in use wins over the invitation's spelling, since the rename is what joins a person's notes ([ADR-0002](../adr/0002-no-person-entity-speakers-are-derived.md)). Hege Tronshaugen is offered as "Hege", with the full name beside it, when that is a label in the library or on the note and nobody else invited is called Hege. Typing on past "Hege" offers the full name.
- A name that can't be a label is left out (`canBeLabel`).

The list waits for the calendar for at most 300 ms, and a later answer is dropped, so it never moves under the pointer. Chat scopes to a speaker with the same function and passes no one invited, since an invitation isn't speech. For the same reason they aren't vocabulary for the transcription.

## Settings → Calendar

Without a list to show, the page is one message with one button: connect, open System Settings or try again. With one, it starts with the banner's switch (`calendar_prompts`), which says when notifications are off or were never asked for, and under it the series the banner is off for, each with **Turn on** (`calendar_unsilence`).

`calendar_settings` lists the calendars by account, birthdays left out, and says why nothing on one can be listed:

- `managed`: the user runs it for someone else. It has no switch and comes last in its account.
- `no_guests`: a shared calendar whose events within four weeks neither name the user nor have a guest. It keeps its switch, since the next event may have them.

`quiet` marks an Exchange account on which nothing has changed for two weeks, among the events within four weeks. Calendar may have stopped syncing it ([why](../research/calendar-event-signals.md)), or nobody has changed anything: EventKit doesn't report which, so nothing is held back because of it.

Each of these is a `Hint` beside the name, `quiet` in its `warning` tone.

An account with two or more calendars the user can switch has a switch for all of them, on while any of them is. It saves them in one call and stores nothing of its own, so a calendar that turns up later starts on in an account that is off too.

Only the calendars switched **off** are stored (`calendars_off`), so a new one starts on. One is known by its `calendarIdentifier`, and by title, kind and account once no calendar has that identifier, because a full sync can replace it. Every read stores the entries again when a calendar has a new name or identifier (`refreshed`), so one change is recorded before the next.

Two calendars can look the same, such as the default ones of two accounts with one name. A calendar takes over one entry at most, and never one when it has its own, so a look-alike that is off and away stays off. Those that are on are listed on the entry as `namesakes`, and stay on while the switched-off one is away. One that turns up only while the switched-off one is away can't be told from it, and is taken for it.

## Access

`calendar` is a kind of `permissions_request` and `permissions_open_settings`. `permissions_status` leaves it out: the access comes with `calendar_up_next` and `calendar_settings`, and pages that ask for the other permissions on every focus don't wait for the calendar. `CalendarAccessButton` asks for it: on Home, in Settings → Calendar, and in onboarding's Meetings step. Every read that has it stores `calendar_connected`, wherever the user connected. `write_only` lets Humla add events and read none, so it is told apart from a no.

The bundle needs two things, and each fails without a word:

- `com.apple.security.personal-information.calendars` in `entitlements.plist`. Without it macOS never asks and the answer stays `not_determined`.
- `NSCalendarsFullAccessUsageDescription` in `Info.plist` and in the three `infoplist/*.lproj/InfoPlist.strings`. Without it the request comes back false.

An install that was there before the calendar gets a card on Home, once (`CalendarNotice`, `calendar_notice`). It asks for one thing at a time, and only for what is missing: the calendar, notifications, and to keep running in the menu bar (`close_to_tray`), since a quit Humla offers nothing. **Not now** and a no to macOS both end it. Onboarding's Meetings step asks for the same three. Home shows one card at a time (`HomeCards`, in the order of `ORDER`).

## The store

- EventKit's objects aren't `Send`, so one thread owns the app's only `EKEventStore`. It is sent jobs, and plain values come back through `reply`. The first job starts it. A read gives up after ten seconds.
- `authorizationStatusForEntityType` answers from a connection to the calendar that is alive in the process, and that one repeats the first answer it got. macOS's calendar service does the same, and goes on serving a connection after the user has switched the access off. `reset()` makes both ask again, so `calendars()` resets the store, asks for the access and reads, in one job, and `events()` only follows it. That is the only place the access is asked for: a reset takes about 12 ms, most of it in macOS's own check, so there is one per read. The class method is never called from another thread: without the store it makes a connection of its own, which can outlive the read and answer for the store.
- A store made before access was granted stays empty until `reset()` too.
- EventKit takes an empty calendar list as every calendar, so `events` never asks with one.
- An event deleted while it is read answers nil where the headers promise a value. Those fields, and the names of calendars and accounts, are read as optional, and a job that still panics answers nothing instead of ending the thread.

## Privacy

An event's title, people, place, text and links are never logged, and neither `Event` nor what the details panel is made of has `Debug` outside tests. What is stored of one is its title, as the title of its note, and its keys and start in `note_events`; of a silenced series, its title and identifiers, until it is turned on again. All of it but the note stays on this Mac. A banner's title shows on screen, where macOS's own setting for previews applies. Chat, MCP, webhooks and export read the note and nothing else.

## Trying it

macOS gives the permission to the app responsible for the process, so `pnpm tauri dev` asks for the terminal. Use a signed `.app` started with `open`. `/usr/bin/log stream --predicate 'process == "tccd"'` says why a request was refused.

The banner needs a signed `.app` too: UserNotifications raises without one. A lock and an unlock have to be real. `com.apple.screenIsUnlocked` can be posted by hand, but every app on the Mac hears it.

The mock harness has `up-next` with `-later`, `-empty`, `-blocked` and `-reconnect`, `calendar-settings` with `-empty`, `-unasked`, `-denied`, `-write-only`, `-old-macos`, `-notifications` and `-notifications-denied`, `calendar-notice` with `-notifications`, `-notifications-denied` and `-menu-bar`, `meetings-onboarding-connected`, `window-notification` with `-note`, `-stack`, `-settings` and `-onboarding`, `note-meeting` with `-large`, `-bare`, `-missing`, `-blocked`, `-failed` and `-slow`, and `recbar-due` with `-untitled`, `-wide` and `-long`. `src/lib/calendarVectors.json` pins what the three commands that read the calendar answer, on both sides.
