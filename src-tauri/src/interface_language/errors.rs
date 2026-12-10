//! Errors a person reads and can act on, in the interface language. A
//! library's, a server's or a sidecar's own error text is spliced in as it
//! came. Settings paths use the section names the frontend catalogues have.

use super::Locale;
use std::fmt;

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
    // Setup a recording needs
    MicPermissionRequired,
    SystemAudioNotAllowed,
    ScreenRecordingNotGranted,
    LocalWhisperModelMissing,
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
            ErrorText::MicPermissionRequired => [
                "Humla needs permission to use the microphone. Grant it in Settings → Recording.",
                "Humla trenger tillatelse til å bruke mikrofonen. Gi den i Innstillinger → Opptak.",
                "Humla 需要麦克风权限。请在“设置”→“录音”中授予。",
            ],
            ErrorText::SystemAudioNotAllowed => [
                "System audio not allowed — only your microphone will be captured. Allow it in Settings → Recording for the full meeting transcript.",
                "Systemlyd er ikke tillatt – bare mikrofonen din blir tatt opp. Tillat det i Innstillinger → Opptak for å få med hele møtet i transkripsjonen.",
                "未允许录制系统音频，只会录制你的麦克风。请在“设置”→“录音”中允许，以获得完整的会议转录。",
            ],
            ErrorText::ScreenRecordingNotGranted => [
                "Screen Recording not granted — only your microphone will be captured. Grant it in Settings → Recording and restart for the full meeting transcript.",
                "Skjermopptak er ikke tillatt – bare mikrofonen din blir tatt opp. Gi tillatelsen i Innstillinger → Opptak og start på nytt for å få med hele møtet i transkripsjonen.",
                "未授予屏幕录制权限，只会录制你的麦克风。请在“设置”→“录音”中授予并重新启动，以获得完整的会议转录。",
            ],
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

impl fmt::Display for ErrorText {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.get(Locale::En))
    }
}

impl std::error::Error for ErrorText {}

impl From<ErrorText> for String {
    fn from(text: ErrorText) -> String {
        text.get(Locale::En).to_string()
    }
}

/// Spaces a value spliced between Chinese characters where it begins or ends
/// with a Latin letter or digit, as the glossary's style asks.
fn zh(value: &str) -> String {
    let trail = if latin(value.chars().last()) { " " } else { "" };
    format!("{}{trail}", zh_lead(value))
}

/// [`zh`] for a value followed by full-width punctuation, which takes no space.
fn zh_lead(value: &str) -> String {
    let lead = if latin(value.chars().next()) { " " } else { "" };
    format!("{lead}{value}")
}

fn latin(c: Option<char>) -> bool {
    c.is_some_and(|c| c.is_ascii_alphanumeric())
}

/// An organisation policy's source as a sentence reads it: the two fixed
/// sources are Humla's own words, an organisation's name stays as it is.
pub fn source_name(locale: Locale, source: &str) -> String {
    if source == crate::org_policy::UNKNOWN_SOURCE {
        return match locale {
            Locale::En => "your organisation",
            Locale::Nb => "organisasjonen din",
            Locale::ZhHans => "你的组织",
        }
        .to_string();
    }
    if source == crate::org_policy::MANAGED_SOURCE {
        return match locale {
            Locale::En => crate::org_policy::MANAGED_SOURCE,
            Locale::Nb => "konfigurasjonen på denne Macen",
            Locale::ZhHans => "这台 Mac 的配置",
        }
        .to_string();
    }
    source.to_string()
}

/// A number of days, as a retention period reads.
pub fn days(locale: Locale, n: u32) -> String {
    match (locale, n) {
        (Locale::En, 1) => "1 day".into(),
        (Locale::En, n) => format!("{n} days"),
        (Locale::Nb, 1) => "1 dag".into(),
        (Locale::Nb, n) => format!("{n} dager"),
        (Locale::ZhHans, n) => format!("{n} 天"),
    }
}

/// A Settings path, as a message names it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SettingsPath {
    Integrations,
}

impl SettingsPath {
    pub fn get(self, locale: Locale) -> &'static str {
        match (self, locale) {
            (SettingsPath::Integrations, Locale::En) => "Settings → General → Integrations",
            (SettingsPath::Integrations, Locale::Nb) => "Innstillinger → Generelt → Integrasjoner",
            (SettingsPath::Integrations, Locale::ZhHans) => "“设置”→“通用”→“集成”",
        }
    }
}

/// Which model server an LLM error is about.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LlmServer {
    OpenAi,
    /// A local OpenAI-compatible server.
    Local,
    /// Ollama's native API.
    Ollama,
    Custom,
    Embeddings,
}

/// An error raised below the command boundary that a person reads. It
/// displays in English, which is what logs, MCP and a model see; [`localize`]
/// renders it in the interface language where a command hands it to the UI.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum UserError {
    Text(ErrorText),
    /// An organisation policy keeps the note's content on this Mac.
    Blocked { source: String },
    LlmTimeout { server: LlmServer, url: String, secs: Option<u64> },
    LlmUnreachable { server: LlmServer, url: String },
    LlmNetwork { server: LlmServer, url: String, cause: String },
    /// A non-2xx answer from the custom endpoint; `hint` says what to check.
    CustomStatus { status: u16, url: String, hint: Option<ErrorText>, body: String },
    AnthropicServerError { status: u16, detail: String },
    AnthropicTimeout { secs: u64 },
    AnthropicUnreachable { cause: String },
    AnthropicDropped { chars: usize, cause: String },
}

