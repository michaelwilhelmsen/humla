# What a calendar event can tell Humla (#287)

Research for the calendar map, #89. Written 2026-12-21 in a Linux cloud session from documentation only, and corrected the same day after a fact-check (keys, guest lists and the Exchange gap). Tags: **[Apple]** Apple's documentation, **[Microsoft]** / **[Google]** the vendor's own, **[secondary]** third-party reporting, **[Mac]** needs the backtest on a real calendar (#289) to confirm.

## Summary

- **EventKit can say who was invited, what the user answered, whether a room was booked, and whether the slot is real** (busy, not all-day, not cancelled). **It cannot say whether the user is in the room, or whether the meeting happened.** Every in-person rule is a guess, and its precision can only be counted on a real calendar (#289).
- **There is no conference-link field.** A link has to be found by pattern in `url`, `location` or `notes`. For Google calendars synced into Calendar.app, Google has written join instructions into the description for CalDAV clients since 2017, so a Meet link should land in `notes`. **"No link found" means "no link recognised", not "in person"**, and a hybrid meeting (a room *and* a Teams link) looks like a call.
- **The keys need care.** A series is the external identifier without a trailing `/RID=<digits>`, which edited occurrences carry on iCloud and Google. An occurrence is the series plus its original slot. A one-off event is its external identifier alone, because its `occurrenceDate` moves with it. The same meeting can sit in the store twice. Exchange identifiers differ between iOS and macOS.
- **Microsoft 365 is the gap.** macOS Calendar reaches Exchange through Exchange Web Services. Microsoft began turning EWS off in Exchange Online in October 2026 and switches it off entirely in April 2027. Apple has promised Microsoft Graph support in a macOS 27 update. macOS 27.3 lists Graph accounts in Apple's management schema, but Apple hadn't announced it by 2026-12-21. Until April 2027, a Microsoft 365 administrator can allow Calendar explicitly. Without that, a Microsoft 365 work calendar in Calendar.app can stop updating, reportedly without an error, and nothing in EventKit reports when an account last synced. #89 inherited "EventKit covers Google and Exchange accounts for free" from #83's grilling. For Exchange Online that is no longer true this winter.

## 1. People

`EKCalendarItem.attendees` is an array of `EKParticipant`; `EKEvent.organizer` is one more. [Apple]

| `EKParticipant` | What it gives |
|---|---|
| `participantType` | `person`, `room`, `resource`, `group`, `unknown`. A room is the strongest in-person signal EventKit has: someone booked a physical place. |
| `participantStatus` | `accepted`, `declined`, `tentative`, `pending`, `delegated`, `completed`, `inProcess`, `unknown` |
| `participantRole` | `required`, `optional`, `chair`, `nonParticipant`, `unknown` |
| `isCurrentUser` | "whether this participant represents the owner of this account". The user's own answer is the status of the participant with this set. When the user organised the event, `organizer.isCurrentUser` is the signal. On an account the user manages for someone else, it is that person. Developers report it missing on some accounts, such as a second Google account, and through an alias or a group invitation. [secondary] |
| `name`, `url` | Display name and, usually, a `mailto:` URL. Personal data about third parties (see #290 and ADR-0002). |

- "Other people" = participants of type `person`, `unknown` or `group` that aren't the current user, plus the organizer when that isn't the user: some accounts leave the organizer out of `attendees` (4 of 43 events on one Mac). [secondary] Rooms and resources don't count as people. Whether a CalDAV Google calendar marks rooms as `room` or as `resource` is not documented. [Mac]
- A solo block (focus time, out of office, a reminder to self) has no other people, so a "someone else is invited" filter removes it without knowing Google's event types, which EventKit doesn't expose.

## 2. Place

- `location` is free text: a room name, an address, "Microsoft Teams Meeting", or a URL. [Apple]
- `structuredLocation` is "the event's location with a potential geocoordinate". Calendar.app geocodes addresses it recognises; a room name usually isn't geocoded. [Apple] How often real events carry one is a #289 count. [Mac]

## 3. Calls

- `EKEvent`'s documented API has no conference or virtual-meeting property: event identifier, availability, dates, all-day, occurrence date, detached, organizer, status, structured location, birthday fields. [Apple] Whatever Calendar.app does to show a Join button, a third-party reader gets text.
- **Google:** since 10 August 2017, "we will add automatically generated text to the event's description … This text will include instructions on how to join the event through Meet or Hangouts" for third-party CalDAV clients. [Google, Workspace Updates] A Meet link on a Google event therefore belongs in `notes`. [Mac]
- **Teams and Zoom:** by convention the join link is in the invitation body (→ `notes`), and Teams writes "Microsoft Teams Meeting" into the location. Not documented for EventKit. [Mac]
- Finding a link means a pattern list, the way meeting-launcher apps like MeetingBar do it, over `url`, `location` and `notes`: `meet.google.com`, `zoom.us/j/`, `teams.microsoft.com/l/meetup-join`, `teams.live.com`, `*.webex.com`, `whereby.com`, `facetime.apple.com/join`, `chime.aws` and so on. Unknown services, links only in attachments, and dial-in-only meetings all read as "no link".
- **Hybrid meetings** carry both a room and a link. A person sitting in the room who never joins the call gets no prompt from #83 (no meeting app takes the microphone) and none from a "no link ⇒ in person" rule either. A rule keyed on **#83 staying silent** ("an event with other people started and no meeting app took the microphone within N minutes") covers that case and never doubles #83's prompt. Proposed for #290.

## 4. Shape

`isAllDay`; `availability` (`busy`, `free`, `tentative`, `unavailable`, `notSupported`); `status` (`none`, `confirmed`, `tentative`, `canceled`); `hasRecurrenceRules`, `occurrenceDate` ("the original occurrence date of an event if it is part of a recurring series"), `isDetached` (a moved or edited occurrence). [Apple]

## 5. Identity

- `calendarItemExternalIdentifier`: "The calendar item's external identifier as provided by the calendar server. … This identifier allows you to access the same event or reminder across multiple devices." [Apple]
  - "Recurring event identifiers are the same for all occurrences. If you wish to differentiate between occurrences, you may want to use the start date." Apple doesn't mention edited occurrences. In practice they get `/RID=<digits>` appended, measured on iCloud and seen on Google; Exchange hasn't been measured. [secondary] Apple says `occurrenceDate` stays put when one occurrence moves, but one report on macOS 15.2 found it moving too. [secondary]
  - A detached occurrence can report no recurrence rule, so a recurring event is `hasRecurrenceRules || isDetached`. [secondary]
  - For a one-off event, `occurrenceDate` equals the start and moves with it. [secondary]
  - Duplicates in one store: an ICS imported into several calendars; "an event was created in a calendar shared with the user and the user was also invited"; the user is a delegate of a calendar holding the event; a subscribed calendar added to several accounts. "Choose between calendar items based on other factors, such as the calendar or source."
  - "For Exchange servers, the identifier is different between iOS and macOS."
- `calendarItemIdentifier` is local: "A full sync with the calendar will lose this identifier." It is not a key to store. [Apple]
- So: **series = the external identifier without `/RID=<digits>`; occurrence of a recurring event = series + the `/RID=` slot, else `occurrenceDate`; one-off = the external identifier alone.** That is the key for "don't ask again for this one / this series" (#290) and for a note that remembers its event (#290). Teammates invited to the same Google meeting share the external identifier, which is useful later and a leak if it syncs carelessly (#290).

## 6. Coverage: what EventKit sees, and how fresh

- EventKit sees Calendar.app's database: iCloud, Google (CalDAV), Exchange, other CalDAV servers, subscriptions, On My Mac. A calendar that lives only in another app's own store isn't there. Outlook for Mac keeps its own, so a Microsoft 365 user who never added the account in System Settings → Internet Accounts has no work calendar in EventKit at all. [secondary] [Mac]
- `EKSource` exposes `sourceIdentifier`, `sourceType`, `title`, `isDelegate` and its calendars, but **no sync time and no sync state**. [Apple] Humla can see *that* a calendar is Exchange, never *whether it is current*.
- CalDAV accounts refresh on the interval set per account in Calendar.app. A meeting moved a few minutes ago may not have arrived. `refreshSourcesIfNecessary()` asks for a sync. [Apple, secondary]

### The Exchange Online gap

- **Microsoft:** "October 2026: EWS starts to be disabled globally for all organizations." "April 2027: EWS is fully disabled." From 1 April 2027 there are "no exceptions". [Microsoft Learn, *Deprecation of Exchange Web Services in Exchange Online*, updated 2026-12-10; Exchange Team blog, updated 2026-12-11]
- **Until then,** an administrator can keep EWS on and add Apple Internet Accounts (app ID `f8d98a96-0999-43f5-8af3-69971c7bb423`) to the organisation's allow list. Apple names Calendar among the affected apps. [Apple Support 149092, 2026-10-13]
- **Graph on the Mac:** Apple's device-management schema lists protocol `Graph` and an EWS-to-Graph migration state, both introduced in macOS 27.3. Apple's public pages still say "a future update to macOS 27". [Apple, `apple/device-management`; Apple Support 149092]
- **Apple:** Calendar on the Mac uses Exchange Web Services; iPhone and iPad use Exchange ActiveSync and are unaffected. Apple is "working with Microsoft" to move Mail, Calendar, Contacts, Notes and Reminders on the Mac to the Graph API "in macOS 27". [Apple Platform Deployment, *Integrate Apple devices with Microsoft Exchange*, 2026-11-03]
- **Reporting:** Graph support was missing from macOS 27.0.1 and 27.1, and the 27.2 beta release notes don't mention it. Calendar is named as affected, not only Mail. On-premises Exchange is unaffected. [secondary: heise 2026-09-30; MacRumors 2026-10-02] One consultant reports that sync "simply stops without an error message". [secondary, single source: guycolle.com 2026-11-09]
- **What it means for #89:** for a Microsoft 365 user whose admin didn't keep EWS on, EventKit can hold a work calendar frozen at the day sync stopped, and present it as current. A prompt rule fed by it prompts for meetings that moved or were cancelled since: wrong prompts by construction. That doesn't kill EventKit. Google, iCloud and on-premises Exchange are fine, and Apple's Graph support is coming. But the PRD can't claim Exchange "for free" in 2026–27, and #290 has to decide whether Humla says anything when it sees an Exchange source. OAuth to Graph stays out of scope (#89); this gap is not a reason to reopen it.

## 7. Reading "in person" off an event

| Signal | Suggests | Caveat |
|---|---|---|
| Another person invited | a meeting, not a block | invited isn't attending; nothing says the user is in the room |
| A `room` participant | a physical room was booked | hybrid rooms carry call links too |
| A geocoded location | a physical place | room names and "Kontoret" aren't geocoded |
| No recognised link | possibly in person | unknown services, dial-ins, hybrids |
| Accepted, or organised by the user | the user means to go | many invitations are never answered; tentative is common |
| Busy, not all-day, not cancelled | a real slot | — |

Nothing here observes the meeting. The strongest honest rule is "a real slot with other people in it", and how often that is wrong for an in-person prompt is #289's to count.

## Sources

- Apple Support, *If your Exchange accounts can no longer sync* (149092, 2026-10-13) — https://support.apple.com/en-us/149092
- Exchange Team blog, *Exchange Online EWS, your time is almost up* (2026-02-05, updated 2026-12-11) — https://techcommunity.microsoft.com/blog/exchange/exchange-online-ews-your-time-is-almost-up/4492361
- Apple, `account.list.exchange` status item — https://github.com/apple/device-management/blob/release/declarative/status/account.list.exchange.yaml
- che-ical-mcp changelog (`/RID=` on edited occurrences) — https://github.com/PsychQuant/che-ical-mcp/blob/main/CHANGELOG.md
- Expo issue 6301 (`occurrenceDate` on one-off events) — https://github.com/expo/expo/issues/6301
- openstyle issue 68 (organizer missing from `attendees`) — https://github.com/Maheidem/openstyle/issues/68
- hex issue 4026 (`isCurrentUser` missing on some accounts) — https://github.com/anomalyco/hex/issues/4026
- Apple, *EKEvent*, *EKCalendarItem*, *EKParticipant*, *EKSource*, *calendarItemExternalIdentifier*, *calendarItemIdentifier* — https://developer.apple.com/documentation/eventkit
- Google Workspace Updates, *Making it easier to join meetings from third-party calendar clients* (2017-08-10) — https://workspaceupdates.googleblog.com/2017/08/making-it-easier-to-join-meetings-from.html
- Microsoft Learn, *Deprecation of Exchange Web Services in Exchange Online* (updated 2026-12-10) — https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/deprecation-of-ews-exchange-online
- Apple Platform Deployment, *Integrate Apple devices with Microsoft Exchange* (2026-11-03) — https://support.apple.com/en-us/guide/deployment/integrate-with-microsoft-exchange-dep158966b23/web
- MacRumors, *Microsoft 365 work accounts may stop syncing in Apple Mail* (2026-10-02) — https://www.macrumors.com/2026/10/01/apple-mail-mac-stop-sync-microsoft-365/
- heise, *Exchange Web Services shutting down: Apple Mail is not yet ready* (2026-09-30) — https://www.heise.de/en/news/Exchange-Web-Services-shutting-down-Apple-Mail-is-not-yet-ready-11471692.html
- guycolle.com, *EWS retirement breaks Apple Mail with Microsoft 365* (2026-11-09) — https://guycolle.com/en/blog/ews-retirement-apple-mail-microsoft-365
