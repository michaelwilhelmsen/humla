use crate::interface_language::Locale;


/// An error whose text has nothing spliced in. Every variant names all three
/// languages, so a missing translation doesn't compile.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ErrorText {
    // Export and saved audio
    NoAudioStored,
    OrgForbidsSavingAudio,
    // The capture slot
    StopInProgress,
    AlreadyRecording,
    AlreadyRecordingOrImporting,
    NotRecording,
    NoteBeingTranscribed,
    NoteIsRecording,
    AlreadyTranscribing,
    RecordingProducedNoText,
    RecordingStoppedUnexpectedly,
    MeetingPromptExpired,
    CalendarNotAnswering,
    // Setup a recording needs
    MicPermissionRequired,
    SystemAudioNotAllowed,
    ScreenRecordingNotGranted,
    LocalWhisperModelMissing,
    // What the capture sidecar reports; a lead takes ": <the system's words>"
    MicDidntStart,
    MicDidntRestartAfterPause,
    MicStoppedOnDeviceChange,
    MicNotResumedOnNewDevice,
    SystemAudioDidntRecord,
    SystemAudioLostOnOutputChange,
    SystemAudioRecordingDidntStart,
    SystemAudioRecordingStopped,
    SystemAudioNeedsDisplay,
    RecordingPartNotSaved,
    RecordingNotSavedToDisk,
    AudioFileNotOpened,
    AudioFileFormatUnsupported,
    AudioFileNotReadToEnd,
    AudioFileNotConverted,
    CustomEndpointNoBaseUrlForTranscription,
    CustomEndpointNoTranscriptionModel,
    DiarizeModelMissing,
    DiarizeModelMissingUnlabelled,
    // Diarization
    NoSavedAudio,
    NoChunkTimings,
    FullAudioMissing,
    NoDistinctSpeakers,
    RemoteDiarizationUnavailable,
    NoDistinctSpeakersBySource,
    // Notes
    InvalidDate,
    FutureDate,
    PersonalAlreadyPrivate,
    OnlyAuthorSetsVisibility,
    NoteDeleted,
    NoAudioSweepAsked,
    NoteBusyForClean,
    ParagraphGone,
    ParagraphEmpty,
    NothingToTitle,
    FolderNameEmpty,
    ClientNameEmpty,
    PromptNameEmpty,
    WorkspaceNameEmpty,
    ConversationNameEmpty,
    ShortcutNeedsModifier,
    ShortcutInvalid,
    // Webhook
    InvalidWebhookUrl,
    WebhookScheme,
    WebhookCredentialsInUrl,
    WebhookHeaderName,
    WebhookManagedHeaders,
    WebhookHeaderValue,
    WebhookHeadersUnique,
    RestoreBeforeSending,
    WebhookEncode,
    WebhookConnection,
    WebhookTimedOut,
    WebhookUnreachable,
    // Providers
    NoApiKeyStored,
    CustomEndpointNoBaseUrl,
    CustomEndpointNoModel,
    CustomEndpointWantsKey,
    CustomEndpointRefusedKey,
    CustomEndpointNotFound,
    CustomEndpointRateLimited,
    NoModelNoCompletion,
    AnthropicKeyRejected,
    AnthropicRateLimited,
    AnthropicOverloaded,
    CopilotSignedOut,
    CopilotCliMissing,
    CopilotTooSlow,
    CopilotEmptyAnswer,
    CopilotUnreadableMessage,
    GitHubAnswerUnreadable,
    GitHubNoAccountName,
    GitHubRefusedSignIn,
    GitHubTokenNotAccepted,
    // Chat
    NoChatModel,
    OpenAiChatKeyMissing,
    AnthropicChatKeyMissing,
    NothingToSend,
    ConversationTooLong,
    ConversationGone,
    FolderScopeUnavailable,
    AllNotesScopeOnly,
    SessionNotThisNote,
    SessionNotThisFolder,
    SessionNotLibraryWide,
    FolderChatPinned,
    LibraryChatPinned,
    AuthorFilterNeedsWorkspace,
    NoOpenAiKeyForChat,
    NoWorkspaceForTeamChat,
    TeamChatSubscriptionLapsed,
    TeamChatQuotaExhausted,
    NotAMember,
    TeamChatNotActivated,
    TeamChatKeyRejected,
    TeamChatProviderQuota,
    TeamChatTemporarilyUnavailable,
    TeamChatUnavailable,
    TeamChatFailed,
    TeamChatNeedsNewerServer,
    ChatKeyRejected,
    ChatKeyValidationUnreachable,
    ChatKeyValidationFailed,
    ChatKeyServerUnconfigured,
    ChatKeyOwnerOnly,
    SignInAgain,
    ChatKeyMalformed,
    ChatKeySaveFailed,
    // Cloud and two-factor authentication
    SessionEnded,
    NotSignedIn,
    CloudNotConfigured,
    EmailAndPasswordRequired,
    WorkspaceRequiresTwoFactor,
    InviteRequired,
    CopilotUnavailableOnThisMac,
    NoTranscriptReturned,
    TeamChatNoConversationId,
    DepartmentRequiresTwoFactor,
    InviteGone,
    InviteNoDepartment,
    TooManyWrongCodesLater,
    TwoFactorUnsupported,
    EnterAuthenticatorCode,
    ServerSentNoSession,
    NewAccountAskedForCode,
    SignInExpiredMicrosoft,
    SignInExpiredPassword,
    NotRecoveryCodes,
    RecoveryCodesTxt,
    MicrosoftUnavailable,
    ServerUnreachable,
    MicrosoftDidNotFinish,
    MicrosoftCancelled,
    MicrosoftTimedOut,
    MicrosoftTenantNotEnabled,
    MicrosoftAccountUnsupported,
    MicrosoftNoAnswer,
    ServerCouldNotFinishSignIn,
    BrowserNotOpened,
    NoCheckoutUrl,
    NoPortalUrl,
    // Organisation admins
    NotAnOrganisationTemplate,
    NotAnOrganisation,
    ChooseADepartment,
    NameTheTemplate,
    TemplateDeleted,
    TemplateChangedMeanwhile,
    OfflineTryAgain,
    OrgTemplateAdminOnly,
}

