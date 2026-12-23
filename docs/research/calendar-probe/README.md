# Calendar probe (#289)

Throwaway. It answers #289's two questions on a real Mac and a real calendar:

1. **Access (§1).** Does a Developer ID-signed app with the hardened runtime get full Calendar access in its own name, through EventKit in process (`objc2-event-kit`)? What does a refusal look like? Does the grant survive a rebuild? Do change notifications arrive?
2. **Backtest (§2).** Over your last four weeks, how often would each prompt rule have fired, and how often would you have wanted it to?

It needs macOS 14 or later: the full-access API is new in 14, and the app won't open on 13. It also needs a Rust toolchain, and the Developer ID identity Humla is signed with in your keychain.

## Privacy

`events.csv` and `not-on-invitation.csv` hold event titles and calendar names, and `calendars.json` holds calendar names. All three stay on this Mac: don't paste, attach or commit them.

What goes into #289:
- `summary.txt`;
- the `report` output;
- the lines the probe prints for §1.

None of these carry titles, names, addresses or identifiers.

Everything is written to `~/calendar-probe`, or to `PROBE_OUT` if you set it. It isn't the Desktop because the Desktop is privacy-protected itself, and writing there would add a second prompt to the one being tested.

## Why `run.sh` launches it with `open`

macOS asks, and records the answer, on behalf of the "responsible process". For anything started from a shell, that is the terminal, so the prompt would name Terminal and the grant would be Terminal's.

`run.sh` launches the app through `open` instead, which makes the app responsible for itself, as Humla is. Never run `build/CalendarProbe.app/Contents/MacOS/calendar-probe` directly.

The probe's output appears when the app exits. It is also appended to `~/calendar-probe/probe.log`.

## The rules