impl From<ErrorText> for UserError {
    fn from(text: ErrorText) -> Self {
        UserError::Text(text)
    }
}

impl UserError {
    pub fn text(&self, locale: Locale) -> String {
        use Locale::{En, Nb, ZhHans as Zh};
        match self {
            UserError::Text(t) => t.get(locale).to_string(),
            UserError::Blocked { source } => blocked(locale, source),
            UserError::LlmTimeout { server, url, secs } => {
                let waited = |l: Locale| match (l, secs) {
                    (En, Some(s)) => format!("Timed out after {s}s waiting for {url}."),
                    (En, None) => format!("Timed out waiting for {url}."),
                    (Nb, Some(s)) => format!("Fikk ikke svar fra {url} innen {s} s."),
                    (Nb, None) => format!("Fikk ikke svar fra {url} i tide."),
                    (Zh, Some(s)) => format!("等待{}{s} 秒后超时。", zh(url)),
                    (Zh, None) => format!("等待{}超时。", zh(url)),
                };
                let hint = match (server, locale) {
                    (LlmServer::OpenAi, En) => "OpenAI's response was unusually slow — try again, or switch the summary provider to Local.",
                    (LlmServer::OpenAi, Nb) => "OpenAI svarte uvanlig tregt – prøv igjen, eller bytt leverandør for sammendrag til Lokal.",
                    (LlmServer::OpenAi, Zh) => "OpenAI 的响应异常缓慢，请重试，或将摘要服务提供商切换为本地。",
                    (LlmServer::Local, En) => "The local model may be stuck — restart your local-LLM server (e.g. `pkill ollama && ollama serve`).",
                    (LlmServer::Local, Nb) => "Den lokale modellen kan ha hengt seg opp – start den lokale LLM-serveren på nytt (f.eks. `pkill ollama && ollama serve`).",
                    (LlmServer::Local, Zh) => "本地模型可能卡住了，请重启本地 LLM 服务器（例如 `pkill ollama && ollama serve`）。",
                    (LlmServer::Ollama, En) => "Restart Ollama and try again.",
                    (LlmServer::Ollama, Nb) => "Start Ollama på nytt og prøv igjen.",
                    (LlmServer::Ollama, Zh) => "请重启 Ollama 后重试。",
                    (LlmServer::Custom, En) => "Try again, or pick a faster model.",
                    (LlmServer::Custom, Nb) => "Prøv igjen, eller velg en raskere modell.",
                    (LlmServer::Custom, Zh) => "请重试，或选择更快的模型。",
                    (LlmServer::Embeddings, _) => "",
                };
                join(locale, waited(locale), hint)
            }
            UserError::LlmUnreachable { server, url } => match (server, locale) {
                (LlmServer::OpenAi, En) => format!("Couldn't reach {url}. Check your internet connection and try again."),
                (LlmServer::OpenAi, Nb) => format!("Fikk ikke kontakt med {url}. Sjekk internettilkoblingen og prøv igjen."),
                (LlmServer::OpenAi, Zh) => format!("无法连接到{}。请检查网络连接后重试。", zh_lead(url)),
                (LlmServer::Local, En) => format!("Couldn't reach {url}. Is your local-LLM server running? (ollama serve, etc.)"),
                (LlmServer::Local, Nb) => format!("Fikk ikke kontakt med {url}. Kjører den lokale LLM-serveren? (ollama serve e.l.)"),
                (LlmServer::Local, Zh) => format!("无法连接到{}。本地 LLM 服务器是否正在运行？（ollama serve 等）", zh_lead(url)),
                (LlmServer::Ollama, En) => format!("Couldn't reach {url}. Is `ollama serve` running?"),
                (LlmServer::Ollama, Nb) => format!("Fikk ikke kontakt med {url}. Kjører `ollama serve`?"),
                (LlmServer::Ollama, Zh) => format!("无法连接到{}。`ollama serve` 是否正在运行？", zh_lead(url)),
                (LlmServer::Custom, En) => format!("Couldn't reach {url}. Check the base URL in Settings and your connection."),
                (LlmServer::Custom, Nb) => format!("Fikk ikke kontakt med {url}. Sjekk basis-URL-en i Innstillinger og tilkoblingen din."),
                (LlmServer::Custom, Zh) => format!("无法连接到{}。请检查设置中的基础 URL 和你的网络连接。", zh_lead(url)),
                (LlmServer::Embeddings, En) => format!("Couldn't reach {url} for embeddings."),
                (LlmServer::Embeddings, Nb) => format!("Fikk ikke kontakt med {url} for embeddinger."),
                (LlmServer::Embeddings, Zh) => format!("无法连接到{}获取嵌入。", zh(url)),
            },
            UserError::LlmNetwork { server, url, cause } => {
                let what = match server {
                    LlmServer::OpenAi => "OpenAI",
                    _ => url.as_str(),
                };
                let first = match locale {
                    En => format!("Network error talking to {what}: {cause}."),
                    Nb => format!("Nettverksfeil mot {what}: {cause}."),
                    Zh => format!("与{}通信时出现网络错误：{cause}。", zh(what)),
                };
                let hint = match (server, locale) {
                    (LlmServer::OpenAi, En) => "Check your internet connection (DNS / VPN / proxy) and try again.",
                    (LlmServer::OpenAi, Nb) => "Sjekk internettilkoblingen (DNS / VPN / proxy) og prøv igjen.",
                    (LlmServer::OpenAi, Zh) => "请检查网络连接（DNS / VPN / 代理）后重试。",
                    (LlmServer::Local, En) => "Check that your local-LLM server is reachable.",
                    (LlmServer::Local, Nb) => "Sjekk at den lokale LLM-serveren kan nås.",
                    (LlmServer::Local, Zh) => "请检查本地 LLM 服务器是否可以访问。",
                    _ => "",
                };
                join(locale, first, hint)
            }
            UserError::CustomStatus { status, url, hint, body } => {
                let mut out = format!("HTTP {status} from {url}.");
                if let Some(hint) = hint {
                    out.push(' ');
                    out.push_str(hint.get(locale));
                }
                if !body.is_empty() {
                    out.push(' ');
                    out.push_str(body);
                }
                out
            }
            UserError::AnthropicServerError { status, detail } => match locale {
                En => format!("Anthropic server error (HTTP {status}): {detail}"),
                Nb => format!("Serverfeil hos Anthropic (HTTP {status}): {detail}"),
                Zh => format!("Anthropic 服务器错误（HTTP {status}）：{detail}"),
            },
            UserError::AnthropicTimeout { secs } => match locale {
                En => format!("Anthropic timed out after {secs}s — try again."),
                Nb => format!("Anthropic svarte ikke innen {secs} s – prøv igjen."),
                Zh => format!("Anthropic 在 {secs} 秒后超时，请重试。"),
            },
            UserError::AnthropicUnreachable { cause } => match locale {
                En => format!("Could not reach Anthropic: {cause}"),
                Nb => format!("Fikk ikke kontakt med Anthropic: {cause}"),
                Zh => format!("无法连接到 Anthropic：{cause}"),
            },
            UserError::AnthropicDropped { chars, cause } => match locale {
                En => format!("Connection to Anthropic dropped mid-response after {chars} chars: {cause}"),
                Nb => format!("Forbindelsen til Anthropic ble brutt midt i svaret etter {chars} tegn: {cause}"),
                Zh => format!("与 Anthropic 的连接在响应 {chars} 个字符后中断：{cause}"),
            },
        }
    }
}

