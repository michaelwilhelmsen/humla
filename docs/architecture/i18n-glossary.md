# Interface glossary

Use the same word for the same thing everywhere. A term not listed here gets added here before it is used a second way. Words macOS has its own name for (System Settings, Finder, Keychain, Copy) follow macOS in that language.

| English | Norsk bokmål | 简体中文 |
|---|---|---|
| note | notat | 笔记 |
| notes (the library) | notater | 笔记 |
| meeting | møte | 会议 |
| calendar | kalender | 日历 |
| event (in a calendar) | hendelse | 日程 |
| Up next (the coming meetings) | Neste møter | 接下来 |
| meeting details | møtedetaljer | 会议详情 |
| invitee | invitert (inviterte) | 被邀请人 |
| organizer (of a meeting) | arrangør | 组织者 |
| full access (to the calendar) | full tilgang | 完全访问 |
| connect (the calendar) | koble til | 连接 |
| Home (the start page) | Hjem | 主页 |
| the Calendar app | Kalender-appen | “日历”App |
| recording (the act / the audio) | opptak | 录音 |
| take (one recording in a note) | opptak | 录音片段 |
| record / start recording | ta opp / start opptak | 录音 / 开始录音 |
| pause / resume | pause / fortsett | 暂停 / 继续 |
| transcript | transkripsjon | 转录 |
| transcribe | transkribere | 转录 |
| summary / summarize | sammendrag / oppsummere | 摘要 / 生成摘要 |
| template | mal | 模板 |
| speaker | taler | 说话人 |
| You (the mic speaker) | Du | 你 |
| Clean (transcript view) | Renskrevet | 整理版 |
| Verbatim | Ordrett | 逐字稿 |
| diarization / who spoke | taleridentifisering | 说话人识别 |
| folder | mappe | 文件夹 |
| Trash | papirkurv | 废纸篓 |
| workspace | arbeidsområde | 工作区 |
| Personal (workspace) | Personlig | 个人 |
| organisation | organisasjon | 组织 |
| department | avdeling | 部门 |
| member | medlem | 成员 |
| client (customer) | kunde | 客户 |
| private (note) | privat | 私密 |
| settings | innstillinger | 设置 |
| provider | leverandør | 服务提供商 |
| model | modell | 模型 |
| on-device | på enheten | 本机 |
| API key | API-nøkkel | API 密钥 |
| custom endpoint | eget endepunkt | 自定义端点 |
| vocabulary | ordliste | 词汇表 |
| language | språk | 语言 |
| Auto-detect | Oppdag automatisk | 自动检测 |
| export | eksporter | 导出 |
| import | importer | 导入 |
| webhook | webhook | Webhook |
| sign in / sign out | logg inn / logg ut | 登录 / 退出登录 |
| two-factor authentication | tofaktorautentisering | 双重验证 |
| recovery code | gjenopprettingskode | 恢复代码 |
| retention | lagringstid | 保留期限 |
| sync | synkronisering | 同步 |
| chat | chat | 聊天 |
| Match macOS | Følg macOS | 跟随 macOS |
| menu bar | menylinjen | 菜单栏 |
| microphone / system audio | mikrofon / systemlyd | 麦克风 / 系统音频 |
| mic / sys (recording bar's short stream labels) | mik / sys | 话筒 / 系统 |
| permission | tillatelse | 权限 |
| clean (the action) | renskriv | 整理 |
| turn (one speaker's lines) | replikk | 发言 |
| summary preset | sammendragsmal | 摘要模板 |
| prompt (instructions to a model) | instruks | 提示词 |
| suggested prompts (chat) | forslag | 建议 |
| term (in the vocabulary) | ord | 术语 |
| per-language override | overstyring per språk | 按语言覆盖 |
| embedding | embedding | 嵌入 |
| setup (getting Humla ready) | oppsett | 配置 |
| policy | retningslinje | 策略 |
| managed by | styrt av | 由…管理 |
| admin / owner / viewer | administrator / eier / leser | 管理员 / 所有者 / 查看者 |
| read-only | skrivebeskyttet | 只读 |
| plan (subscription) | abonnement | 方案 |
| seat | bruker | 席位 |
| billing | fakturering | 账单 |
| authenticator app | autentiseringsapp | 验证器 App |
| Keychain | nøkkelringen | 钥匙串 |
| copy (to the clipboard) | kopier | 拷贝 |
| Keep recorded audio | Behold lydopptak | 保留录音 |
| Recorded (note status) | Tatt opp | 已录音 |
| turn (chat usage quota) | spørsmål | 轮 |
| sidebar | sidepanelet | 边栏 |
| per month (prices) | /mnd. | 每月 |
| Team chat (a workspace's chat) | teamchat | 团队聊天 |
| speaker model (diarization) | talermodell | 说话人模型 |
| header (webhook, HTTP) | header | 标头 |
| base URL | basis-URL | 基础 URL |

## Style

- **Bokmål:**
  - Use moderate, everyday Bokmål, and address the user as "du".
  - Write button labels in the imperative ("Lagre", "Avbryt").
  - Use sentence case.
  - Write « » around quoted titles.
  - Avoid anglicisms where a common Norwegian word exists, but keep established terms like "chat" and "webhook".
  - Use a spaced en dash (" – "), never an em dash. Questions that confirm a delete or send start "Vil du …?".
- **简体中文:**
  - Use neutral, concise mainland usage and address the user as "你".
  - Use full-width punctuation and “ ” for quotes. Settings paths are written “设置”→“聊天”. No spaced em dashes: use Chinese punctuation instead.
  - Put a space between Chinese and Latin text or digits, as Apple's zh-Hans does (`打开 Humla`, `14 天`), but none next to full-width punctuation.
- **Both:**
  - Keep placeholders (`{name}`, `#`), markup tags (`<0>…</0>`), keyboard shortcuts and product names exactly as they are.
