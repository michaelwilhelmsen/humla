export type Release = {
  version: string;
  date: string;
  title: string;
  summary: string;
  visual?: "filters" | "privacy" | "activity" | "updates" | "speakers" | "webhook" | "export" | "two-factor" | "date" | "audio" | "copilot" | "custom" | "share" | "system-audio" | "clean" | "meetings" | "search" | "tables" | "languages" | "calendar";
  paragraphs: string[];
  highlights: string[];
  issues: { title: string; reference: string; status: "Open" | "Closed"; url: string }[];
};

export const releases: Release[] = [
  {
    version: "0.89.0",
    date: "2026-12-23",
    title: "Notes for the meetings on your calendar",
    summary: "Connect your calendar and Home shows your next meetings, each with a note of its own. Humla offers to take notes as a meeting starts, in person included. It never changes your calendar and never records without a click.",
    visual: "calendar",
    paragraphs: [
      "Up next on Home lists the meeting that is on, and the next three within a week. Open note gives a meeting a note named like the event, so the agenda you write beforehand and the recording end up together. Connect your calendar from the card on Home or in Settings → Calendar. Humla reads the calendars in the Calendar app on your Mac, so every account that syncs there works. It needs macOS 14 or later.",
      "A minute before a meeting, Humla asks: Take notes for Weekly planning? Click Take notes and it records into that meeting's note. Until now Humla could only notice calls, so this is also how it offers to take notes when you meet in a room. If your Mac is locked or asleep as the meeting starts, the offer waits until you are back. Not for this series turns it off for a meeting that repeats.",
      "Meeting detection and the calendar give a meeting one offer between them. If a call begins around the time of a meeting, Humla records it into that meeting's note and pauses when the call ends. A meeting without a call has nothing to tell Humla that it is over, so there it offers to stop when the meeting was due to end.",
      "A meeting's note has Meeting details beside its date: the time, the link to the call, the people invited and the agenda. Humla reads them from your calendar while you look and stores them nowhere. When you name a speaker in the transcript, it suggests the people who were invited.",
      "Settings → Calendar has a switch for each calendar and account and one for the offer, and it tells you when an Exchange account may have stopped syncing. In a team workspace, a note made for a meeting is private until you share it. Also in this release: while Humla is the app in front, its notifications show in its own window, since macOS often leaves those out.",
    ],
    highlights: [
      "Up next on Home, with your meetings from Calendar.",
      "An offer to take notes as a meeting starts, in person included.",
      "A note for each meeting, named like the event.",
      "An offer to stop when a meeting without a call was due to end.",
      "Meeting details on the note: time, link, people and agenda.",
      "The people invited, suggested when you name a speaker.",
      "Choose which calendars to use in Settings → Calendar.",
    ],
    issues: [
      { title: "PRD: Calendar meetings via EventKit, in person included", reference: "#298", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/298" },
    ],
  },
  {
    version: "0.88.0",
    date: "2026-12-11",
    title: "Humla in Norwegian and Chinese, and Parakeet on your Mac",
    summary: "Humla's interface now comes in Norwegian Bokmål and Simplified Chinese as well as English. Two new on-device models, Pianissimo for Norwegian and Parakeet v3 for 25 European languages, run on the Neural Engine, and Settings → Transcription is rebuilt around one row per language.",
    visual: "languages",
    paragraphs: [
      "Pick the language Humla speaks in Settings → General → Interface language: English, Norsk bokmål or 简体中文. Until you choose, Humla follows macOS. The app menu, the menu bar, notifications and error messages follow the same choice. Your notes, summaries and transcripts stay as they are, and the language a meeting is transcribed in is still set on its own. Thanks to @li-longjie, whose proposal in #268 got this started.",
      "Two new on-device models run on the Neural Engine: Pianissimo, made for Norwegian, and Parakeet TDT v3, which covers 25 European languages. Download them in Settings → Transcription. Parakeet takes no vocabulary prompt the way Whisper does, so Humla fixes names afterwards: a capitalised word that sounds like one of your vocabulary terms is spelled your way.",
      "Every on-device model now knows which languages it handles. A language's picker offers the models that support it, and a note in a language its model can't handle is transcribed with a downloaded model that can. Humla tells you when that happens.",
      "Settings → Transcription is rebuilt. Each row is a language and the model that transcribes it, with one row for all other languages. One picker lists every model, on this Mac or in the cloud, and a model you haven't downloaded yet downloads in place, with a button to cancel. Add a language to give it its own model, and Humla picks a good one for it. API keys sit beside the provider that needs them, and the silence threshold has moved to Settings → Recording.",
    ],
    highlights: [
      "The interface in English, Norwegian Bokmål or Simplified Chinese.",
      "Pianissimo, an on-device model for Norwegian.",
      "Parakeet TDT v3 on-device, for 25 European languages.",
      "Pickers offer only the models that support a language.",
      "Settings → Transcription with one row per language.",
      "Cancel a model download.",
    ],
    issues: [
      { title: "Support interface language packs and Simplified Chinese", reference: "#268", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/268" },
      { title: "Interface language: Norwegian Bokmål and Simplified Chinese", reference: "#274", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/274" },
      { title: "Any plans to add Parakeet?", reference: "#178", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/178" },
      { title: "Parakeet TDT on-device: Pianissimo-no for Norwegian, Parakeet v3, language-aware model pickers", reference: "#277", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/277" },
      { title: "Local models carry their languages: language-aware pickers and fallback", reference: "#278", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/278" },
      { title: "Strict sound-alike vocabulary fix for Parakeet-family output", reference: "#279", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/279" },
      { title: "On-device Parakeet TDT: Pianissimo-no for Norwegian and Parakeet v3", reference: "#280", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/280" },
    ],
  },
  {
    version: "0.87.0",
    date: "2026-12-10",
    title: "Tables in your notes",
    summary: "Paste a table into a note and it stays a table, whether it comes from a web page or as Markdown from a chat's Copy button. Type /table to make one yourself.",
    visual: "tables",
    paragraphs: [
      "A table pasted into a note used to arrive as one run of text. Now it keeps its rows and columns, and the bold or italic in its cells. That goes for a table copied from a web page or a document, and for one that arrives as Markdown, which is what the Copy button in Claude and other chats puts on the clipboard. The text around the table pastes as before.",
      "To make a table yourself, type /table in a note. You get three columns and three rows under a header row. Tab moves to the next cell, and from the last cell it adds a row.",
      "Summaries, chat, MCP and webhooks now read a table as a table, so a summary knows who owns which action item. Exports keep it too: a Markdown export writes a Markdown table, and PDF and plain text draw the columns.",
      "Update Humla on every Mac you sync with. An older version shows a note's table as plain text, and if you edit that note there, the table is lost.",
    ],
    highlights: [
      "Pasted tables keep their rows, columns and formatting.",
      "Markdown tables from a chat's Copy button paste as tables.",
      "Type /table to make a table.",
      "Summaries and chat read a table's columns.",
      "Markdown, PDF and plain-text exports keep tables.",
    ],
    issues: [
      { title: "Feature request: Support for Markdown tables", reference: "#272", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/272" },
    ],
  },
  {
    version: "0.86.0",
    date: "2026-12-06",
    title: "Search in the note grid, find in a note",
    summary: "Search now shows its results as cards in the note grid, in the list you're looking at, with the passage that matched. Inside a note, ⌘F finds every match in your notes, the summary and the transcript.",
    visual: "search",
    paragraphs: [
      "The search field in the sidebar now searches the list in view: All notes, or the folder you're in, with your filters kept. Results show up as cards in the grid, notes with a matching title first, and each card shows the passage where your words were found, marked more clearly than before. While the field holds a search, a clear button sits where the ⌘K hint was.",
      "Open a result and the note opens on that match, with find already showing your search. Press ⌘F in any note to find something yourself, and ⌘G to step to the next match. Find counts every match in your notes, the summary and the transcript, including the parts of a long transcript you haven't scrolled to yet. When the next match is in another tab, or in the panel you closed, Humla switches to it.",
      "The grid can now be sorted: newest or oldest first, recently edited, or by title. Folders get the same multi-select as All notes, so you can move or delete several notes at once. When nothing matches, Humla offers a way out: clear the filters, clear the search, or search all notes. Back from a note takes you to the list you came from, with its search, filters and scroll position.",
      "Also in this release: text you need to read no longer uses the faintest grey, so empty states, note counts and setup hints are easier to read. A selected note card keeps its look, with a thin outline instead of a solid fill.",
    ],
    highlights: [
      "Search results as cards in the note grid, in the list you're looking at.",
      "Each result shows the passage where it matched.",
      "⌘F finds every match in a note's notes, summary and transcript.",
      "A search result opens on its match.",
      "Sort the grid by date, last edit or title.",
      "Select several notes in a folder and move or delete them at once.",
      "Back returns you to your search, filters and scroll position.",
      "Easier-to-read empty states and counts, and a calmer selected card.",
    ],
    issues: [
      { title: "App-wide contrast audit: --color-text-disabled on interactive text", reference: "#65", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/65" },
    ],
  },
  {
    version: "0.85.0",
    date: "2026-12-04",
    title: "Humla notices your meetings",
    summary: "On macOS 14 and later, Humla offers to take notes when a meeting starts, pauses when it ends and offers to summarize it. It never starts recording on its own.",
    visual: "meetings",
    paragraphs: [
      "When Zoom, Teams, FaceTime, Slack, Webex or a call in your browser starts using the microphone, Humla shows a notification: Meeting detected, with Take notes. Click it and Humla starts recording, into the note you have open if nothing has been recorded in it yet, or into a new one. Humla sees which app uses the microphone, never what it hears, and nothing records until you click.",
      "When the meeting app lets go of the microphone, Humla pauses the recording and offers to summarize it. Muting yourself doesn't count, since the app keeps the microphone. If you rejoin within five minutes, the recording carries on in the same note. If your Mac goes to sleep mid-meeting, the recording pauses too, and picks up again only when you click Resume.",
      "The offer arrives as a notification, so setup now has a step for it, with a button to allow notifications if Humla has never asked. If you have already set Humla up, a card on Home explains it once. You can turn it off there or in Settings → Recording → Detect meetings.",
      "Also in this release: your microphone and the other side of a call are now recorded on one clock. On long calls, the other side could drift behind your microphone, by as much as 20 seconds in an hour while an app played silence, so their words could land out of order with yours in the transcript. The two now stay in step from start to end, pauses included, which removing the echo of your speakers also depends on.",
    ],
    highlights: [
      "A notification offers to take notes when a meeting starts.",
      "The recording pauses when the meeting ends, with Summarize one click away.",
      "Rejoin within five minutes and the recording carries on.",
      "Sleep pauses a recording, and it resumes only when you say so.",
      "Turn it off during setup, on Home or in Settings → Recording.",
      "Both sides of a call stay in step on long recordings.",
    ],
    issues: [
      { title: "Auto-detect: mic monitor sidecar mode + allowlist + supervisor + setting", reference: "#84", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/84" },
      { title: "Auto-detect: meeting detected → prompt → start recording", reference: "#86", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/86" },
      { title: "Auto-detect: meeting end + sleep/wake → pause → offer to summarise", reference: "#87", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/87" },
      { title: "Auto-detect: onboarding step + one-time upgrade notice", reference: "#88", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/88" },
      { title: "Align the mic and system streams in capture, so both WAVs share one clock", reference: "#197", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/197" },
      { title: "System audio: the process tap is rebuilt every 10 s while a process plays digital silence", reference: "#263", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/263" },
    ],
  },
  {
    version: "0.84.0",
    date: "2026-12-03",
    title: "Cleaner call transcripts: no echo, no loops",
    summary: "On calls through your speakers, the other side's words no longer show up as yours. Transcripts stop repeating themselves in loops, quieter speakers keep their own words, and a note you create inside a folder stays in it.",
    paragraphs: [
      "When a call plays through your speakers, your microphone hears the other side as well, and their words used to show up in the transcript a second time, as yours. Humla now removes that echo from your microphone while you record, before it is transcribed, so each sentence appears once, under whoever said it. Your own voice comes through unchanged, and it works the same with headphones, where there is no echo to remove. The recording Humla keeps for playback is still exactly what your microphone heard.",
      "On some calls, Whisper got stuck repeating the same sentences. Each part of a recording is transcribed with the words before it as context, so the repetition carried on into the next part. Humla now spots a part that repeats itself, or holds more words than its audio could, transcribes it again without that context and keeps the cleaner result.",
      "When Whisper left out capitals and full stops, Humla read every change of speaker as the middle of one sentence and gave the words to whoever talked most. On group calls, quieter people could lose everything they said. Humla now joins a sentence across speakers only where the text has capitals or punctuation to go by, and never joins your microphone with the other side of the call. Notes you already have change when you choose Detect speakers again.",
      "A note you create inside a folder, with New note or ⌘N, now goes into that folder. The record hotkey and the menu bar still start an unfiled note.",
      "Thanks to @stevenmanton, whose measurements in #257 found all three transcript problems and showed how to fix them, and to @Wiktorxd-1 for the pull request that files new notes in their folder.",
    ],
    highlights: [
      "The other side of a call no longer shows up under your name when you use speakers.",
      "A part of a recording that loops is transcribed again without the loop.",
      "Quieter speakers keep their own words when the transcript has no punctuation.",
      "Your microphone and the other side of a call no longer trade speaker labels.",
      "New notes created in a folder stay in that folder.",
    ],
    issues: [
      { title: "Transcript: stop the trail prompt carrying loops forward, and transcribe the echo-cancelled mic", reference: "#257", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/257" },
    ],
  },
  {
    version: "0.83.0",
    date: "2026-11-27",
    title: "A tidier Transcript tab",
    summary: "The top of the Transcript tab now fits on one line, and the transcript lines up with the rest of the panel.",
    paragraphs: [
      "The language and speaker count at the top of the Transcript tab now show as two small icons with a short code and a number, and the Clean | Verbatim switch is smaller. Together they fit on one line, even with the panel dragged narrow, where they used to wrap onto a line of their own. Hover over them for the full language name and speaker count.",
      "The transcript text now starts at the same edge as everything above it, in both Clean and Verbatim. The highlight when you hover a paragraph reaches into the margin instead of pushing the text in.",
    ],
    highlights: [
      "Language and speaker count as icons at the top of the Transcript tab.",
      "A smaller Clean | Verbatim switch that fits on the same line.",
      "Transcript text lines up with the rest of the panel.",
    ],
    issues: [
      { title: "feature request: Transcript cleaning", reference: "#217", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/217" },
    ],
  },
  {
    version: "0.82.0",
    date: "2026-11-26",
    title: "Clean transcripts",
    summary: "The Transcript tab now has a clean read of every meeting, without the ums, repeats and false starts, and you can edit it like a document.",
    visual: "clean",
    paragraphs: [
      "Speech doesn't read well. People start a sentence twice, trail off and fill the pauses with ums. After a recording, Humla now writes a clean read of the transcript: what was said, tidied the way you'd write it down. Names from your vocabulary come back spelled the way you spell them, and numbers come back as numbers. If a rewrite would change what someone said, say by dropping a \"not\" or a figure, Humla keeps the words as they were said.",
      "Clean is a text you can work with. Click a paragraph to fix a word or give it to the right speaker. Your edits sync to your other devices and your team, the summary and exports use the clean version, and Humla never cleans over a paragraph you've edited without asking. Verbatim still has every word as it was said, with playback, and it's what chat and your integrations read.",
      "Before cleaning, Humla also checks where the speaker changes and moves words that landed on the wrong person. The Transcript tab is calmer too: language and speaker count sit in one place at the top, speakers are renamed or merged with a click on their name, and the player has moved under Verbatim, with speed and skip buttons. Cleaning uses your summary provider. You can pick its model, or turn Clean off, in Settings → Transcription.",
    ],
    highlights: [
      "A clean read of every transcript, next to Verbatim.",
      "Edit a paragraph or give it to another speaker with a click.",
      "Your edits sync, and the summary and exports use the clean version.",
      "Words cut off at a speaker change move to whoever said them.",
      "A calmer Transcript tab, with the player under Verbatim.",
    ],
    issues: [
      { title: "feature request: Transcript cleaning", reference: "#217", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/217" },
    ],
  },
  {
    version: "0.81.1",
    date: "2026-11-24",
    title: "Bugfix: system audio sample rate",
    summary: "With a headset or AirPods, Humla 0.81.0 could record the other side of a call sped up, so their words came out as nonsense. This fixes it.",
    paragraphs: [
      "Humla 0.81.0 reads the other side of a call straight from your Mac's audio. When your headphones ran at a different rate than Humla expected, which AirPods and most Bluetooth headsets do during a call, their voices were recorded two or three times too fast. The transcript then showed sounds instead of words, while your own side came through fine.",
      "Humla now records at the rate your headphones actually use, and keeps up when they switch rate in the middle of a call. Recordings made with 0.81.0 can't be repaired, because the sound itself was recorded too fast.",
      "Also in this release: if you own a workspace with a Humla Cloud subscription, you can now manage its billing from Settings → Account while you're in Personal, so cancelling or fixing a payment no longer means switching into that workspace first.",
    ],
    highlights: [
      "The other side of a call is recorded at the right speed with AirPods and Bluetooth headsets.",
      "Humla keeps up when your headphones switch into call mode mid-meeting.",
      "Manage a workspace's billing from Personal.",
    ],
    issues: [
      { title: "Capture system audio with a Core Audio process tap instead of ScreenCaptureKit (macOS 14.2+), so Humla no longer needs Screen Recording", reference: "#220", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/220" },
    ],
  },
  {
    version: "0.81.0",
    date: "2026-11-19",
    title: "Record calls without Screen Recording",
    summary: "On macOS 14.2 and later, Humla records the other side of a call straight from the Mac's audio, so it no longer needs Screen Recording.",
    visual: "system-audio",
    paragraphs: [
      "To hear the other side of a meeting, Humla used to open a screen recording and throw the picture away. macOS still treated that as recording your screen: the menu bar showed it during every meeting, and every so often macOS asked whether Humla could keep doing it. On macOS 14.2 and later, Humla now reads the audio your Mac plays directly, with the System audio permission instead. Nothing on your screen is captured.",
      "It also fixes calls where the other side went missing. On macOS 26, a long screen recording could keep running while its sound had gone silent, and everything said after that point was lost from the transcript. Reading the Mac's audio directly doesn't do that, and Humla keeps up when you switch speakers or headphones in the middle of a call.",
      "New installs ask for System audio during setup. If you already gave Humla Screen Recording, nothing changes until you choose to: a card on Home offers the switch, and Settings → Recording → Permissions has it too. On macOS older than 14.2, Humla keeps using Screen Recording. Also in this release: team sync reconnects quietly when the network drops it, instead of stalling for a minute.",
    ],
    highlights: [
      "System audio replaces Screen Recording on macOS 14.2 and later.",
      "No more screen recording indicator or recurring macOS prompt during meetings.",
      "The other side of a long call no longer goes silent on macOS 26.",
      "Team sync reconnects quietly after a network drop.",
    ],
    issues: [
      { title: "Capture system audio with a Core Audio process tap instead of ScreenCaptureKit (macOS 14.2+), so Humla no longer needs Screen Recording", reference: "#220", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/220" },
      { title: "Cloud sync: realtime connection is cut every 60 s", reference: "#238", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/238" },
    ],
  },
  {
    version: "0.80.0",
    date: "2026-11-18",
    title: "Copilot works again, and Sign in with Microsoft",
    summary: "GitHub Copilot works with the latest Copilot CLI again, and teams on Microsoft can sign in to Humla's cloud with their work account.",
    visual: "copilot",
    paragraphs: [
      "Copilot CLI 1.0.113 changed how it talks to apps, and Humla couldn't start it any more, so Copilot summaries and chat stopped working for anyone who had updated it. Humla now speaks the new version. If the CLI on your Mac is older or newer than the one Humla supports, Humla downloads the supported one itself (about 140 MB) and carries on, instead of asking you to. Settings → Summary also shows the version Humla actually runs.",
      "If your organisation signs in with Microsoft, you can now sign in to Humla's cloud with your work account. The button appears in Settings → Account, during setup and when you create a workspace, once you type an email address your organisation has set up for it. Two-step verification works as it does with a password.",
    ],
    highlights: [
      "Copilot works with Copilot CLI 1.0.113 and newer.",
      "Humla downloads the Copilot CLI it supports when yours won't start.",
      "Sign in with Microsoft for organisations that use it.",
    ],
    issues: [
      { title: "It sadly does no longer work with Copilot", reference: "#251", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/251" },
    ],
  },
  {
    version: "0.79.0",
    date: "2026-11-18",
    title: "Organisation rules stay in their own workspaces",
    summary: "An organisation's rules now apply to its own departments only, so your other workspaces and Personal notes follow your own settings.",
    paragraphs: [
      "Until now, joining an organisation's department meant its rules covered every note on your Mac. If the organisation kept all processing on the Mac, your Personal notes and your other workspaces were locked to local processing too. Now an organisation's rules apply only to notes in its own departments. Everywhere else, your own choices apply.",
      "Settings show which workspace you're looking at. In a department with rules, the settings it controls say \"Managed by\" and the organisation's name, and notes there carry the same label. Switch to another workspace and the same settings are yours to change. If a department keeps transcription on the Mac, Humla says so once when you record. A note can't be moved out of a department with rules on.",
      "Nothing changes if you're not in an organisation. Organisations that manage their Macs through a configuration profile still lock the whole Mac, as before.",
    ],
    highlights: [
      "Organisation rules apply only to that organisation's departments.",
      "Settings show which workspace they apply to, with \"Managed by\" where a rule decides.",
      "Notes in a department with rules show who manages them.",
    ],
    issues: [],
  },
  {
    version: "0.78.0",
    date: "2026-11-18",
    title: "Department invites and an audit log",
    summary: "Joining an organisation's department now takes your yes, and organisations can keep a log of who did what with their notes.",
    paragraphs: [
      "When someone invites you to a department of an organisation, Humla now asks you first. The invite shows up in the workspace switcher and in Settings → Account, with who sent it and the rules that department's organisation has on, like keeping all processing on your Mac or deleting notes after a while. You join only if you say yes. Workspaces that aren't part of an organisation work as before.",
      "Organisations can now keep an audit log of their departments' notes: who created, changed, shared, exported or deleted a note, and, if the organisation turns it on, who opened one. Humla reports opens and exports from the app, and the log never holds the notes themselves, only who did what and when. Settings → Account shows when your organisation records opens. Admins read the log in the new organisation dashboard on the web.",
      "One change for everyone in a team: only the owner of a workspace can now invite someone as an admin.",
    ],
    highlights: [
      "Department invites you accept or decline, with the organisation's rules shown first.",
      "Audit log for organisations, without note content.",
      "Only a workspace's owner can invite an admin.",
    ],
    issues: [],
  },
  {
    version: "0.77.0",
    date: "2026-11-18",
    title: "Organisations, and a new home for templates",
    summary: "Templates and vocabulary get their own place in Settings, and Humla is ready for organisations that set rules for their teams.",
    paragraphs: [
      "Settings has a new layout. Templates and Vocabulary are now sections of their own at the top, next to the things you set up once, like recording, transcription, summaries and chat. You can view and duplicate the built-in templates, and your vocabulary is a list of terms you can add and remove one by one. A lot of help text that only repeated its label is gone too.",
      "Humla can now belong to an organisation, with each department as a workspace inside it. An organisation can hand its people approved templates and shared terms, and it can set rules for every Mac in it: keep all processing on the Mac, never keep recorded audio, turn off the anonymous usage counters, or delete notes after a set number of days. A setting a rule decides shows who decides it. Organisation admins edit the templates and terms right in Settings. IT can also set the same rules through a configuration profile on managed Macs, so they apply from the first launch.",
      "If you're not in an organisation, none of this changes anything for you. One fix reaches everyone: a take recorded with Transcribe manually could be lost if Keep recorded audio was switched off during the recording. It's now transcribed when the recording stops.",
    ],
    highlights: [
      "Templates and Vocabulary have their own sections in Settings.",
      "Organisations can share templates and terms with their departments.",
      "Organisation rules for on-Mac processing, audio, usage counters and deletion.",
      "Configuration profiles for managed Macs.",
      "A Transcribe manually take is no longer lost when audio keeping is switched off.",
    ],
    issues: [],
  },
  {
    version: "0.76.1",
    date: "2026-11-17",
    title: "Housekeeping and security fixes",
    summary: "Updated dependencies, a few security fixes and a tidier codebase. Nothing changes in how you use Humla.",
    paragraphs: [
      "This release is mostly housekeeping. Humla's dependencies are updated across the board, which clears every known security advisory in them. One of those let pasted HTML run script inside the note editor. Humla's window also had more control over the recording helper than it needed, and that's gone now too.",
      "A couple of small things you might notice: Settings → About → Open in Finder works again, and the MCP server and webhook settings now link to the setup guides at humla.team/docs. If you use GitHub Copilot, Humla moves to a newer version of the Copilot CLI.",
      "Under the hood, the biggest file in the app is split into smaller pieces and type-checking runs on the new TypeScript compiler, which is several times faster. You won't see either directly, but they make the next changes quicker and safer to build.",
    ],
    highlights: [
      "Dependencies updated, with every known security advisory cleared.",
      "Open in Finder in Settings → About works again.",
      "Setup guides for MCP and webhooks are linked from Settings.",
      "Newer Copilot CLI.",
    ],
    issues: [
      { title: "Docs: a linkable MCP setup guide for Claude Code / Codex", reference: "#184", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/184" },
    ],
  },
  {
    version: "0.76.0",
    date: "2026-11-15",
    title: "Start recording from a link",
    summary: "Shortcuts, Raycast or a script can now start and stop a recording, and playback is louder.",
    paragraphs: [
      "Humla now answers three links: humla://record/start starts a recording in a new note, humla://record/start?name=Weekly%20sync names that note, and humla://record/stop stops it. Anything that can open a link can use them, like Apple Shortcuts, Raycast or a script, so a calendar automation can record your meetings without Humla knowing about your calendar. Every link tells you what it did in a notification, including when it couldn't do anything, for example because a recording is still being saved.",
      "Humla now asks for permission to show notifications, during setup and in Settings → Recording → Permissions, next to the microphone and screen. Before, the first notification could turn into macOS's permission question and get lost.",
      "Playback was much quieter than the recording itself. Recordings are now levelled for listening, and the player has a volume control that goes up to 400%, so older recordings can be turned up too. The audio Humla keeps for playback also takes about an eighth of the space it used to. Older recordings keep working as before.",
    ],
    highlights: [
      "Start and stop a recording from a humla:// link.",
      "Humla asks for notification permission.",
      "Louder playback, with a volume control up to 400%.",
      "Playback audio takes about an eighth of the space.",
    ],
    issues: [
      { title: "Deep links + Apple Shortcuts: humla://record/start", reference: "#91", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/91" },
      { title: "Actionable macOS notifications via UNUserNotificationCenter", reference: "#85", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/85" },
      { title: "Feature Request - Volume Slider", reference: "#234", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/234" },
      { title: "Store a take's playback audio as M4A instead of WAV", reference: "#226", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/226" },
    ],
  },
  {
    version: "0.75.0",
    date: "2026-11-10",
    title: "Share a note with chosen people",
    summary: "A note in a team workspace can now be shared with just the people who need it.",
    visual: "share",
    paragraphs: [
      "Until now a note in a team workspace was either shared with everyone or private to you. Now you can pick who gets it: click the chip under the title, add people from the workspace, and only they can open the note, its transcript and its recording. Everyone else in the workspace doesn't see it, and it doesn't show up when they chat with their notes.",
      "Only the person who wrote the note can change who has it. The people you add can read and edit it like any other note in the workspace, and they see who else has it. If you take someone off the list, the note is removed from their Mac the next time Humla syncs.",
      "Also in this release: a microphone with many inputs, like the Focusrite Vocaster Two, now records from its first input instead of silence, and Humla remembers whether you left the side panel open or closed.",
    ],
    highlights: [
      "Share a note with chosen people in your workspace.",
      "Only you decide who has your note.",
      "Multichannel microphones record from their first input.",
    ],
    issues: [
      { title: "Share a note with chosen people in a workspace", reference: "#232", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/232" },
      { title: "Silent microphone capture from Vocaster Two USB (14-channel input) on macOS", reference: "#231", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/231" },
    ],
  },
  {
    version: "0.74.0",
    date: "2026-11-01",
    title: "Start a team workspace from a link",
    summary: "Links on humla.team and in our emails now open Humla right where you create a team workspace.",
    paragraphs: [
      "When you click a link to start a team workspace, for example from humla.team or one of our emails, Humla now opens and goes straight to creating the workspace. That works whether Humla is already running or not. If you're still setting Humla up, it waits until you're done.",
    ],
    highlights: [
      "Links can open Humla straight to Create team workspace.",
      "Works whether Humla is open or not.",
    ],
    issues: [],
  },
  {
    version: "0.73.0",
    date: "2026-10-29",
    title: "Use any OpenAI-compatible API",
    summary: "Bring your own endpoint, like OpenRouter, for summaries, chat and transcription.",
    visual: "custom",
    paragraphs: [
      "Summaries, chat and transcription now have a Custom provider: any service that speaks the OpenAI API, such as OpenRouter, Together, DeepSeek or your company's own gateway. Pick Custom under Settings → Summary, Chat or Transcription, enter the base URL and, if the service needs one, an API key, then type the model you want. One endpoint serves all three, and each picks its own model.",
      "Humla uses the URL exactly as you type it, and when something's wrong the error shows the full address it tried. Test checks the service's model list and a short reply separately, since some services don't list their models at all. The key is kept in your Keychain.",
      "Transcription asks for word timings, so playback can highlight each word as it's spoken. A model that can't give them still transcribes, just without the highlighting. Chat on a custom endpoint searches your notes by keyword.",
    ],
    highlights: [
      "Pick Custom for summaries, chat or transcription.",
      "Works with OpenRouter and other OpenAI-compatible APIs.",
      "The API key is optional and stays in your Keychain.",
    ],
    issues: [
      { title: "Custom OpenAI-compatible provider: user-supplied base URL + API key", reference: "#173", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/173" },
    ],
  },
  {
    version: "0.72.1",
    date: "2026-10-29",
    title: "Humla opens on macOS Ventura and Sonoma again",
    summary: "Humla quit right after opening on Macs older than macOS Sequoia. This fixes it.",
    paragraphs: [
      "On macOS 13 Ventura and macOS 14 Sonoma, Humla quit as soon as it opened, with a “Humla quit unexpectedly” message. Part of the on-device transcription code needed something only macOS 15 Sequoia has. Humla now starts on macOS 13 and later again, and uses the newer feature only on Macs that have it.",
    ],
    highlights: [
      "Humla opens again on macOS 13 Ventura and macOS 14 Sonoma.",
    ],
    issues: [],
  },
  {
    version: "0.72.0",
    date: "2026-10-27",
    title: "Use your GitHub Copilot",
    summary: "Summaries and chat on the Copilot subscription you already have, no API key needed.",
    visual: "copilot",
    paragraphs: [
      "GitHub Copilot is now a provider for summaries, titles and chat over your notes. Pick it under Settings → Summary or Settings → Chat, sign in with GitHub by entering a short code, and choose a model. You get the models your Copilot plan includes, such as Claude and GPT, and the calls count against your Copilot plan instead of an API key.",
      "Humla reaches Copilot through GitHub's Copilot CLI. If it's already on your Mac, Humla finds it; if not, Settings downloads it for you (about 120 MB). Chat on Copilot searches your notes by keyword, as it does on Anthropic.",
      "Also fixed: chat on some newer OpenAI models, such as GPT-6.1 Sol, failed with an error about reasoning_effort. It works again.",
    ],
    highlights: [
      "Pick GitHub Copilot for summaries and chat.",
      "Sign in with GitHub, no API key to paste.",
      "Choose from the models your Copilot plan includes.",
    ],
    issues: [
      { title: "GitHub Copilot", reference: "#227", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/227" },
    ],
  },
  {
    version: "0.71.0",
    date: "2026-10-24",
    title: "Save a meeting’s audio",
    summary: "Save the recording behind a note as one audio file, wherever you want it.",
    visual: "audio",
    paragraphs: [
      "A note’s ⋯ menu now has Save audio…, right below Export…. It lists every recording on the note with its length, then saves them joined in order as one file, as M4A or WAV, wherever you pick. Use it to keep a meeting somewhere else, share it, or open it in another app.",
      "Humla only has audio to save when Keep recorded audio is on under Settings → Recording. If some of a note’s recordings aren’t stored on this Mac, the list marks them as missing and the file leaves them out.",
    ],
    highlights: [
      "Save a note’s audio from ⋯ → Save audio….",
      "Choose M4A or WAV.",
      "Every recording on the note is joined into one file, in order.",
    ],
    issues: [
      { title: "Button for save audio records from note", reference: "#224", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/224" },
    ],
  },
  {
    version: "0.70.0",
    date: "2026-10-20",
    title: "Date your notes",
    summary: "Change when a note happened, and imported recordings keep the day they were made.",
    visual: "date",
    paragraphs: [
      "Click the date under a note’s title to pick the day and time the meeting actually happened. The note moves to its place in your notes right away, and the change syncs to your other Macs and your team. Its title stays as it is.",
      "Imported recordings now get their date from the file. Humla reads the recording time that phones and Voice Memos save in the file, and otherwise uses the file’s own dates, so a recording from last spring no longer shows up as today’s meeting. Notes you imported before this update keep the import date, so set those by hand.",
    ],
    highlights: [
      "Click the date on a note to change it.",
      "Imported recordings are dated by when they were recorded.",
      "Notes can’t be dated in the future.",
    ],
    issues: [
      { title: "Feature request: edit old notes", reference: "#222", status: "Open", url: "https://github.com/michaelwilhelmsen/humla/issues/222" },
    ],
  },
  {
    version: "0.69.2",
    date: "2026-10-20",
    title: "Humla works in Claude Code again",
    summary: "The latest Claude Code connected to Humla but couldn’t see any of its tools. This fixes it.",
    paragraphs: [
      "If you search your notes from Claude Code, recent versions of Claude Code showed Humla as connected but found none of its tools, and reconnecting gave an error about missing fields. Claude Code now opens a connection a newer way, and Humla’s server didn’t handle it. 0.69.2 handles both the new way and the old one, so Claude Code, Codex and other clients can search and read your notes again.",
      "Once you’ve updated, run /mcp in Claude Code and reconnect humla.",
    ],
    highlights: [
      "Humla’s tools show up in Claude Code again.",
    ],
    issues: [],
  },
  {
    version: "0.69.1",
    date: "2026-10-18",
    title: "Humla opens again",
    summary: "Humla 0.69.0 closed right after opening if you use a team workspace. This fixes it.",
    paragraphs: [
      "If you use a team workspace, Humla 0.69.0 closed as soon as you opened it. That came from how the new sign-in code started up, and 0.69.1 fixes it. Two-factor authentication and everything else from 0.69.0 work as before.",
      "A Mac on 0.69.0 can’t update itself, since it closes before it gets the chance. Download 0.69.1 from the releases page and install it over the old one. Your notes and settings stay where they are.",
    ],
    highlights: [
      "Humla opens again for people in a team workspace.",
    ],
    issues: [],
  },
  {
    version: "0.69.0",
    date: "2026-10-18",
    title: "Two-factor authentication",
    summary: "Protect your Humla Cloud account with a code from your phone, and require it for a whole team.",
    visual: "two-factor",
    paragraphs: [
      "You can now turn on two-factor authentication for your Humla Cloud account. Signing in then asks for a 6-digit code from an authenticator app, like 1Password, Google Authenticator, Apple Passwords or Authy, as well as your password. Turn it on under Settings → Account. You get ten recovery codes when you do. Keep them somewhere safe: each one gets you in once if you lose your phone.",
      "Workspace owners and admins can require it of everyone in the workspace, from the workspace settings under Settings → Account, and see who already has it before they switch it on. Until a member sets it up, the workspace shows as locked in their switcher and nothing in it syncs to their Mac. Changes they made keep waiting, and sync once they have it.",
      "Humla also stays signed in now. It used to sign in again with your password every time it started. Now it keeps your session in your Mac’s Keychain and renews it, so a restart doesn’t ask for a code. If a session does end, Humla asks you to sign in again.",
    ],
    highlights: [
      "Turn on two-factor authentication under Settings → Account.",
      "Sign in with a code from your authenticator app, or a recovery code.",
      "Require two-factor authentication for a whole workspace.",
      "See which members have it before you require it.",
      "Humla stays signed in between restarts.",
    ],
    issues: [
      { title: "Two-factor authentication in the app: sign-in code, setup, workspace requirement", reference: "#221", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/221" },
    ],
  },
  {
    version: "0.68.1",
    date: "2026-10-16",
    title: "Summaries with GPT-6",
    summary: "Summaries work again when you pick a GPT-6 model.",
    paragraphs: [
      "If you chose one of OpenAI’s GPT-6 models for summaries, the summary failed with an error about temperature. Humla now handles GPT-6 the way it handles GPT-5. It stops sending the setting those models don’t accept, so summaries, chat and automatic titles all work with them.",
    ],
    highlights: [
      "Summaries work with GPT-6 models.",
      "Chat and automatic titles work with GPT-6 models too.",
    ],
    issues: [],
  },
  {
    version: "0.68.0",
    date: "2026-10-16",
    title: "Export to PDF",
    summary: "Save a note as a PDF, and plain text exports come out as clean text.",
    visual: "export",
    paragraphs: [
      "Export… in a note’s ⋯ menu now has a third format: PDF. You get a ready-to-share document with the title, the summary, the transcript and your notes in the sections you picked, set in Humla’s own typeface, with page numbers at the bottom. Headings, lists, tables and bold text from the summary carry over, and speaker names are in bold.",
      "Plain text exports are clean text now. They used to keep the summary’s Markdown, so you got lines full of ## and ** that only make sense in a Markdown editor. Now headings are plain lines, lists get proper bullets, and tables line up in columns. Markdown exports haven’t changed.",
    ],
    highlights: [
      "Export a note as a PDF with page numbers.",
      "Plain text exports no longer contain Markdown symbols.",
      "Lists, tables and headings stay readable in both formats.",
    ],
    issues: [
      { title: "Export utility: transcript + summary to files (Markdown, txt)", reference: "#18", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/18" },
    ],
  },
  {
    version: "0.67.1",
    date: "2026-10-16",
    title: "Moving a note to another workspace",
    summary: "Moving a note now takes you back to your list and tells you where it went.",
    paragraphs: [
      "When you moved the note you were reading to another workspace, Humla left you on it, even though it was no longer in the workspace you were in. Now you go back to the list you came from, and a short message says where the note went.",
      "A moved note also leaves its folder and client behind, since those belong to the old workspace. Before, it kept them and ended up in no folder at all in the new workspace, not even under No folder. You can file it again once it's there.",
    ],
    highlights: [
      "Moving a note to another workspace takes you back to your list.",
      "A message says which workspace the note moved to.",
      "A moved note drops its old folder and client, so you can file it again.",
    ],
    issues: [],
  },
  {
    version: "0.67.0",
    date: "2026-10-14",
    title: "Better auto-titles and webhook support",
    summary: "Titles that name the actual meeting, and a way to send a note to your own tools.",
    visual: "webhook",
    paragraphs: [
      "Humla now names a meeting after what most of it was about. Titles used to come from the first few minutes, and that’s usually small talk. Now Humla reads a sample from across the whole transcript, plus the summary when there is one. Regenerate title in a note’s ⋯ menu works the same way, and it’s greyed out until there’s something to read.",
      "You can now send a note to your own webhook, so a knowledge base, an agent or an automation like n8n or Zapier gets the meeting. Turn it on under Settings → General → Integrations, add the URL and any headers it needs, then choose Send to webhook… in a note’s ⋯ menu. Humla asks before every send and never sends anything on its own.",
      "The URL and headers stay in your Mac’s Keychain and aren’t synced. Each send is the whole note as JSON: your notes, the summary, the transcript with speaker names, and when it was recorded. Audio is never sent.",
      "Thanks to @jgontrum and @gYonder, whose pull requests started both of these.",
    ],
    highlights: [
      "Auto-titles read the whole meeting, not just its first minutes.",
      "Titles also use the summary when there is one.",
      "Send any note to your own webhook from the ⋯ menu.",
      "The webhook URL and headers stay in your Keychain.",
      "Audio is never sent to the webhook.",
    ],
    issues: [
      { title: "Generate note titles from the note's first paragraphs", reference: "#90", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/90" },
      { title: "Add opt-in note delivery via webhooks", reference: "#213", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/213" },
    ],
  },
  {
    version: "0.66.0",
    date: "2026-10-06",
    title: "Start quietly in the menu bar",
    summary: "Humla can now open when you log in, hidden in the menu bar and ready to record.",
    paragraphs: [
      "There’s a new Open at login setting under Settings → Recording. Turn it on and Humla starts with your Mac, straight into the menu bar, with no window and no Dock icon. Start a recording from the menu bar icon whenever a meeting begins.",
      "When you want the window, open Humla from Finder or Spotlight, or pick Open from the menu bar icon. Opening Humla yourself always shows the window as before; only the login launch stays hidden.",
      "If Humla is still running from the disk image or a Downloads copy macOS has moved aside, the setting asks you to move it to Applications first, since that copy won’t be there at your next login.",
    ],
    highlights: [
      "Open at login, hidden in the menu bar.",
      "No window or Dock icon until you ask for one.",
      "Finder, Spotlight or the menu bar’s Open bring the window back.",
    ],
    issues: [
      { title: "Feature Request: Start Humla Minimized / Hidden on macOS", reference: "#207", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/207" },
    ],
  },
  {
    version: "0.65.2",
    date: "2026-10-02",
    title: "Local chat answers again",
    summary: "Chat on local models no longer comes back empty, and your notes now have times in MCP.",
    paragraphs: [
      "If you chat with your notes through a local server like mlx_lm, some models came back with “returned an empty response”. The server was cutting replies off at a few hundred words, and models that think before they answer used all of that thinking. Humla now asks for a much higher limit, so the answer has room to arrive. Local summaries had the same cap and get the same fix. If a reply is still cut short, the message now says the model hit its output limit instead of calling it empty.",
      "Apps that read your notes over MCP now get the time of each note, not just the date, in your local time with its UTC offset. A note from just after midnight also stops showing up under the day before, and date filters follow your own midnight instead of UTC’s.",
    ],
    highlights: [
      "Local chat models get room to finish their answer.",
      "Local summaries no longer stop early on a server’s default limit.",
      "MCP shows each note’s local time and UTC offset.",
      "MCP date filters follow your local midnight.",
    ],
    issues: [
      { title: "I am unable to chat with my notes. Error - model returned an empty response", reference: "#210", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/210" },
      { title: "Feature Request: Expose the meeting start time (local time + timezone) via MCP", reference: "#208", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/208" },
    ],
  },
  {
    version: "0.65.1",
    date: "2026-09-27",
    title: "Nemotron 3 on macOS 27",
    summary: "The switch to Nemotron 3 now finishes on macOS 27 and on newer Macs.",
    paragraphs: [
      "On macOS 27, and on some newer Macs, switching to Nemotron 3 stopped right at the end with an error about an “output backing”. The download itself had finished. What failed was the last step, where Humla runs the model once to get it ready. This version moves to an updated build of the model that gets through that step.",
      "If you already use Nemotron 3, or a new install tried to set it up and couldn’t, Humla fetches the updated model in the background the first time you open this version: another 193 MB and a couple of minutes of setup, once. Until it’s ready, new recordings get their speaker labels from Community-1.",
      "If the switch from the home screen failed for you, try it again from the card there. And when setup does fail, the message now says which part went wrong, so a problem preparing the model no longer reads like a problem with your connection.",
      "It’s also harder to lose speaker labels now. If identifying speakers fails on one engine, Humla tries the other one straight away instead of leaving the transcript unlabelled. And after a macOS update, Humla gets Nemotron 3 ready again when it starts, so that setup never lands at the end of a meeting. If that fails, Settings says why and lets you try again.",
    ],
    highlights: [
      "The Nemotron 3 upgrade finishes on macOS 27 and on newer Macs.",
      "Existing Nemotron 3 installs update the model once, in the background.",
      "A failed setup says whether the download or the preparation went wrong.",
      "If one speaker engine fails, the other takes over, so the labels aren’t lost.",
      "After a macOS update, Nemotron 3 gets ready again at launch, not after a meeting.",
    ],
    issues: [
      { title: "Nemotron 3 upgrade fails with a CoreML output-backing error, reported as a download failure", reference: "#203", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/203" },
    ],
  },
  {
    version: "0.65.0",
    date: "2026-09-24",
    title: "Sharper speaker labels",
    summary: "Nemotron 3 tells up to eight voices apart, and call echo no longer adds any.",
    visual: "speakers",
    paragraphs: [
      "Humla now labels speakers with NVIDIA’s Nemotron 3, which tells up to eight voices apart and counts them itself. A meeting left on Auto used to come back as a single speaker whenever one person did most of the talking; now it doesn’t need the speaker count to get it right. It runs entirely on your Mac, on the Neural Engine.",
      "New installs get it straight away. If you’ve been using Humla already, nothing changes until you choose it: a card on the home screen offers the switch, a 193 MB download plus about two minutes of one-time setup. Community-1 stays in Settings, and takes over by itself for any note set to more than eight speakers.",
      "Calls played through your speakers come out better too. The mic hears the other side of the call a second time, as an echo, and Humla used to count that echo as extra people in the room. It’s now taken out before speakers are identified, and stopping after a long call finishes much sooner.",
    ],
    highlights: [
      "Nemotron 3 labels up to eight speakers and counts them itself.",
      "Switch from the home screen when it suits you; nothing changes until you do.",
      "Echo from calls on your speakers no longer shows up as extra voices.",
      "The retired Sortformer engine and its models are cleaned up.",
    ],
    issues: [
      { title: "Make Nemotron 3 the default diarization engine (replaces Sortformer)", reference: "#193", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/193" },
      { title: "Stop speaker echo from becoming extra voices on the mic", reference: "#196", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/196" },
      { title: "Speed up the echo pass and cut its memory on long takes", reference: "#200", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/200" },
    ],
  },
  {
    version: "0.64.0",
    date: "2026-09-21",
    title: "Keep a chat on one client",
    summary: "Pin a conversation to one client, or to one person’s speech.",
    paragraphs: [
      "Chat already lets you choose how much of your library a conversation can reach. Now you can also narrow it to a single client, or to the passages where one particular person was speaking. Set it once and every answer in that thread follows it — no need to repeat yourself each time you ask.",
      "Active filters sit just above the message box as small tags, so you can always see what a conversation is working from, and remove one with a single click.",
    ],
    highlights: [
      "Pin a conversation to one client.",
      "Narrow it to what one person said.",
      "See and clear active filters above the message box.",
    ],
    issues: [
      { title: "Chat: pin a conversation to one Client", reference: "#115", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/115" },
    ],
  },
  {
    version: "0.63.0",
    date: "2026-09-20",
    title: "Claude joins the lineup",
    summary: "Summaries and chat with Anthropic, using your own API key.",
    paragraphs: [
      "You can now pick Anthropic as the provider for AI summaries and for chat over your notes. Add your Claude API key once under Settings, choose a model, and summaries stream into the panel just as they do with OpenAI.",
      "Model pickers are live for both cloud providers: Humla asks the API for the models your key can use, so new releases show up without waiting for an app update. Chat on Anthropic searches your notes by keyword, since Claude has no embeddings endpoint.",
    ],
    highlights: [
      "Choose Anthropic for summaries, per note or as the default.",
      "Chat over your notes with Claude, tools and citations included.",
      "OpenAI and Anthropic model lists come straight from your account.",
    ],
    issues: [
      { title: "Anthropic API as a summary (and chat) provider", reference: "#183", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/183" },
    ],
  },
  {
    version: "0.62.0",
    date: "2026-09-15",
    title: "A home for what’s new",
    summary: "The latest from Humla, right on your home screen.",
    visual: "updates",
    paragraphs: [
      "Your home screen now shows the three latest releases, with the newest at the top. Open any entry for a closer look at the changes, illustrated with previews of the features.",
      "Related GitHub issues link directly to the work behind each release. Settings also gets a quieter look, with borderless panels, a sidebar that matches the app, and even padding.",
    ],
    highlights: [
      "Read detailed release notes without leaving Humla.",
      "Explore feature previews and related GitHub issues.",
      "Enjoy a cleaner, more consistent Settings panel.",
    ],
    issues: [],
  },
  {
    version: "0.61.0",
    issues: [],
    date: "2026-09-15",
    title: "Find the right note, faster",
    summary: "A little more order for a growing library.",
    visual: "filters",
    paragraphs: [
      "Your notes add up. Now you can narrow your library by what a note contains, which client it belongs to, and who created it — without remembering its title.",
      "The filter bar is available in All notes and inside folders. Combine filters to find exactly what you need, then clear them to see the full picture again.",
    ],
    highlights: [
      "Filter by notes, recordings, transcripts, or summaries.",
      "Narrow by client or, in a team workspace, by author.",
      "Find unfiled notes in All notes with the No folder filter.",
    ],
  },
  {
    version: "0.60.0",
    issues: [
      { title: "A note can be private inside a workspace", reference: "#191", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/191" },
    ],
    date: "2026-09-14",
    title: "A little space for private notes",
    summary: "Keep a note to yourself, even in a team workspace.",
    visual: "privacy",
    paragraphs: [
      "Some notes are just for you. You can now keep a note private inside a shared workspace, so personal thoughts and early drafts can live alongside your team’s work.",
      "The note’s author controls its visibility. Notes that only one person can access also skip the shared recording lock, keeping personal recording sessions straightforward.",
    ],
    highlights: [
      "Choose whether a workspace note is private or shared.",
      "Only the author can change a note’s visibility.",
      "Permanently deleting a note also removes its version history.",
    ],
  },
  {
    version: "0.59.0",
    issues: [
      { title: "Note cards show no live activity (recording / transcribing / summarizing)", reference: "#190", status: "Closed", url: "https://github.com/michaelwilhelmsen/humla/issues/190" },
    ],
    date: "2026-09-11",
    title: "Know what’s happening at a glance",
    summary: "Live activity, right on your note cards.",
    visual: "activity",
    paragraphs: [
      "You no longer need to open a note to see whether Humla is still working on it. Note cards now show activity as it happens, so you can keep browsing while a recording or processing step is underway.",
      "A recording card also shows elapsed capture time. Its timer follows the recording itself, so navigating away and coming back won’t reset the clock.",
    ],
    highlights: [
      "See active recording and processing states on note cards.",
      "Follow elapsed recording time from your library.",
      "Return from an unfiled note directly to All notes.",
    ],
  },
];

export const latestReleases = [...releases]
  .sort((a, b) => b.date.localeCompare(a.date) || b.version.localeCompare(a.version, undefined, { numeric: true }))
  .slice(0, 3);