impl ErrorText {
    /// Whether the fix is in Settings, as the text says.
    pub fn fixed_in_settings(self) -> bool {
        matches!(
            self,
            ErrorText::MicPermissionRequired
                | ErrorText::SystemAudioNotAllowed
                | ErrorText::ScreenRecordingNotGranted
                | ErrorText::LocalWhisperModelMissing
                | ErrorText::CustomEndpointNoBaseUrlForTranscription
                | ErrorText::CustomEndpointNoTranscriptionModel
                | ErrorText::DiarizeModelMissing
                | ErrorText::DiarizeModelMissingUnlabelled
                | ErrorText::NoSavedAudio
                | ErrorText::NoChunkTimings
                | ErrorText::CustomEndpointNoBaseUrl
                | ErrorText::CustomEndpointNoModel
                | ErrorText::CustomEndpointWantsKey
                | ErrorText::CustomEndpointRefusedKey
                | ErrorText::CustomEndpointNotFound
                | ErrorText::AnthropicKeyRejected
                | ErrorText::CopilotSignedOut
                | ErrorText::CopilotCliMissing
                | ErrorText::NoChatModel
                | ErrorText::OpenAiChatKeyMissing
                | ErrorText::AnthropicChatKeyMissing
                | ErrorText::NoOpenAiKeyForChat
                | ErrorText::WorkspaceRequiresTwoFactor
                | ErrorText::DepartmentRequiresTwoFactor
                | ErrorText::NewAccountAskedForCode
        )
    }

    /// The text as a command returns it; see [`super::for_command`].
    pub fn for_command(self, locale: Locale) -> String {
        super::for_command(self.get(locale).to_string(), self.fixed_in_settings())
    }