fn join(locale: Locale, first: String, hint: &str) -> String {
    match (hint.is_empty(), locale) {
        (true, _) => first,
        (false, Locale::ZhHans) => format!("{first}{hint}"),
        (false, _) => format!("{first} {hint}"),
    }
}

impl fmt::Display for UserError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.text(Locale::En))
    }
}

impl std::error::Error for UserError {}

/// `e` as the UI shows it: a [`UserError`] or [`ErrorText`] anywhere in its
/// chain in the interface language, anything else as it reads.
pub fn localize(locale: Locale, e: &anyhow::Error) -> String {
    e.chain()
        .find_map(|cause| {
            cause
                .downcast_ref::<UserError>()
                .map(|u| u.text(locale))
                .or_else(|| cause.downcast_ref::<ErrorText>().map(|t| t.get(locale).to_string()))
        })
        .unwrap_or_else(|| e.to_string())
}

/// [`localize`], but an error with no [`UserError`] in it keeps its whole
/// chain, as `{e:#}` writes it.
pub fn localize_chain(locale: Locale, e: &anyhow::Error) -> String {
    if e.chain().any(|c| c.is::<UserError>() || c.is::<ErrorText>()) {
        localize(locale, e)
    } else {
        format!("{e:#}")
    }
}

// ---- Messages with something spliced in -------------------------------------

/// The custom endpoint's model listing answered.
pub fn lists_models(locale: Locale, n: usize) -> String {
    match locale {
        Locale::En => format!("Lists {n} models."),
        Locale::Nb => format!("Viser {n} modeller."),
        Locale::ZhHans => format!("列出了 {n} 个模型。"),
    }
}

/// The custom endpoint answered a test completion.
pub fn model_answered(locale: Locale, model: &str) -> String {
    match locale {
        Locale::En => format!("{model} answered."),
        Locale::Nb => format!("{model} svarte."),
        Locale::ZhHans => format!("{}已回复。", zh(model).trim_start()),
    }
}

/// An organisation policy keeps a note's content on this Mac.
pub fn blocked(locale: Locale, source: &str) -> String {
    let source = source_name(locale, source);
    match locale {
        Locale::En => format!("Blocked by {source}: processing stays on this Mac."),
        Locale::Nb => format!("Blokkert av {source}: behandlingen skjer bare på denne Macen."),
        Locale::ZhHans => format!("已被{}阻止：处理仅在这台 Mac 上进行。", zh(&source)),
    }
}