- **G** (Granola's rule): someone else is on the event; you haven't declined it; it isn't all-day or cancelled. A group address counts as someone else, and so does an organizer who isn't you, even when they have no attendee entry of their own. Rooms and resources don't.
- **P** (the PRD's rule, #298): G on your own calendars. On a calendar you can't edit, only when the event names you (`isCurrentUser`). On one you manage for someone else, never: there, `isCurrentUser` means them.
- **L**: G, with no call link recognised in the URL, location or notes.
- **S**: L, with a room booked or a location set.
- **H** (report only): G, where you didn't join a call on this Mac, so #83's prompt stayed silent.

An event on two of your calendars counts once, from your own invitation. Its other rows say `n` for every rule, so there's nothing to label there.

## Steps

Run these from `docs/research/calendar-probe/`.

1. **Build.** `./run.sh build`

   It should show:
   - the signer;
   - `flags=0x10000(runtime)`;
   - the calendars entitlement and the usage key;
   - a designated requirement naming team `NBUP88JQ35`.

   If it says AD HOC, set `PROBE_SIGN_IDENTITY` and build again. An ad-hoc probe can't answer the rebuild question.

2. **Status.** `./run.sh status`

   It should show `bundle: no.humla.calendar-probe, build …`, `usage key in Info.plist: yes`, `agent app`, and `status: notDetermined` if it has never asked.

   "not inside an app bundle" means the binary was run directly.

3. **Request.** `./run.sh request`

   The prompt should name "Humla Calendar Probe" and show the usage text. Click Allow. Expect `granted = true` and `status after: fullAccess`, followed by TCC's own log lines about the probe. Note how long the answer took and what the prompt said.

   If no prompt appears and the answer is `false` with no error in under a second, that's the no-prompt shape. To see whether a missing Dock icon causes it, run `./run.sh build --dock`, then `VARIANT=dock ./run.sh request`.

4. **Scan, twice.** `./run.sh scan`

   Options: `--days 28` is the default; `--refresh` asks every account to sync first and waits 15 s.

   It prints the summary and writes `events.csv`, `not-on-invitation.csv`, `calendars.json` and `summary.txt`. Check that:
   - the query takes well under a second;
   - each account's newest change is recent. One that is days or weeks old, on an account where meetings did move, has stopped syncing, as Exchange Web Services accounts do;
   - "Does the calendar name you?" shows how often macOS recognises you on your own meetings. Reports say it can't on a second Google account, through an alias, or through a group address. P depends on it only for calendars you can't edit;
   - call links are found where you expect them.

   Open `not-on-invitation.csv`. It lists the events with other people that don't name you, and `P` says whether the PRD's rule still prompts for them. It should be `y` for meetings you were invited to and `n` for a colleague's. Note any it gets wrong. The `groups` column counts group addresses among the attendees.

   The summary's organizer, series key and occurrence key sections are measurements for #298. Paste them as they are.

   Then quit Calendar (⌘Q), open it again, and run `./run.sh scan` once more. The `Calendar ids since the scan of …` line should read `0 new · 0 gone`. If it reports new and gone calendars carrying the same titles, the ids changed under you.

   Label only the latest `events.csv`: each scan moves the previous one aside.

5. **Label.** Open `~/calendar-probe/events.csv` in Numbers or Excel. Fill three columns with y or n, at least on every row where G is y:
   - `in_person`: you met in a room, not only on a call;
   - `joined_on_mac`: you joined the call on this Mac, so #83 would have prompted anyway;
   - `wanted`: you'd have wanted Humla to offer to take notes.

   A blank counts as unlabelled. Export as CSV; commas, semicolons and tabs all work.

6. **Report.** `./run.sh report ~/calendar-probe/events.csv --off-calendar N`

   N is the number of in-person meetings in the window that were never on the calendar, from memory. They count as misses.

   For each rule it shows: prompts, per week, wanted, wrong, unlabelled, in person, doubled with #83, and misses. Paste it into #289.

7. **Watch.** `./run.sh watch --secs 120`, then move, rename or add an event in Calendar, and one on your phone.

   Each change should log `EKEventStoreChangedNotification #n at … s` within seconds. Note how many arrive per edit, and how long the phone's edit takes.

8. **Rebuild.** `./run.sh build && ./run.sh status`

   Every build gets a new build number, so a new signature, as an update would. Expect `fullAccess` still, with no prompt. An ad-hoc build loses it.

9. **The two failures.** Each variant is a separate app with its own bundle id, so the main app's grant can't hide the result.
   - `./run.sh build --no-entitlement`, then `VARIANT=no-entitlement ./run.sh request`. Expect no prompt and a status that stays `notDetermined`, as if it had never asked. TCC's log should name the missing `com.apple.security.personal-information.calendars`.
   - `./run.sh build --no-usage-key`, then `VARIANT=no-usage-key ./run.sh request`. Expect no prompt and a fast `false`. Note it if it's an error, a crash or no answer at all instead; the app's stderr is printed.

10. **Settings and reset.**
    - `./run.sh settings` should open System Settings at Privacy & Security → Calendars, with the probe listed. Switch it off, run `./run.sh status`, and expect `denied`.
    - `./run.sh reset` clears the answer, so the next `request` asks again. For a variant, use `./run.sh reset no-entitlement` and so on.

## When you're done

Run `./run.sh reset` for the app and for each variant you built. Then delete `~/calendar-probe`.

## Files

- `run.sh` builds, signs, launches and resets. It is written for the bash 3.2 that ships with macOS.
- `src/eventkit.rs` is the macOS side: status, request, scan and watch.
- `src/links.rs` and `src/model.rs` hold call-link detection, who counts as another person, and the rules.
- `src/measures.rs` counts, per account type, what #298's rule and keys rely on.
- `src/table.rs`, `src/summary.rs`, `src/report.rs` and `src/calendar_ids.rs` write `events.csv` and `not-on-invitation.csv`, `summary.txt`, the report, and `calendars.json`.
- `cargo test` runs on any OS. It covers the rules, the organizer count, link detection, the measurements, CSV reading, the report's arithmetic and the id comparison.
