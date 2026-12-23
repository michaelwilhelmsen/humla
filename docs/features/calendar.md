# The calendar (#298)

Humla reads the calendars in macOS's Calendar app through EventKit and never changes them. Home's **Up next** lists the coming meetings and opens a note for each; Settings → Calendar connects the calendar and has a switch per calendar and per account. It needs macOS 14, where full access, the only level that can read, was introduced. Humla still runs on macOS 13, where no EventKit call is made (`calendar::supported`).

`src-tauri/src/calendar/` holds the rules, which are pure and tested on any platform, and `store.rs`, which makes every EventKit call.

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

## The note

`calendar_open_note` returns the note the occurrence has under any of its keys, or makes one (`note_for`):

- Its title is the event's, on one line. That is a user-owned title, so automatic titles (#90) leave it alone. An event without one gets `meeting_note_title`, which they may replace.
- A note it has already gets the event's title too, but only over a title Humla may replace, and only while nobody else can see the note (`takes_title`): in Personal, or private and shared with no one.
- In a shared workspace it is private before the title is written, whatever the workspace's sticky default says, and the default stays as it was.
- `note_events` ties it to every key the occurrence goes by, with its start. The table is local, never syncs, and is emptied by `db::purge_note_rows`. A note in the Trash isn't the occurrence's note. One in another workspace is, when the active workspace has none.

## Settings → Calendar

Without a list to show, the page is one message with one button: connect, open System Settings or try again.

`calendar_settings` lists the calendars by account, birthdays left out, and says why nothing on one can be listed:

- `managed`: the user runs it for someone else. It has no switch and comes last in its account.
- `no_guests`: a shared calendar whose events within four weeks neither name the user nor have a guest. It keeps its switch, since the next event may have them.

`quiet` marks an Exchange account on which nothing has changed for two weeks, among the events within four weeks. Calendar may have stopped syncing it ([why](../research/calendar-event-signals.md)), or nobody has changed anything: EventKit doesn't report which, so nothing is held back because of it.

Each of these is a `Hint` beside the name, `quiet` in its `warning` tone.

An account with two or more calendars the user can switch has a switch for all of them, on while any of them is. It saves them in one call and stores nothing of its own, so a calendar that turns up later starts on in an account that is off too.

Only the calendars switched **off** are stored (`calendars_off`), so a new one starts on. One is known by its `calendarIdentifier`, and by title, kind and account once no calendar has that identifier, because a full sync can replace it. Every read stores the entries again when a calendar has a new name or identifier (`refreshed`), so one change is recorded before the next.

Two calendars can look the same, such as the default ones of two accounts with one name. A calendar takes over one entry at most, and never one when it has its own, so a look-alike that is off and away stays off. Those that are on are listed on the entry as `namesakes`, and stay on while the switched-off one is away. One that turns up only while the switched-off one is away can't be told from it, and is taken for it.

## Access

`calendar` is a kind of `permissions_request` and `permissions_open_settings`. `permissions_status` leaves it out: the access comes with `calendar_up_next` and `calendar_settings`, and pages that ask for the other permissions on every focus don't wait for the calendar. `CalendarAccessButton` asks for it, on Home and in Settings → Calendar. `write_only` lets Humla add events and read none, so it is told apart from a no.

The bundle needs two things, and each fails without a word:

- `com.apple.security.personal-information.calendars` in `entitlements.plist`. Without it macOS never asks and the answer stays `not_determined`.
- `NSCalendarsFullAccessUsageDescription` in `Info.plist` and in the three `infoplist/*.lproj/InfoPlist.strings`. Without it the request comes back false.

## The store

- EventKit's objects aren't `Send`, so one thread owns the app's only `EKEventStore`. It is sent jobs, and plain values come back through `reply`. The first job starts it. A read gives up after ten seconds.
- `authorizationStatusForEntityType` answers from a connection to the calendar that is alive in the process, and that one repeats the first answer it got. macOS's calendar service does the same, and goes on serving a connection after the user has switched the access off. `reset()` makes both ask again, so `calendars()` resets the store, asks for the access and reads, in one job, and `events()` only follows it. That is the only place the access is asked for: a reset takes about 12 ms, most of it in macOS's own check, so there is one per read. The class method is never called from another thread: without the store it makes a connection of its own, which can outlive the read and answer for the store.
- A store made before access was granted stays empty until `reset()` too.
- EventKit takes an empty calendar list as every calendar, so `events` never asks with one.
- An event deleted while it is read answers nil where the headers promise a value. Those fields, and the names of calendars and accounts, are read as optional, and a job that still panics answers nothing instead of ending the thread.

## Privacy

An event's title, people, place, text and links are never logged, and `Event` has no `Debug` outside tests. What is stored of one is its title, as the title of a note the user opened, and its keys and start in `note_events`. Chat, MCP, webhooks and export read the note and nothing else.

## Trying it

macOS gives the permission to the app responsible for the process, so `pnpm tauri dev` asks for the terminal. Use a signed `.app` started with `open`. `/usr/bin/log stream --predicate 'process == "tccd"'` says why a request was refused.

The mock harness has `up-next` with `-later`, `-empty`, `-blocked` and `-reconnect`, and `calendar-settings` with `-empty`, `-unasked`, `-denied`, `-write-only` and `-old-macos`. `src/lib/calendarVectors.json` pins what the two commands answer, on both sides.