pub fn past_retention(locale: Locale, source: &str) -> String {
    let source = source_name(locale, source);
    match locale {
        Locale::En => format!("This note is past {source}'s retention and will be deleted."),
        Locale::Nb => format!("Dette notatet er eldre enn lagringstiden til {source} og blir slettet."),
        Locale::ZhHans => format!("此笔记已超过{}的保留期限，将被删除。", zh(&source)),
    }
}

pub fn move_out_blocked(locale: Locale, source: &str) -> String {
    let source = source_name(locale, source);
    match locale {
        Locale::En => format!("Blocked by {source}: its notes can't move out of its departments."),
        Locale::Nb => format!("Blokkert av {source}: notatene kan ikke flyttes ut av avdelingene."),
        Locale::ZhHans => format!("已被{}阻止：其笔记不能移出其部门。", zh(&source)),
    }
}

/// `to` is the workspace's name, or `None` when it has none to show.
pub fn too_old_to_move(locale: Locale, days_kept: u32, to: Option<&str>) -> String {
    let period = days(locale, days_kept);
    match locale {
        Locale::En => format!("Notes older than {period} can't be moved to {}.", to.unwrap_or("this workspace")),
        Locale::Nb => format!("Notater eldre enn {period} kan ikke flyttes til {}.", to.unwrap_or("dette arbeidsområdet")),
        Locale::ZhHans => format!("超过 {period}的笔记不能移到{}。", to.map(zh_lead).unwrap_or_else(|| "此工作区".into())),
    }
}

pub fn redate_later_blocked(locale: Locale, source: &str) -> String {
    let source = source_name(locale, source);
    match locale {
        Locale::En => format!("Blocked by {source}: a note can't be dated later."),
        Locale::Nb => format!("Blokkert av {source}: et notat kan ikke få en senere dato."),
        Locale::ZhHans => format!("已被{}阻止：笔记的日期不能改晚。", zh(&source)),
    }
}

pub fn redate_past_retention(locale: Locale, source: &str, days_kept: u32) -> String {
    let source = source_name(locale, source);
    let period = days(locale, days_kept);
    match locale {
        Locale::En => format!("Blocked by {source}: notes are deleted after {period}."),
        Locale::Nb => format!("Blokkert av {source}: notater slettes etter {period}."),
        Locale::ZhHans => format!("已被{}阻止：笔记会在 {period}后删除。", zh(&source)),
    }
}

/// A cloud provider's key is missing; `provider` is its name.
pub fn api_key_not_set(locale: Locale, provider: &str) -> String {
    match locale {
        Locale::En => format!("{provider} API key not set. Add one in Settings → Transcription."),
        Locale::Nb => format!("API-nøkkel for {provider} er ikke lagt inn. Legg inn en i Innstillinger → Transkripsjon."),
        Locale::ZhHans => format!("尚未设置{}的 API 密钥。请在“设置”→“转录”中添加。", zh(provider)),
    }
}

pub fn recording_not_transcribed(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("This recording couldn't be transcribed: {e}"),
        Locale::Nb => format!("Dette opptaket kunne ikke transkriberes: {e}"),
        Locale::ZhHans => format!("无法转录此录音：{e}"),
    }
}

pub fn transcription_failed(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Transcription failed: {e}"),
        Locale::Nb => format!("Transkripsjonen mislyktes: {e}"),
        Locale::ZhHans => format!("转录失败：{e}"),
    }
}

pub fn speakers_failed_transcript_saved(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Speakers couldn't be told apart (the transcript is saved): {e}"),
        Locale::Nb => format!("Talerne kunne ikke skilles fra hverandre (transkripsjonen er lagret): {e}"),
        Locale::ZhHans => format!("无法区分说话人（转录已保存）：{e}"),
    }
}

pub fn speakers_failed_one_speaker(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Speakers couldn't be told apart ({e}). All speech is under \"Speaker 1\"."),
        Locale::Nb => format!("Talerne kunne ikke skilles fra hverandre ({e}). All tale står under «Speaker 1»."),
        Locale::ZhHans => format!("无法区分说话人（{e}）。所有发言都归在“Speaker 1”下。"),
    }
}

pub fn remote_speakers_failed(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Speakers on the far side couldn't be told apart ({e}), so their speech is under one speaker."),
        Locale::Nb => format!("Talerne på den andre siden kunne ikke skilles fra hverandre ({e}), så talen deres står under én taler."),
        Locale::ZhHans => format!("无法区分对方的说话人（{e}），因此他们的发言都归在同一个说话人下。"),
    }
}

pub fn unification_failed(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Matching speakers across recordings failed: {e}"),
        Locale::Nb => format!("Kunne ikke matche talerne på tvers av opptakene: {e}"),
        Locale::ZhHans => format!("跨录音匹配说话人失败：{e}"),
    }
}