    pub fn get(self, locale: Locale) -> &'static str {
        let [en, nb, zh] = match self {
            ErrorText::NoAudioStored => [
                "This note has no audio stored on this device.",
                "Dette notatet har ikke lyd lagret på denne enheten.",
                "此笔记在这台设备上没有存储音频。",
            ],
            ErrorText::OrgForbidsSavingAudio => [
                "Your organisation doesn't allow saving audio.",
                "Organisasjonen din tillater ikke at lyd lagres.",
                "你的组织不允许保存音频。",
            ],
            ErrorText::StopInProgress => [
                "Finishing the previous recording — try again in a moment.",
                "Forrige opptak gjøres ferdig – prøv igjen om et øyeblikk.",
                "正在完成上一个录音，请稍后再试。",
            ],
            ErrorText::AlreadyRecording => [
                "Humla is already recording.",
                "Humla tar allerede opp.",
                "Humla 已在录音。",
            ],
            ErrorText::AlreadyRecordingOrImporting => [
                "Humla is already recording or importing.",
                "Humla tar allerede opp eller importerer.",
                "Humla 已在录音或导入。",
            ],
            ErrorText::NotRecording => [
                "Nothing is being recorded.",
                "Ingen opptak pågår.",
                "当前没有在录音。",
            ],
            ErrorText::NoteBeingTranscribed => [
                "This note is being transcribed — wait for that to finish before recording it again.",
                "Dette notatet transkriberes – vent til det er ferdig før du tar det opp igjen.",
                "此笔记正在转录，请等转录完成后再录音。",
            ],
            ErrorText::NoteIsRecording => [
                "This note is recording — stop the recording first.",
                "Dette notatet tas opp – stopp opptaket først.",
                "此笔记正在录音，请先停止录音。",
            ],
            ErrorText::AlreadyTranscribing => [
                "Already transcribing this note.",
                "Dette notatet transkriberes allerede.",
                "已在转录此笔记。",
            ],
            ErrorText::RecordingProducedNoText => [
                "The recording produced no text.",
                "Opptaket ga ingen tekst.",
                "该录音没有生成任何文字。",
            ],
            ErrorText::RecordingStoppedUnexpectedly => [
                "Recording stopped unexpectedly. Try again.",
                "Opptaket stoppet uventet. Prøv igjen.",
                "录音意外停止。请重试。",
            ],
            ErrorText::MeetingPromptExpired => [
                "The meeting prompt has expired.",
                "Møtevarselet har utløpt.",
                "会议提醒已过期。",
            ],
            ErrorText::CalendarNotAnswering => [
                "The calendar didn't answer. Try again in a moment.",
                "Kalenderen svarte ikke. Prøv igjen om et øyeblikk.",
                "日历没有响应，请稍后再试。",
            ],
            ErrorText::MicPermissionRequired => [
                "Humla needs permission to use the microphone. Grant it in Settings → Recording → Permissions.",
                "Humla trenger tillatelse til å bruke mikrofonen. Gi den i Innstillinger → Opptak → Tillatelser.",
                "Humla 需要麦克风权限。请在“设置”→“录音”→“权限”中授予。",
            ],
            ErrorText::SystemAudioNotAllowed => [
                "System audio not allowed — only your microphone will be captured. Allow it in Settings → Recording → Permissions for the full meeting transcript.",
                "Systemlyd er ikke tillatt – bare mikrofonen din blir tatt opp. Tillat det i Innstillinger → Opptak → Tillatelser for å få med hele møtet i transkripsjonen.",
                "未允许录制系统音频，只会录制你的麦克风。请在“设置”→“录音”→“权限”中允许，以获得完整的会议转录。",
            ],
            ErrorText::ScreenRecordingNotGranted => [
                "Screen Recording not granted — only your microphone will be captured. Grant it in Settings → Recording → Permissions and restart for the full meeting transcript.",
                "Skjermopptak er ikke tillatt – bare mikrofonen din blir tatt opp. Gi tillatelsen i Innstillinger → Opptak → Tillatelser og start på nytt for å få med hele møtet i transkripsjonen.",
                "未授予屏幕录制权限，只会录制你的麦克风。请在“设置”→“录音”→“权限”中授予并重新启动，以获得完整的会议转录。",
            ],
            ErrorText::MicDidntStart => ["The microphone couldn't start", "Mikrofonen kunne ikke starte", "麦克风无法启动"],
            ErrorText::MicDidntRestartAfterPause => [
                "The microphone couldn't start again after the pause",
                "Mikrofonen kunne ikke starte igjen etter pausen",
                "暂停后麦克风无法重新启动",
            ],
            ErrorText::MicStoppedOnDeviceChange => [
                "The microphone stopped when the audio device changed and couldn't start again",
                "Mikrofonen stoppet da lydenheten ble byttet, og kunne ikke starte igjen",
                "音频设备更换后麦克风停止，且无法重新启动",
            ],
            ErrorText::MicNotResumedOnNewDevice => [
                "The audio device changed and the new microphone can't be used, so your microphone is no longer recorded.",
                "Lydenheten ble byttet, og den nye mikrofonen kan ikke brukes, så mikrofonen din tas ikke lenger opp.",
                "音频设备已更换，但新麦克风无法使用，因此不再录制你的麦克风。",
            ],
            ErrorText::SystemAudioDidntRecord => ["System audio couldn't be recorded", "Systemlyden kunne ikke tas opp", "无法录制系统音频"],
            ErrorText::SystemAudioLostOnOutputChange => [
                "System audio couldn't be recorded again after the audio output changed",
                "Systemlyden kunne ikke tas opp igjen etter at lydutgangen ble byttet",
                "音频输出更换后无法再次录制系统音频",
            ],
            ErrorText::SystemAudioRecordingDidntStart => [
                "Recording system audio couldn't start",
                "Opptaket av systemlyd kunne ikke starte",
                "系统音频录制无法启动",
            ],
            ErrorText::SystemAudioRecordingStopped => ["Recording system audio stopped", "Opptaket av systemlyd stoppet", "系统音频录制已停止"],
            ErrorText::SystemAudioNeedsDisplay => [
                "System audio can't be recorded without a display.",
                "Systemlyd kan ikke tas opp uten en skjerm.",
                "没有显示器，无法录制系统音频。",
            ],
            ErrorText::RecordingPartNotSaved => [
                "Part of the recording couldn't be saved for transcription",
                "En del av opptaket kunne ikke lagres for transkripsjon",
                "部分录音无法保存以供转录",
            ],
            ErrorText::RecordingNotSavedToDisk => [
                "The recording couldn't be saved to disk",
                "Opptaket kunne ikke lagres på disken",
                "录音无法保存到磁盘",
            ],
            ErrorText::AudioFileNotOpened => ["The audio file couldn't be opened", "Lydfilen kunne ikke åpnes", "无法打开音频文件"],
            ErrorText::AudioFileFormatUnsupported => [
                "This audio file's format can't be imported",
                "Formatet til denne lydfilen kan ikke importeres",
                "无法导入此音频文件的格式",
            ],
            ErrorText::AudioFileNotReadToEnd => [
                "The audio file couldn't be read to the end",
                "Lydfilen kunne ikke leses helt",
                "无法完整读取音频文件",
            ],
            ErrorText::AudioFileNotConverted => ["The audio file couldn't be converted", "Lydfilen kunne ikke konverteres", "无法转换音频文件"],
            ErrorText::LocalWhisperModelMissing => [
                "The on-device Whisper model isn't downloaded. Download it in Settings → Transcription.",
                "Whisper-modellen på enheten er ikke lastet ned. Last den ned i Innstillinger → Transkripsjon.",
                "本机 Whisper 模型尚未下载。请在“设置”→“转录”中下载。",
            ],
            ErrorText::CustomEndpointNoBaseUrlForTranscription => [
                "The custom endpoint has no base URL. Add one in Settings → Transcription.",
                "Det egne endepunktet har ingen basis-URL. Legg inn en i Innstillinger → Transkripsjon.",
                "自定义端点没有基础 URL。请在“设置”→“转录”中添加。",
            ],
            ErrorText::CustomEndpointNoTranscriptionModel => [
                "No transcription model is set for the custom endpoint. Type one in Settings → Transcription.",
                "Ingen transkripsjonsmodell er valgt for det egne endepunktet. Skriv inn en i Innstillinger → Transkripsjon.",
                "自定义端点未设置转录模型。请在“设置”→“转录”中输入。",
            ],
            ErrorText::DiarizeModelMissing => [
                "The speaker model isn't downloaded. Download it in Settings → Transcription → Speaker labels, then try again.",
                "Talermodellen er ikke lastet ned. Last den ned i Innstillinger → Transkripsjon → Talermerking, og prøv igjen.",
                "说话人模型尚未下载。请在“设置”→“转录”→“说话人标签”中下载，然后重试。",
            ],
            ErrorText::DiarizeModelMissingUnlabelled => [
                "The speaker model isn't downloaded, so the transcript was saved without speaker labels. Download it in Settings → Transcription → Speaker labels.",
                "Talermodellen er ikke lastet ned, så transkripsjonen ble lagret uten talermerking. Last den ned i Innstillinger → Transkripsjon → Talermerking.",
                "说话人模型尚未下载，因此转录已保存但没有说话人标签。请在“设置”→“转录”→“说话人标签”中下载。",
            ],
            ErrorText::NoSavedAudio => [
                "No saved audio for this note. Turn on Keep recorded audio in Settings → Recording before recording, then try again on a new recording.",
                "Dette notatet har ingen lagret lyd. Slå på «Behold lydopptak» i Innstillinger → Opptak før du tar opp, og prøv igjen på et nytt opptak.",
                "此笔记没有保存的音频。请先在“设置”→“录音”中打开“保留录音”再录音，然后在新录音上重试。",
            ],
            ErrorText::NoChunkTimings => [
                "No saved chunk timings for this note. Re-diarize needs them to realign speaker labels against the transcript, and they're only written for recordings made with Keep recorded audio on (Settings → Recording). Make a new recording with it on, then try again.",
                "Dette notatet har ingen lagrede tidspunkter for lydbitene. Ny taleridentifisering trenger dem for å plassere talermerkene i transkripsjonen, og de lagres bare for opptak gjort med «Behold lydopptak» på (Innstillinger → Opptak). Ta et nytt opptak med det på, og prøv igjen.",
                "此笔记没有保存的音频片段时间。重新识别说话人需要它们来将说话人标签与转录重新对齐，而只有在打开“保留录音”（“设置”→“录音”）时录制的录音才会保存它们。请在打开该选项后重新录音，然后重试。",
            ],
            ErrorText::FullAudioMissing => [
                "Speakers couldn't be told apart: the recording didn't save its full audio file. All speech is under \"Speaker 1\".",
                "Talerne kunne ikke skilles fra hverandre: opptaket lagret ikke hele lydfilen. All tale står under «Speaker 1».",
                "无法区分说话人：录音没有保存完整的音频文件。所有发言都归在“Speaker 1”下。",
            ],
            ErrorText::NoDistinctSpeakers => [
                "No distinct speakers were found. All speech is under \"Speaker 1\".",
                "Fant ingen ulike talere. All tale står under «Speaker 1».",
                "未找到不同的说话人。所有发言都归在“Speaker 1”下。",
            ],
            ErrorText::RemoteDiarizationUnavailable => [
                "Speakers on the far side couldn't be told apart, so their speech is under one speaker.",
                "Talerne på den andre siden kunne ikke skilles fra hverandre, så talen deres står under én taler.",
                "无法区分对方的说话人，因此他们的发言都归在同一个说话人下。",
            ],
            ErrorText::NoDistinctSpeakersBySource => [
                "No distinct speakers were found, so speech is grouped by microphone and system audio.",
                "Fant ingen ulike talere, så talen er gruppert etter mikrofon og systemlyd.",
                "未找到不同的说话人，因此发言按麦克风和系统音频分组。",
            ],
            ErrorText::InvalidDate => [
                "That isn't a valid date.",
                "Det er ikke en gyldig dato.",
                "这不是有效的日期。",
            ],
            ErrorText::FutureDate => [
                "A note can't be dated in the future.",
                "Et notat kan ikke ha en dato fram i tid.",
                "笔记的日期不能晚于现在。",
            ],
            ErrorText::PersonalAlreadyPrivate => [
                "A note outside a workspace is already private.",
                "Et notat utenfor et arbeidsområde er allerede privat.",
                "不在工作区中的笔记本身就是私密的。",
            ],
            ErrorText::OnlyAuthorSetsVisibility => [
                "Only the note's author can change who can read it.",
                "Bare den som skrev notatet, kan endre hvem som kan lese det.",
                "只有笔记的作者才能更改谁可以阅读它。",
            ],
            ErrorText::NoteDeleted => [
                "This note has been deleted.",
                "Dette notatet er slettet.",
                "此笔记已被删除。",
            ],
            ErrorText::NoAudioSweepAsked => [
                "No organisation asks for stored audio to be deleted.",
                "Ingen organisasjon ber om at lagret lyd slettes.",
                "没有组织要求删除已存储的音频。",
            ],
            ErrorText::NoteBusyForClean => [
                "This note is being recorded or transcribed. Clean runs when it's done.",
                "Dette notatet tas opp eller transkriberes. Renskrivingen kjører når det er ferdig.",
                "此笔记正在录音或转录。完成后会进行整理。",
            ],
            ErrorText::ParagraphGone => [
                "This paragraph is gone: the transcript was cleaned again.",
                "Dette avsnittet finnes ikke lenger: transkripsjonen ble renskrevet på nytt.",
                "此段落已不存在：转录已重新整理。",
            ],
            ErrorText::ParagraphEmpty => [
                "A paragraph can't be empty.",
                "Et avsnitt kan ikke være tomt.",
                "段落不能为空。",
            ],
            ErrorText::NothingToTitle => [
                "This note has nothing to title yet. Type some notes or record first.",
                "Notatet har ingenting å lage tittel av ennå. Skriv noen notater eller ta opp først.",
                "此笔记还没有可用来生成标题的内容。请先记些笔记或录音。",
            ],
            ErrorText::FolderNameEmpty => [
                "A folder needs a name.",
                "En mappe må ha et navn.",
                "文件夹需要名称。",
            ],
            ErrorText::ClientNameEmpty => [
                "A client needs a name.",
                "En kunde må ha et navn.",
                "客户需要名称。",
            ],
            ErrorText::PromptNameEmpty => [
                "A template needs a name.",
                "En mal må ha et navn.",
                "模板需要名称。",
            ],
            ErrorText::WorkspaceNameEmpty => [
                "A workspace needs a name.",
                "Et arbeidsområde må ha et navn.",
                "工作区需要名称。",
            ],
            ErrorText::ConversationNameEmpty => [
                "A conversation needs a name.",
                "En samtale må ha et navn.",
                "对话需要名称。",
            ],
            ErrorText::ShortcutNeedsModifier => [
                "A global shortcut needs ⌘, ⌃ or ⌥ — otherwise it would swallow that key in every app.",
                "En global snarvei må ha ⌘, ⌃ eller ⌥ – ellers ville den slukt tasten i alle apper.",
                "全局快捷键需要包含 ⌘、⌃ 或 ⌥，否则会在所有 App 中占用该按键。",
            ],
            ErrorText::ShortcutInvalid => [
                "That isn't a valid shortcut.",
                "Det er ikke en gyldig snarvei.",
                "这不是有效的快捷键。",
            ],
            ErrorText::InvalidWebhookUrl => [
                "Enter a valid webhook URL.",
                "Skriv inn en gyldig webhook-URL.",
                "请输入有效的 Webhook URL。",
            ],
            ErrorText::WebhookScheme => [
                "Webhook URL must start with https:// or http://.",
                "Webhook-URL-en må begynne med https:// eller http://.",
                "Webhook URL 必须以 https:// 或 http:// 开头。",
            ],
            ErrorText::WebhookCredentialsInUrl => [
                "Use headers for authentication and remove any URL fragment.",
                "Bruk headere til autentisering, og fjern eventuelle URL-fragmenter.",
                "请使用标头进行身份验证，并移除 URL 片段。",
            ],
            ErrorText::WebhookHeaderName => [
                "Each header needs a valid name.",
                "Hver header må ha et gyldig navn.",
                "每个标头都需要有效的名称。",
            ],
            ErrorText::WebhookManagedHeaders => [
                "Host, content type and transport headers are managed by Humla.",
                "Humla styrer host-, innholdstype- og transportheaderne.",
                "Host、内容类型和传输标头由 Humla 管理。",
            ],
            ErrorText::WebhookHeaderValue => [
                "Header values cannot contain line breaks or invalid characters.",
                "Headerverdier kan ikke inneholde linjeskift eller ugyldige tegn.",
                "标头值不能包含换行符或无效字符。",
            ],
            ErrorText::WebhookHeadersUnique => [
                "Header names must be unique (ignoring capitalization).",
                "Headernavn må være unike (uavhengig av store og små bokstaver).",
                "标头名称必须唯一（不区分大小写）。",
            ],
            ErrorText::RestoreBeforeSending => [
                "Restore this note before sending it.",
                "Gjenopprett notatet før du sender det.",
                "请先恢复此笔记再发送。",
            ],
            ErrorText::WebhookEncode => [
                "Could not encode the webhook JSON.",
                "Kunne ikke lage JSON-en til webhooken.",
                "无法编码 Webhook JSON。",
            ],
            ErrorText::WebhookConnection => [
                "Could not create the webhook connection.",
                "Kunne ikke opprette forbindelsen til webhooken.",
                "无法创建 Webhook 连接。",
            ],
            ErrorText::WebhookTimedOut => [
                "The webhook timed out. It may still have received the note, so check the receiver before sending again.",
                "Webhooken svarte ikke i tide. Den kan likevel ha mottatt notatet, så sjekk mottakeren før du sender igjen.",
                "Webhook 超时。它可能仍已收到笔记，请先检查接收方再重新发送。",
            ],
            ErrorText::WebhookUnreachable => [
                "Could not reach the webhook. Check its URL and your connection. It may still have received the note.",
                "Fikk ikke kontakt med webhooken. Sjekk URL-en og tilkoblingen din. Den kan likevel ha mottatt notatet.",
                "无法连接到 Webhook。请检查其 URL 和你的网络连接。它可能仍已收到笔记。",
            ],
            ErrorText::NoApiKeyStored => [
                "No API key is stored.",
                "Ingen API-nøkkel er lagret.",
                "未存储 API 密钥。",
            ],
            ErrorText::CustomEndpointNoBaseUrl => [
                "The custom endpoint has no base URL — add one in Settings.",
                "Det egne endepunktet har ingen basis-URL – legg inn en i Innstillinger.",
                "自定义端点没有基础 URL，请在设置中添加。",
            ],
            ErrorText::CustomEndpointNoModel => [
                "No model is set for the custom endpoint — type one in Settings.",
                "Ingen modell er valgt for det egne endepunktet – skriv inn en i Innstillinger.",
                "自定义端点未设置模型，请在设置中输入。",
            ],
            ErrorText::CustomEndpointWantsKey => [
                "The endpoint wants an API key, and no API key is saved — add one in Settings.",
                "Endepunktet vil ha en API-nøkkel, og ingen er lagret – legg inn en i Innstillinger.",
                "该端点需要 API 密钥，但尚未保存，请在设置中添加。",
            ],
            ErrorText::CustomEndpointRefusedKey => [
                "The endpoint refused the API key — check the key in Settings.",
                "Endepunktet avviste API-nøkkelen – sjekk nøkkelen i Innstillinger.",
                "该端点拒绝了 API 密钥，请在设置中检查密钥。",
            ],
            ErrorText::CustomEndpointNotFound => [
                "Nothing answers at that address, or it doesn't know the model — check the base URL and model in Settings.",
                "Ingenting svarer på den adressen, eller den kjenner ikke modellen – sjekk basis-URL-en og modellen i Innstillinger.",
                "该地址没有响应，或不认识该模型，请在设置中检查基础 URL 和模型。",
            ],
            ErrorText::CustomEndpointRateLimited => [
                "The endpoint is rate limiting or out of quota — try again later.",
                "Endepunktet begrenser forespørslene eller har brukt opp kvoten – prøv igjen senere.",
                "该端点正在限流或配额已用完，请稍后再试。",
            ],
            ErrorText::NoModelNoCompletion => [
                "No model is set, so no completion was asked for.",
                "Ingen modell er valgt, så det ble ikke bedt om noe svar.",
                "未设置模型，因此没有请求补全。",
            ],
            ErrorText::AnthropicKeyRejected => [
                "Anthropic rejected the API key — check it in Settings.",
                "Anthropic avviste API-nøkkelen – sjekk den i Innstillinger.",
                "Anthropic 拒绝了 API 密钥，请在设置中检查。",
            ],
            ErrorText::AnthropicRateLimited => [
                "Anthropic rate limit hit — wait a moment and try again.",
                "Anthropic begrenser forespørslene – vent litt og prøv igjen.",
                "已达到 Anthropic 的速率限制，请稍等片刻再试。",
            ],
            ErrorText::AnthropicOverloaded => [
                "Anthropic is overloaded right now — try again shortly.",
                "Anthropic er overbelastet akkurat nå – prøv igjen om litt.",
                "Anthropic 目前负载过高，请稍后再试。",
            ],
            ErrorText::CopilotSignedOut => [
                "GitHub Copilot is signed out. Sign in in Settings.",
                "GitHub Copilot er logget ut. Logg inn i Innstillinger.",
                "GitHub Copilot 已退出登录。请在设置中登录。",
            ],
            ErrorText::CopilotCliMissing => [
                "The Copilot CLI isn't installed. Download it in Settings.",
                "Copilot CLI er ikke installert. Last den ned i Innstillinger.",
                "尚未安装 Copilot CLI。请在设置中下载。",
            ],
            ErrorText::CopilotUnreadableMessage => [
                "Copilot sent a message Humla can't read.",
                "Copilot sendte en melding Humla ikke kan lese.",
                "Copilot 发送了 Humla 无法读取的消息。",
            ],
            ErrorText::GitHubAnswerUnreadable => [
                "GitHub sent an answer Humla can't read.",
                "GitHub sendte et svar Humla ikke kan lese.",
                "GitHub 返回了 Humla 无法读取的响应。",
            ],
            ErrorText::GitHubNoAccountName => [
                "GitHub sent no account name.",
                "GitHub sendte ikke noe kontonavn.",
                "GitHub 没有返回账户名。",
            ],
            ErrorText::GitHubRefusedSignIn => [
                "GitHub refused to start the sign-in.",
                "GitHub nektet å starte innloggingen.",
                "GitHub 拒绝开始登录。",
            ],
            ErrorText::GitHubTokenNotAccepted => [
                "GitHub didn't accept the new token.",
                "GitHub godtok ikke det nye tokenet.",
                "GitHub 不接受新的令牌。",
            ],
            ErrorText::CopilotTooSlow => [
                "Copilot took too long to answer.",
                "Copilot brukte for lang tid på å svare.",
                "Copilot 响应时间过长。",
            ],
            ErrorText::CopilotEmptyAnswer => [
                "Copilot returned an empty answer.",
                "Copilot ga et tomt svar.",
                "Copilot 返回了空回答。",
            ],
            ErrorText::NoChatModel => [
                "No chat model configured — pick one in Settings → Chat.",
                "Ingen chatmodell er valgt – velg en i Innstillinger → Chat.",
                "尚未配置聊天模型，请在“设置”→“聊天”中选择。",
            ],
            ErrorText::OpenAiChatKeyMissing => [
                "OpenAI API key not set — add one in Settings → Chat.",
                "API-nøkkel for OpenAI er ikke lagt inn – legg inn en i Innstillinger → Chat.",
                "尚未设置 OpenAI API 密钥，请在“设置”→“聊天”中添加。",
            ],
            ErrorText::AnthropicChatKeyMissing => [
                "Anthropic API key not set — add one in Settings → Chat.",
                "API-nøkkel for Anthropic er ikke lagt inn – legg inn en i Innstillinger → Chat.",
                "尚未设置 Anthropic API 密钥，请在“设置”→“聊天”中添加。",
            ],
            ErrorText::NothingToSend => [
                "Nothing to send — the conversation has no content.",
                "Ingenting å sende – samtalen er tom.",
                "没有可发送的内容：对话为空。",
            ],
            ErrorText::ConversationTooLong => [
                "This conversation is too long — start a new one.",
                "Denne samtalen er for lang – start en ny.",
                "此对话过长，请开始新的对话。",
            ],
            ErrorText::ConversationGone => [
                "That conversation no longer exists.",
                "Den samtalen finnes ikke lenger.",
                "该对话已不存在。",
            ],
            ErrorText::FolderScopeUnavailable => [
                "This note isn't in a folder, so \"Folder\" scope isn't available.",
                "Dette notatet ligger ikke i en mappe, så «Mappe» kan ikke velges.",
                "此笔记不在文件夹中，因此无法使用“文件夹”范围。",
            ],
            ErrorText::AllNotesScopeOnly => [
                "This conversation has no anchor note, so only \"All notes\" scope applies.",
                "Denne samtalen hører ikke til et notat, så bare «Alle notater» gjelder.",
                "此对话没有关联的笔记，因此只能使用“所有笔记”范围。",
            ],
            ErrorText::SessionNotThisNote => [
                "That chat session doesn't belong to this note.",
                "Den chatten hører ikke til dette notatet.",
                "该聊天不属于此笔记。",
            ],
            ErrorText::SessionNotThisFolder => [
                "That chat session doesn't belong to this folder.",
                "Den chatten hører ikke til denne mappen.",
                "该聊天不属于此文件夹。",
            ],
            ErrorText::SessionNotLibraryWide => [
                "That chat session isn't a library-wide one.",
                "Den chatten gjelder ikke alle notatene.",
                "该聊天不是针对所有笔记的。",
            ],
            ErrorText::FolderChatPinned => [
                "A folder chat always searches that folder.",
                "En chat i en mappe søker alltid i den mappen.",
                "文件夹聊天始终搜索该文件夹。",
            ],
            ErrorText::LibraryChatPinned => [
                "A library-wide chat always searches all notes.",
                "En chat om alle notatene søker alltid i alle notater.",
                "针对所有笔记的聊天始终搜索所有笔记。",
            ],
            ErrorText::AuthorFilterNeedsWorkspace => [
                "Filtering by author needs a workspace — in Personal every note is yours.",
                "Filtrering etter forfatter krever et arbeidsområde – i Personlig er alle notatene dine.",
                "按作者筛选需要工作区：在“个人”中，所有笔记都是你的。",
            ],
            ErrorText::NoOpenAiKeyForChat => [
                "No OpenAI key is stored. Add one in Settings → Chat.",
                "Ingen OpenAI-nøkkel er lagret. Legg inn en i Innstillinger → Chat.",
                "未存储 OpenAI 密钥。请在“设置”→“聊天”中添加。",
            ],
            ErrorText::NoWorkspaceForTeamChat => [
                "No workspace selected — switch to a workspace to use Team chat.",
                "Ingen arbeidsområde er valgt – bytt til et arbeidsområde for å bruke teamchat.",
                "未选择工作区，请切换到工作区以使用团队聊天。",
            ],
            ErrorText::TeamChatSubscriptionLapsed => [
                "This workspace needs an active subscription to use Team chat — ask the workspace owner to resubscribe. (Personal chat stays free.)",
                "Dette arbeidsområdet trenger et aktivt abonnement for å bruke teamchat – be eieren av arbeidsområdet om å fornye det. (Personlig chat er fortsatt gratis.)",
                "此工作区需要有效订阅才能使用团队聊天，请让工作区所有者重新订阅。（个人聊天仍然免费。）",
            ],
            ErrorText::TeamChatQuotaExhausted => [
                "This workspace has used its Team chat allowance for the billing period. The chat-capacity add-on raises the limit.",
                "Dette arbeidsområdet har brukt opp teamchat-kvoten for denne faktureringsperioden. Tillegget for chatkapasitet øker grensen.",
                "此工作区已用完本计费周期的团队聊天额度。聊天容量附加项可以提高上限。",
            ],
            ErrorText::NotAMember => [
                "You're not a member of this workspace.",
                "Du er ikke medlem av dette arbeidsområdet.",
                "你不是此工作区的成员。",
            ],
            ErrorText::TeamChatNotActivated => [
                "Workspace chat isn't activated yet — the owner can turn it on in workspace settings.",
                "Chat i arbeidsområdet er ikke slått på ennå – eieren kan slå den på i innstillingene for arbeidsområdet.",
                "工作区聊天尚未启用，所有者可以在工作区设置中开启。",
            ],
            ErrorText::TeamChatKeyRejected => [
                "This workspace's OpenAI key was rejected — the owner can re-enter it in workspace settings.",
                "OpenAI-nøkkelen til dette arbeidsområdet ble avvist – eieren kan legge den inn på nytt i innstillingene for arbeidsområdet.",
                "此工作区的 OpenAI 密钥被拒绝，所有者可以在工作区设置中重新输入。",
            ],
            ErrorText::TeamChatProviderQuota => [
                "This workspace's OpenAI account is out of quota — the owner can check it in workspace settings.",
                "OpenAI-kontoen til dette arbeidsområdet har brukt opp kvoten – eieren kan sjekke den i innstillingene for arbeidsområdet.",
                "此工作区的 OpenAI 账户配额已用完，所有者可以在工作区设置中查看。",
            ],
            ErrorText::TeamChatTemporarilyUnavailable => [
                "Workspace chat is temporarily unavailable — try again shortly.",
                "Chat i arbeidsområdet er midlertidig utilgjengelig – prøv igjen om litt.",
                "工作区聊天暂时不可用，请稍后再试。",
            ],
            ErrorText::TeamChatUnavailable => [
                "Team chat isn't available on this server.",
                "Teamchat er ikke tilgjengelig på denne serveren.",
                "此服务器不提供团队聊天。",
            ],
            ErrorText::TeamChatFailed => [
                "Team chat failed — please try again.",
                "Teamchatten mislyktes – prøv igjen.",
                "团队聊天失败，请重试。",
            ],
            ErrorText::TeamChatNeedsNewerServer => [
                "Starting a new Team chat needs a newer server — this workspace's server doesn't support multiple chat sessions yet.",
                "En ny teamchat krever en nyere server – serveren til dette arbeidsområdet støtter ennå ikke flere chatøkter.",
                "新建团队聊天需要更新的服务器，此工作区的服务器尚不支持多个聊天会话。",
            ],
            ErrorText::ChatKeyRejected => [
                "OpenAI rejected this key.",
                "OpenAI avviste denne nøkkelen.",
                "OpenAI 拒绝了此密钥。",
            ],
            ErrorText::ChatKeyValidationUnreachable => [
                "Couldn't reach OpenAI to validate — try again.",
                "Fikk ikke kontakt med OpenAI for å kontrollere nøkkelen – prøv igjen.",
                "无法连接 OpenAI 进行验证，请重试。",
            ],
            ErrorText::ChatKeyValidationFailed => [
                "Couldn't validate the key — try again.",
                "Kunne ikke kontrollere nøkkelen – prøv igjen.",
                "无法验证该密钥，请重试。",
            ],
            ErrorText::ChatKeyServerUnconfigured => [
                "Server missing its key-encryption secret — contact support.",
                "Serveren mangler hemmeligheten for nøkkelkryptering – kontakt brukerstøtte.",
                "服务器缺少密钥加密机密，请联系支持人员。",
            ],
            ErrorText::ChatKeyOwnerOnly => [
                "Only the workspace owner can manage the chat key.",
                "Bare eieren av arbeidsområdet kan administrere chatnøkkelen.",
                "只有工作区所有者才能管理聊天密钥。",
            ],
            ErrorText::SignInAgain => [
                "Please sign in again.",
                "Logg inn på nytt.",
                "请重新登录。",
            ],
            ErrorText::ChatKeyMalformed => [
                "That doesn't look like a valid key.",
                "Det ser ikke ut som en gyldig nøkkel.",
                "这看起来不是有效的密钥。",
            ],
            ErrorText::ChatKeySaveFailed => [
                "Couldn't save the key — please try again.",
                "Kunne ikke lagre nøkkelen – prøv igjen.",
                "无法保存密钥，请重试。",
            ],
            ErrorText::SessionEnded => [
                "Your session has ended. Sign in again.",
                "Økten din er avsluttet. Logg inn på nytt.",
                "你的会话已结束。请重新登录。",
            ],
            ErrorText::NotSignedIn => [
                "Not signed in.",
                "Du er ikke logget inn.",
                "未登录。",
            ],
            ErrorText::CloudNotConfigured => [
                "Cloud isn't configured — set the server URL first.",
                "Skyen er ikke satt opp – angi server-URL-en først.",
                "尚未配置云端，请先设置服务器 URL。",
            ],
            ErrorText::EmailAndPasswordRequired => [
                "Email and password are required.",
                "E-post og passord må fylles ut.",
                "必须填写电子邮件和密码。",
            ],
            ErrorText::WorkspaceRequiresTwoFactor => [
                "This workspace requires two-factor authentication. Set it up in Settings → Account.",
                "Dette arbeidsområdet krever tofaktorautentisering. Sett det opp i Innstillinger → Konto.",
                "此工作区要求开启双重验证。请在“设置”→“账户”中设置。",
            ],
            ErrorText::NoTranscriptReturned => [
                "The transcriber answered without a transcript.",
                "Transkribenten svarte uten en transkripsjon.",
                "转录服务的回复中没有转录内容。",
            ],
            ErrorText::TeamChatNoConversationId => [
                "Team chat answered without a conversation id.",
                "Teamchatten svarte uten en samtale-ID.",
                "团队聊天的回复中缺少对话 ID。",
            ],
            ErrorText::CopilotUnavailableOnThisMac => [
                "Copilot isn't available for this Mac.",
                "Copilot er ikke tilgjengelig for denne Mac-en.",
                "Copilot 不支持这台 Mac。",
            ],
            ErrorText::InviteRequired => [
                "They join this department by accepting an invite.",
                "De blir med i denne avdelingen ved å godta en invitasjon.",
                "对方需接受邀请才能加入此部门。",
            ],
            ErrorText::DepartmentRequiresTwoFactor => [
                "This department requires two-factor authentication. Set it up in Settings → Account, then accept again.",
                "Denne avdelingen krever tofaktorautentisering. Sett det opp i Innstillinger → Konto, og godta på nytt.",
                "此部门要求开启双重验证。请在“设置”→“账户”中设置，然后再次接受。",
            ],
            ErrorText::InviteGone => [
                "This invite is no longer valid.",
                "Denne invitasjonen er ikke lenger gyldig.",
                "此邀请已失效。",
            ],
            ErrorText::InviteNoDepartment => [
                "The server didn't say which department you joined.",
                "Serveren sa ikke hvilken avdeling du ble med i.",
                "服务器没有说明你加入了哪个部门。",
            ],
            ErrorText::TooManyWrongCodesLater => [
                "Too many wrong codes. Try again in a few minutes.",
                "For mange feil koder. Prøv igjen om noen minutter.",
                "错误代码次数过多。请几分钟后再试。",
            ],
            ErrorText::TwoFactorUnsupported => [
                "This server doesn't support two-factor authentication.",
                "Denne serveren støtter ikke tofaktorautentisering.",
                "此服务器不支持双重验证。",
            ],
            ErrorText::EnterAuthenticatorCode => [
                "Enter the code from your authenticator app.",
                "Skriv inn koden fra autentiseringsappen.",
                "请输入验证器 App 中的代码。",
            ],
            ErrorText::ServerSentNoSession => [
                "The server sent no session.",
                "Serveren sendte ingen økt.",
                "服务器没有返回会话。",
            ],
            ErrorText::NewAccountAskedForCode => [
                "The new account asked for a code. Sign in from Settings → Account.",
                "Den nye kontoen ba om en kode. Logg inn fra Innstillinger → Konto.",
                "新账户要求输入代码。请从“设置”→“账户”登录。",
            ],
            ErrorText::SignInExpiredMicrosoft => [
                "That sign-in has expired. Sign in with Microsoft again.",
                "Innloggingen er utløpt. Logg inn med Microsoft på nytt.",
                "该登录已过期。请重新使用 Microsoft 登录。",
            ],
            ErrorText::SignInExpiredPassword => [
                "That sign-in has expired. Enter your password again.",
                "Innloggingen er utløpt. Skriv inn passordet ditt på nytt.",
                "该登录已过期。请重新输入密码。",
            ],
            ErrorText::NotRecoveryCodes => [
                "Those aren't recovery codes.",
                "Det er ikke gjenopprettingskoder.",
                "这些不是恢复代码。",
            ],
            ErrorText::RecoveryCodesTxt => [
                "Recovery codes are saved as a .txt file.",
                "Gjenopprettingskodene lagres som en .txt-fil.",
                "恢复代码会保存为 .txt 文件。",
            ],
            ErrorText::MicrosoftUnavailable => [
                "This server doesn't offer sign-in with Microsoft.",
                "Denne serveren tilbyr ikke innlogging med Microsoft.",
                "此服务器不支持使用 Microsoft 登录。",
            ],
            ErrorText::ServerUnreachable => [
                "Couldn't reach the server.",
                "Fikk ikke kontakt med serveren.",
                "无法连接到服务器。",
            ],
            ErrorText::MicrosoftDidNotFinish => [
                "Sign-in with Microsoft didn't finish. Try again.",
                "Innloggingen med Microsoft ble ikke fullført. Prøv igjen.",
                "使用 Microsoft 登录未完成。请重试。",
            ],
            ErrorText::MicrosoftCancelled => [
                "Sign-in with Microsoft was cancelled.",
                "Innloggingen med Microsoft ble avbrutt.",
                "已取消使用 Microsoft 登录。",
            ],
            ErrorText::MicrosoftTimedOut => [
                "Sign-in with Microsoft timed out. Try again.",
                "Innloggingen med Microsoft tok for lang tid. Prøv igjen.",
                "使用 Microsoft 登录超时。请重试。",
            ],
            ErrorText::MicrosoftTenantNotEnabled => [
                "Your organisation doesn't sign in to Humla with Microsoft.",
                "Organisasjonen din logger ikke inn i Humla med Microsoft.",
                "你的组织未使用 Microsoft 登录 Humla。",
            ],
            ErrorText::MicrosoftAccountUnsupported => [
                "This Microsoft account can't sign in to Humla.",
                "Denne Microsoft-kontoen kan ikke logge inn i Humla.",
                "此 Microsoft 账户无法登录 Humla。",
            ],
            ErrorText::MicrosoftNoAnswer => [
                "Microsoft didn't answer. Try again shortly.",
                "Microsoft svarte ikke. Prøv igjen om litt.",
                "Microsoft 没有响应。请稍后再试。",
            ],
            ErrorText::ServerCouldNotFinishSignIn => [
                "The server couldn't finish the sign-in. Try again shortly.",
                "Serveren kunne ikke fullføre innloggingen. Prøv igjen om litt.",
                "服务器无法完成登录。请稍后再试。",
            ],
            ErrorText::BrowserNotOpened => [
                "Couldn't open your browser.",
                "Kunne ikke åpne nettleseren din.",
                "无法打开你的浏览器。",
            ],
            ErrorText::NoCheckoutUrl => [
                "The server sent no checkout page.",
                "Serveren sendte ingen betalingsside.",
                "服务器没有返回结账页面。",
            ],
            ErrorText::NoPortalUrl => [
                "The server sent no billing page.",
                "Serveren sendte ingen faktureringsside.",
                "服务器没有返回账单页面。",
            ],
            ErrorText::NotAnOrganisationTemplate => [
                "Not an organisation template.",
                "Dette er ikke en mal fra en organisasjon.",
                "这不是组织模板。",
            ],
            ErrorText::NotAnOrganisation => [
                "Not an organisation.",
                "Dette er ikke en organisasjon.",
                "这不是组织。",
            ],
            ErrorText::ChooseADepartment => [
                "Choose at least one department.",
                "Velg minst én avdeling.",
                "请至少选择一个部门。",
            ],
            ErrorText::NameTheTemplate => [
                "Give the template a name.",
                "Gi malen et navn.",
                "请为模板命名。",
            ],
            ErrorText::TemplateDeleted => [
                "This template was deleted.",
                "Denne malen er slettet.",
                "此模板已被删除。",
            ],
            ErrorText::TemplateChangedMeanwhile => [
                "Someone else changed this template at the same time, so your change wasn't saved. Open it again to see theirs.",
                "Noen andre endret denne malen samtidig, så endringen din ble ikke lagret. Åpne den på nytt for å se endringen deres.",
                "其他人同时修改了此模板，因此你的更改未保存。请重新打开以查看对方的更改。",
            ],
            ErrorText::OrgTemplateAdminOnly => [
                "Only an administrator can change an organisation's template.",
                "Bare en administrator kan endre en mal fra organisasjonen.",
                "只有管理员可以更改组织的模板。",
            ],
            ErrorText::OfflineTryAgain => [
                "Couldn't reach the server. Try again when you're online.",
                "Fikk ikke kontakt med serveren. Prøv igjen når du er på nett.",
                "无法连接到服务器。请在联网后重试。",
            ],
        };
        match locale {
            Locale::En => en,
            Locale::Nb => nb,
            Locale::ZhHans => zh,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_errors_read_in_each_language() {
        assert_eq!(ErrorText::NoAudioStored.get(Locale::En), "This note has no audio stored on this device.");
        assert_eq!(ErrorText::OrgForbidsSavingAudio.get(Locale::Nb), "Organisasjonen din tillater ikke at lyd lagres.");
        assert_eq!(ErrorText::StopInProgress.get(Locale::ZhHans), "正在完成上一个录音，请稍后再试。");
    }

    #[test]
    fn every_permission_names_the_permissions_section() {
        let path = super::super::SettingsPath::Permissions;
        for text in [ErrorText::MicPermissionRequired, ErrorText::SystemAudioNotAllowed, ErrorText::ScreenRecordingNotGranted] {
            for locale in [Locale::En, Locale::Nb, Locale::ZhHans] {
                assert!(text.get(locale).contains(path.get(locale)), "{text:?} in {locale:?}: {}", text.get(locale));
            }
        }
    }

    #[test]
    fn an_error_that_names_settings_says_its_fix_is_there() {
        let source = include_str!("text.rs");
        let rows = source.split("ErrorText::").filter_map(|row| {
            let (name, rest) = row.split_once(" => [")?;
            let english = rest.trim_start().strip_prefix('"')?.split('"').next()?;
            Some((name.trim().to_string(), english.contains("Settings")))
        });
        let mut checked = 0;
        for (name, names_settings) in rows {
            let listed = source.contains(&format!("| ErrorText::{name}\n"))
                || source.contains(&format!("            ErrorText::{name}\n                |"));
            assert_eq!(names_settings, listed, "{name}");
            checked += 1;
        }
        assert!(checked > 100, "{checked}");
    }

}