/// Two or more named speakers turned out to be one voice; `kept` is the name
/// kept and `merged` the others.
pub fn speakers_merged(locale: Locale, kept: &str, merged: &[&str]) -> String {
    let quote = |l: Locale, name: &str| match l {
        Locale::En => format!("\"{name}\""),
        Locale::Nb => format!("«{name}»"),
        Locale::ZhHans => format!("“{name}”"),
    };
    let names = |l: Locale| {
        let all: Vec<String> = std::iter::once(kept).chain(merged.iter().copied()).map(|n| quote(l, n)).collect();
        match l {
            Locale::En => list(&all, ", ", " and "),
            Locale::Nb => list(&all, ", ", " og "),
            Locale::ZhHans => list(&all, "、", "和"),
        }
    };
    match locale {
        Locale::En => format!(
            "{} were the same voice, so {} was kept (more speech time). Rename the speaker to adjust.",
            names(locale),
            quote(locale, kept)
        ),
        Locale::Nb => format!(
            "{} var samme stemme, så {} ble beholdt (mest taletid). Gi taleren nytt navn for å endre det.",
            names(locale),
            quote(locale, kept)
        ),
        Locale::ZhHans => format!(
            "{}是同一个声音，因此保留了{}（发言时间更长）。如需调整，请重命名说话人。",
            names(locale),
            quote(locale, kept)
        ),
    }
}

fn list(items: &[String], sep: &str, last_sep: &str) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [init @ .., last] => format!("{}{last_sep}{last}", init.join(sep)),
    }
}

/// A list of names in a sentence.
pub fn names(locale: Locale, items: &[String]) -> String {
    match locale {
        Locale::En => list(items, ", ", " and "),
        Locale::Nb => list(items, ", ", " og "),
        Locale::ZhHans => list(items, "、", "和"),
    }
}

pub fn take_produced_no_text(locale: Locale, index: u32) -> String {
    match locale {
        Locale::En => format!("Recording {index} produced no text. Its audio is still saved — try again."),
        Locale::Nb => format!("Opptak {index} ga ingen tekst. Lyden er fortsatt lagret – prøv igjen."),
        Locale::ZhHans => format!("录音片段 {index} 没有生成任何文字。其音频仍已保存，请重试。"),
    }
}

pub fn take_failed(locale: Locale, index: u32, e: &str) -> String {
    match locale {
        Locale::En => format!("Recording {index} failed to transcribe: {e}"),
        Locale::Nb => format!("Opptak {index} kunne ikke transkriberes: {e}"),
        Locale::ZhHans => format!("录音片段 {index} 转录失败：{e}"),
    }
}

pub fn file_not_found(locale: Locale, path: &str) -> String {
    match locale {
        Locale::En => format!("File not found: {path}"),
        Locale::Nb => format!("Fant ikke filen: {path}"),
        Locale::ZhHans => format!("找不到文件：{path}"),
    }
}

pub fn webhook_unreadable(locale: Locale) -> String {
    let at = SettingsPath::Integrations.get(locale);
    match locale {
        Locale::En => format!("The saved webhook couldn't be read. Save it again in {at}."),
        Locale::Nb => format!("Den lagrede webhooken kunne ikke leses. Lagre den på nytt i {at}."),
        Locale::ZhHans => format!("无法读取已保存的 Webhook。请在{at}中重新保存。"),
    }
}

pub fn webhook_add_url(locale: Locale) -> String {
    let at = SettingsPath::Integrations.get(locale);
    match locale {
        Locale::En => format!("Add a webhook URL in {at} first."),
        Locale::Nb => format!("Legg først inn en webhook-URL i {at}."),
        Locale::ZhHans => format!("请先在{at}中添加 Webhook URL。"),
    }
}

pub fn webhook_turn_on(locale: Locale) -> String {
    let at = SettingsPath::Integrations.get(locale);
    match locale {
        Locale::En => format!("Turn on the webhook in {at} first."),
        Locale::Nb => format!("Slå først på webhooken i {at}."),
        Locale::ZhHans => format!("请先在{at}中开启 Webhook。"),
    }
}

pub fn webhook_header_value_missing(locale: Locale, name: &str) -> String {
    match locale {
        Locale::En => format!("Enter a value for the {name} header."),
        Locale::Nb => format!("Skriv inn en verdi for headeren {name}."),
        Locale::ZhHans => format!("请为{}标头输入值。", zh(name)),
    }
}

pub fn webhook_too_large(locale: Locale, bytes: usize) -> String {
    match locale {
        Locale::En => format!(
            "The webhook returned HTTP 413: the note ({bytes} bytes of JSON) is larger than the receiver accepts. Raise its request body limit."
        ),
        Locale::Nb => format!(
            "Webhooken svarte HTTP 413: notatet ({bytes} byte JSON) er større enn mottakeren godtar. Øk grensen for størrelsen på forespørsler der."
        ),
        Locale::ZhHans => format!("Webhook 返回 HTTP 413：笔记（{bytes} 字节的 JSON）超出了接收方的上限。请提高其请求体大小限制。"),
    }
}

/// What to check after a webhook answered `status`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WebhookHint {
    Redirect,
    Authentication,
    Logs,
}

pub fn webhook_status(locale: Locale, status: u16, hint: WebhookHint) -> String {
    let hint = match (hint, locale) {
        (WebhookHint::Redirect, Locale::En) => "Redirects aren't followed, so use the final URL in Settings.",
        (WebhookHint::Redirect, Locale::Nb) => "Videresendinger følges ikke, så bruk den endelige URL-en i Innstillinger.",
        (WebhookHint::Redirect, Locale::ZhHans) => "不会跟随重定向，请在设置中使用最终 URL。",
        (WebhookHint::Authentication, Locale::En) => "Check its authentication headers in Settings.",
        (WebhookHint::Authentication, Locale::Nb) => "Sjekk autentiseringsheaderne i Innstillinger.",
        (WebhookHint::Authentication, Locale::ZhHans) => "请在设置中检查其身份验证标头。",
        (WebhookHint::Logs, Locale::En) => "Check the receiver's logs.",
        (WebhookHint::Logs, Locale::Nb) => "Sjekk loggene til mottakeren.",
        (WebhookHint::Logs, Locale::ZhHans) => "请检查接收方的日志。",
    };
    match locale {
        Locale::En => format!("The webhook returned HTTP {status}. {hint}"),
        Locale::Nb => format!("Webhooken svarte HTTP {status}. {hint}"),
        Locale::ZhHans => format!("Webhook 返回 HTTP {status}。{hint}"),
    }
}

pub fn server_is_set_by(locale: Locale, source: &str) -> String {
    let source = source_name(locale, source);
    match locale {
        Locale::En => format!("The server is set by {source}."),
        Locale::Nb => format!("Serveren er bestemt av {source}."),
        Locale::ZhHans => format!("服务器由{}设定。", zh(&source)),
    }
}

pub fn too_many_wrong_codes(locale: Locale, minutes: u64) -> String {
    match (locale, minutes) {
        (Locale::En, 1) => "Too many wrong codes. Try again in 1 minute.".into(),
        (Locale::En, m) => format!("Too many wrong codes. Try again in {m} minutes."),
        (Locale::Nb, 1) => "For mange feil koder. Prøv igjen om 1 minutt.".into(),
        (Locale::Nb, m) => format!("For mange feil koder. Prøv igjen om {m} minutter."),
        (Locale::ZhHans, m) => format!("错误代码次数过多。请 {m} 分钟后再试。"),
    }
}

/// Workspaces that stand in the way of turning two-factor authentication off.
pub fn workspaces_require_two_factor(locale: Locale, names_in_order: &[String]) -> String {
    let all = names(locale, names_in_order);
    match (locale, names_in_order.len()) {
        (Locale::En, 1) => format!("{all} requires two-factor authentication. Leave it before turning it off."),
        (Locale::En, _) => format!("{all} require two-factor authentication. Leave them before turning it off."),
        (Locale::Nb, 1) => format!("{all} krever tofaktorautentisering. Forlat det før du slår det av."),
        (Locale::Nb, _) => format!("{all} krever tofaktorautentisering. Forlat dem før du slår det av."),
        (Locale::ZhHans, _) => format!("{}要求开启双重验证。请先退出再关闭双重验证。", zh(&all).trim_start()),
    }
}

pub fn something_went_wrong(locale: Locale, status: u16) -> String {
    match locale {
        Locale::En => format!("Something went wrong ({status}). Try again."),
        Locale::Nb => format!("Noe gikk galt ({status}). Prøv igjen."),
        Locale::ZhHans => format!("出现问题（{status}）。请重试。"),
    }
}

pub fn server_unreachable_because(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Couldn't reach the server ({e})."),
        Locale::Nb => format!("Fikk ikke kontakt med serveren ({e})."),
        Locale::ZhHans => format!("无法连接到服务器（{e}）。"),
    }
}

pub fn login_failed(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Sign-in failed — check the server URL, email and password ({e})."),
        Locale::Nb => format!("Innloggingen mislyktes – sjekk server-URL-en, e-posten og passordet ({e})."),
        Locale::ZhHans => format!("登录失败，请检查服务器 URL、电子邮件和密码（{e}）。"),
    }
}

pub fn recovery_codes_not_saved(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Couldn't save the recovery codes: {e}"),
        Locale::Nb => format!("Kunne ikke lagre gjenopprettingskodene: {e}"),
        Locale::ZhHans => format!("无法保存恢复代码：{e}"),
    }
}

/// The text file the recovery codes are saved in.
pub fn recovery_codes_file(locale: Locale, codes: &str) -> String {
    match locale {
        Locale::En => format!(
            "Humla recovery codes\n\nEach code signs you in once, when you can't use your authenticator app.\n\n{codes}\n"
        ),
        Locale::Nb => format!(
            "Gjenopprettingskoder for Humla\n\nHver kode logger deg inn én gang når du ikke kan bruke autentiseringsappen.\n\n{codes}\n"
        ),
        Locale::ZhHans => format!("Humla 恢复代码\n\n当你无法使用验证器 App 时，每个代码可用于登录一次。\n\n{codes}\n"),
    }
}

pub fn no_account_for(locale: Locale, email: &str) -> String {
    match locale {
        Locale::En => format!("No Humla account found for {email}. Ask them to sign up first."),
        Locale::Nb => format!("Fant ingen Humla-konto for {email}. Be dem registrere seg først."),
        Locale::ZhHans => format!("找不到{}的 Humla 账户。请让对方先注册。", zh(email)),
    }
}

pub fn team_chat_unreachable(locale: Locale, e: &str) -> String {
    match locale {
        Locale::En => format!("Couldn't reach Team chat: {e}"),
        Locale::Nb => format!("Fikk ikke kontakt med teamchatten: {e}"),
        Locale::ZhHans => format!("无法连接到团队聊天：{e}"),
    }
}

pub fn embedding_model_cant_chat(locale: Locale, model: &str) -> String {
    match locale {
        Locale::En => format!("“{model}” is an embedding model and can't chat — pick a chat model in Settings → Chat."),
        Locale::Nb => format!("«{model}» er en embedding-modell og kan ikke chatte – velg en chatmodell i Innstillinger → Chat."),
        Locale::ZhHans => format!("“{model}”是嵌入模型，无法聊天。请在“设置”→“聊天”中选择聊天模型。"),
    }
}

pub fn org_vocabulary_limit(locale: Locale, limit: usize) -> String {
    match locale {
        Locale::En => format!("An organisation can have at most {limit} terms."),
        Locale::Nb => format!("En organisasjon kan ha høyst {limit} ord."),
        Locale::ZhHans => format!("一个组织最多可以有 {limit} 个术语。"),
    }
}

pub fn not_your_department(locale: Locale, workspace: &str) -> String {
    match locale {
        Locale::En => format!("You can only choose departments you're in ({workspace} isn't one)."),
        Locale::Nb => format!("Du kan bare velge avdelinger du er med i ({workspace} er ikke en av dem)."),
        Locale::ZhHans => format!("你只能选择自己所在的部门（{workspace} 不是）。"),
    }
}

pub fn template_name_too_long(locale: Locale, max: usize) -> String {
    match locale {
        Locale::En => format!("A template name can be at most {max} characters."),
        Locale::Nb => format!("Et malnavn kan være høyst {max} tegn."),
        Locale::ZhHans => format!("模板名称最多 {max} 个字符。"),
    }
}

pub fn org_requires_two_factor(locale: Locale, org: &str) -> String {
    match locale {
        Locale::En => format!("{org} requires two-factor authentication. Set it up in Settings → Account."),
        Locale::Nb => format!("{org} krever tofaktorautentisering. Sett det opp i Innstillinger → Konto."),
        Locale::ZhHans => format!("{}要求启用双重验证。请在“设置”→“账户”中设置。", zh(org).trim_start()),
    }
}

pub fn org_rejected_change(locale: Locale, org: &str) -> String {
    match locale {
        Locale::En => format!("{org} didn't accept the change. Check the name and try again."),
        Locale::Nb => format!("{org} godtok ikke endringen. Sjekk navnet og prøv igjen."),
        Locale::ZhHans => format!("{}未接受此更改。请检查名称后重试。", zh(org).trim_start()),
    }
}

/// An organisation the admin views aren't sure of the name of, at the start of a sentence.
pub fn your_organisation(locale: Locale) -> &'static str {
    match locale {
        Locale::En => "Your organisation",
        Locale::Nb => "Organisasjonen din",
        Locale::ZhHans => "你的组织",
    }
}

pub fn only_admins_change(locale: Locale, org: &str) -> String {
    match locale {
        Locale::En => format!("Only {org}'s admins can change this."),
        Locale::Nb => format!("Bare administratorene i {org} kan endre dette."),
        Locale::ZhHans => format!("只有{}的管理员才能更改此项。", zh(org)),
    }
}

pub fn couldnt_save_to(locale: Locale, org: &str, status: u16) -> String {
    match locale {
        Locale::En => format!("Couldn't save to {org} ({status}). Try again."),
        Locale::Nb => format!("Kunne ikke lagre til {org} ({status}). Prøv igjen."),
        Locale::ZhHans => format!("无法保存到{}（{status}）。请重试。", zh_lead(org)),
    }
}

pub fn template_gone_or_not_admin(locale: Locale, org: &str) -> String {
    match locale {
        Locale::En => format!("This template is no longer on the server, or you're no longer an admin of {org}."),
        Locale::Nb => format!("Denne malen finnes ikke lenger på serveren, eller du er ikke lenger administrator i {org}."),
        Locale::ZhHans => format!("此模板已不在服务器上，或你已不再是{}的管理员。", zh(org)),
    }
}

pub fn model_download_failed(locale: Locale, reason: &str) -> String {
    match locale {
        Locale::En => format!("The download didn’t finish: {reason}"),
        Locale::Nb => format!("Nedlastingen ble ikke fullført: {reason}"),
        Locale::ZhHans => format!("下载未完成：{reason}"),
    }
}

pub fn model_prepare_failed(locale: Locale, reason: &str) -> String {
    match locale {
        Locale::En => format!("Preparing the model for this Mac failed: {reason}"),
        Locale::Nb => format!("Klargjøringen av modellen for denne Macen mislyktes: {reason}"),
        Locale::ZhHans => format!("为这台 Mac 准备模型失败：{reason}"),
    }
}

/// The export's own headings and placeholders.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ExportLabels {
    pub summary: &'static str,
    pub transcript: &'static str,
    pub notes: &'static str,
    pub untitled: &'static str,
    pub empty: &'static str,
}

pub fn export_labels(locale: Locale) -> ExportLabels {
    match locale {
        Locale::En => ExportLabels {
            summary: "Summary",
            transcript: "Transcript",
            notes: "Notes",
            untitled: "Untitled note",
            empty: "(empty)",
        },
        Locale::Nb => ExportLabels {
            summary: "Sammendrag",
            transcript: "Transkripsjon",
            notes: "Notater",
            untitled: "Notat uten navn",
            empty: "(tomt)",
        },
        Locale::ZhHans => ExportLabels {
            summary: "摘要",
            transcript: "转录",
            notes: "笔记",
            untitled: "未命名笔记",
            empty: "（空）",
        },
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
        assert_eq!(ErrorText::NoAudioStored.to_string(), ErrorText::NoAudioStored.get(Locale::En));
    }

    #[test]
    fn settings_paths_use_the_catalogues_section_names() {
        assert!(ErrorText::MicPermissionRequired.get(Locale::Nb).contains("Innstillinger → Opptak"));
        assert!(ErrorText::MicPermissionRequired.get(Locale::ZhHans).contains("“设置”→“录音”"));
        assert!(webhook_turn_on(Locale::Nb).contains("Innstillinger → Generelt → Integrasjoner"));
    }

    #[test]
    fn policy_sources_are_named_in_the_interface_language() {
        assert_eq!(blocked(Locale::En, crate::org_policy::UNKNOWN_SOURCE), "Blocked by your organisation: processing stays on this Mac.");
        assert_eq!(blocked(Locale::Nb, "Northwind"), "Blokkert av Northwind: behandlingen skjer bare på denne Macen.");
        assert_eq!(blocked(Locale::ZhHans, "Northwind"), "已被 Northwind 阻止：处理仅在这台 Mac 上进行。");
        assert_eq!(blocked(Locale::ZhHans, crate::org_policy::UNKNOWN_SOURCE), "已被你的组织阻止：处理仅在这台 Mac 上进行。");
        assert_eq!(
            redate_past_retention(Locale::Nb, "Northwind", 30),
            "Blokkert av Northwind: notater slettes etter 30 dager."
        );
        assert_eq!(too_old_to_move(Locale::ZhHans, 1, None), "超过 1 天的笔记不能移到此工作区。");
    }

    #[test]
    fn a_raw_error_is_spliced_in_unchanged() {
        let e = "HTTP 500 from api.example.com";
        assert_eq!(transcription_failed(Locale::Nb, e), format!("Transkripsjonen mislyktes: {e}"));
        assert_eq!(transcription_failed(Locale::ZhHans, e), format!("转录失败：{e}"));
    }

    #[test]
    fn localize_finds_a_user_error_and_leaves_others_alone() {
        let e = anyhow::Error::new(UserError::Blocked { source: "Northwind".into() });
        assert_eq!(e.to_string(), "Blocked by Northwind: processing stays on this Mac.");
        assert_eq!(localize(Locale::Nb, &e), blocked(Locale::Nb, "Northwind"));
        let wrapped = anyhow::Error::new(ErrorText::CopilotTooSlow).context("summary");
        assert_eq!(localize(Locale::ZhHans, &wrapped), "Copilot 响应时间过长。");
        let raw = anyhow::anyhow!("HTTP 502 from x");
        assert_eq!(localize(Locale::Nb, &raw), "HTTP 502 from x");
    }

    #[test]
    fn llm_errors_keep_the_url_and_cause() {
        let e = UserError::LlmUnreachable { server: LlmServer::Ollama, url: "http://localhost:11434".into() };
        assert_eq!(e.text(Locale::En), "Couldn't reach http://localhost:11434. Is `ollama serve` running?");
        assert_eq!(e.text(Locale::ZhHans), "无法连接到 http://localhost:11434。`ollama serve` 是否正在运行？");
        let t = UserError::LlmTimeout { server: LlmServer::Custom, url: "https://x.ai/v1".into(), secs: Some(90) };
        assert_eq!(t.text(Locale::En), "Timed out after 90s waiting for https://x.ai/v1. Try again, or pick a faster model.");
        assert_eq!(t.text(Locale::Nb), "Fikk ikke svar fra https://x.ai/v1 innen 90 s. Prøv igjen, eller velg en raskere modell.");
    }

    #[test]
    fn merged_speakers_name_every_voice() {
        assert_eq!(
            speakers_merged(Locale::En, "Hege", &["Kari"]),
            "\"Hege\" and \"Kari\" were the same voice, so \"Hege\" was kept (more speech time). Rename the speaker to adjust."
        );
        assert_eq!(
            speakers_merged(Locale::Nb, "Hege", &["Kari", "Ola"]),
            "«Hege», «Kari» og «Ola» var samme stemme, så «Hege» ble beholdt (mest taletid). Gi taleren nytt navn for å endre det."
        );
    }

    #[test]
    fn export_labels_in_each_language() {
        assert_eq!(export_labels(Locale::Nb).transcript, "Transkripsjon");
        assert_eq!(export_labels(Locale::ZhHans).summary, "摘要");
        assert_eq!(export_labels(Locale::En).untitled, "Untitled note");
    }
}
