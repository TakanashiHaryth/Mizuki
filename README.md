<div align="center">

<!-- Anime Header -->

<img src="https://media.tenor.com/EEbyku4nU8gAAAAi/rimuru-spin.gif" width="170" alt="Anime Character"/>
<img src="https://media1.tenor.com/m/ajHV0O5APUMAAAAC/rimuru-rimuru-tempest.gif" width="170" alt="Anime Character"/>
<img src="https://media1.tenor.com/m/T6cnb8csQAMAAAAC/%E3%81%A1%E3%82%87%E3%81%93%E3%81%88%E3%81%84-chocoeiru.gif" width="170" alt="Anime Character"/>

<br>

<img src="https://readme-typing-svg.herokuapp.com?font=Orbitron&size=32&duration=3500&pause=900&color=00BFFF&center=true&vCenter=true&width=750&lines=Mizuki+WhatsApp+Community+Bot;Powered+by+TypeScript+and+Gemini+AI;Admin.+AI.+Media.+Minigames.;Built+for+Modern+WhatsApp+Communities." alt="Mizuki Typing Introduction"/>

<br>

# 🌊 Mizuki — WhatsApp Community Bot

### 🤖 AI Assistant · 🛡️ Group Management · 🎮 Minigames · 🎬 Media Tools

<p>
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript"/>
  <img src="https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js"/>
  <img src="https://img.shields.io/badge/WhatsApp-25D366?style=for-the-badge&logo=whatsapp&logoColor=white" alt="WhatsApp"/>
  <img src="https://img.shields.io/badge/Gemini_AI-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white" alt="Gemini AI"/>
</p>

<p>
  <img src="https://img.shields.io/badge/License-MIT-00BFFF?style=flat-square" alt="MIT License"/>
  <img src="https://img.shields.io/badge/Language-English%20%7C%20Malay-7E22CE?style=flat-square" alt="Language Support"/>
  <img src="https://img.shields.io/badge/Status-Active_Development-22C55E?style=flat-square" alt="Development Status"/>
  <img src="https://img.shields.io/badge/Runtime-Node.js_20+-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js Version"/>
  <img src="https://img.shields.io/badge/Release-v1.2.1-00BFFF?style=flat-square" alt="Mizuki v1.2.1"/>
</p>

</div>

---

> Current release: **v1.2.1** — see [CHANGELOG.md](CHANGELOG.md) for details.

## 🌌 About Mizuki

**Mizuki** is an open-source WhatsApp community bot built with TypeScript and powered by Gemini AI.

It provides group administration tools, artificial intelligence, polls, media conversion, privacy controls, and simple minigames inside WhatsApp groups.

```text
╭──────────────────────────────────────────╮
│              MIZUKI SYSTEM               │
├──────────────────────────────────────────┤
│  🛡️ Group Administration                 │
│  🧠 Gemini AI Assistant                  │
│  📊 Interactive Polls                    │
│  🎬 Media Conversion                     │
│  🎮 Community Minigames                  │
│  🌐 English and Malay Support            │
╰──────────────────────────────────────────╯
```

> Mizuki is designed for modern WhatsApp communities that need administration, automation, entertainment, and AI assistance in one bot.

---

## ✨ Main Features

<table>
<tr>
<td width="50%" valign="top">

### 🛡️ Administration

Manage WhatsApp groups through structured admin commands.

* Remove group members
* Promote members
* Demote administrators
* Tag all members
* Delete messages
* Record administrative actions

</td>
<td width="50%" valign="top">

### 🧠 AI Chat

Communicate with Mizuki using natural language.

* Direct AI conversations
* User-specific context
* Group-specific context
* Rolling conversation memory
* Memory deletion and opt-out
* Per-group personality controlled by admins

</td>
</tr>

<tr>
<td width="50%" valign="top">

### 🎬 Media Tools

Convert and process WhatsApp media.

* Image to sticker
* Sticker to image
* Media to video
* Video to animated WebP sticker
* Sticker pack and author metadata
* Controlled processing queue
* Processing status reactions

</td>
<td width="50%" valign="top">

### 🎮 Community Tools

Add simple interactive features to groups.

* Poll creation
* Coin flipping
* Dice rolling
* Group information
* Member information
* Bot information and uptime

</td>
</tr>
</table>

---

## ⌨️ Commands

The command prefix can be changed using `BOT_PREFIX` inside the `.env` file.

The examples below use:

```env
BOT_PREFIX=!m
```

A space between the prefix and command is required, for example `!m help`.

### 🛡️ Admin Commands

| Command     | Description                                         |
| ----------- | --------------------------------------------------- |
| `!m kick`    | Remove a mentioned or replied member from the group |
| `!m promote` | Promote a member to group administrator             |
| `!m demote`  | Remove administrator privileges from a member       |
| `!m tagall`  | Mention all group members                           |
| `!m delete`  | Delete a replied message                            |
| `!m personality [sifat]` | View or change Mizuki's personality for the group |
| `!m settings` | View this group's AI, downloader, minigame and language settings |

When custom traits are set, Mizuki uses them for its speaking style instead of
forcing the default friendly tone. Changing traits or resetting to default starts
a new AI context revision for all members in that group. Older conversations are
retained but excluded from the new context; selecting a previously used personality
also starts fresh. Setting the same traits again does not reset context. Replies
already in progress stay attached to the revision under which they started.
`forgetme` still deletes the user's AI memory across all archived revisions.
This requires `npm run migrate`; on first upgrade, existing custom-personality
groups also start a fresh context without deleting their stored history.

Group admins can change one setting at a time:

```text
!m settings ai off
!m settings download off
!m settings minigame off
!m settings language en
```

Use `on` to enable a feature again and `language ms` for Bahasa Melayu.
`download` covers `yt`, `tt`, `ig`/`instagram` and `x`, including audio mode;
sticker/video conversions remain available. `ai off` blocks both the `ai` command
and the Mizuki wake word, while `forgetme`/`rememberme`/`privacy` remain available.
All features start enabled and the default language is `ms`. Settings apply only
to this group and to new commands; already-running work is not cancelled.

Settings are stored in PostgreSQL and survive restarts. Only a live group admin
can view/change them; the bot itself does not need admin privileges for settings.
Changes and their previous/new values are saved atomically in the admin audit log.
The language preference controls AI prompts, settings and router messages; legacy
command-specific messages/help remain mixed Malay/English for now.
Run `npm run migrate` before starting the updated bot. The explicit local check
`npm run test:db:settings` verifies persistence/isolation using temporary test rows
that it removes afterwards. Stop managed watch before running build-based checks.

### 🌐 General Commands

| Command        | Description                                 |
| -------------- | ------------------------------------------- |
| `!m help`       | Display the command menu                    |
| `!m ping`       | Check the bot response time                 |
| `!m infobot`    | Display Mizuki information and uptime       |
| `!m infogroup`  | Display information about the current group |
| `!m infomember` | Display information about a group member    |
| `!m owner`      | Display information about the bot owner     |
| `!m privacy`    | Display the AI memory and privacy policy    |

### 🧠 AI Commands

| Command             | Description                           |
| ------------------- | ------------------------------------- |
| `Mizuki, [message]` | Talk directly to Mizuki               |
| `!m ai [message]`    | Send a prompt to the configured AI    |
| `!m forgetme`        | Delete personal AI memory and opt out |
| `!m rememberme`      | Re-enable memory for new AI chats     |

### 📊 Utility Commands

| Command                                   | Description            |
| ----------------------------------------- | ---------------------- |
| `!m poll Question \| Option 1 \| Option 2` | Create a WhatsApp poll |

Example:

```text
!m poll Which game should we play? | MLBB | Genshin | HSR
```

### 🎮 Minigame Commands

| Command      | Description         |
| ------------ | ------------------- |
| `!m flipcoin` | Flip a virtual coin |
| `!m dice`     | Roll a virtual dice |

### 🎬 Media Commands

| Command     | Description                              |
| ----------- | ---------------------------------------- |
| `!m sticker` | Convert an image into a sticker          |
| `!m img`     | Convert a sticker into an image          |
| `!m tovideo` | Convert a GIF into an MP4 video          |
| `!m togif`   | Convert a video into an animated sticker |
| `!m status`  | Prepare a video/document video as an HD MP4 for WhatsApp Status |
| `!m yt <link>` | Download a public YouTube video (prefers up to 720p, with a compatible fallback) |
| `!m tt <link>` | Download a public TikTok HD video or every picture from a photo post |
| `!m ig <link>` | Download an Instagram video or multi-picture post |
| `!m x <link>` | Download a public X/Twitter video (prefers up to 720p, with a compatible fallback) |
| `!m yt audio <link>` | Download MP3 audio; `audio` also works with tt/ig/x |

`!m uptime` remains available as a backwards-compatible alias for `!m infobot`.
Media commands react with `⏳` while processing, then `✅` or `❌`.

To prepare a Status video, send or reply to a video/document video with
`!m status`. Compatible MP4/H.264/AAC sources are remuxed without re-encoding;
other formats are converted once to a high-quality MP4. Forward the returned
video to `My status`. WhatsApp may still compress it during the Status upload.

---

## 🧰 Technology Stack

<div align="center">

### Core Development

<p>
  <img src="https://skillicons.dev/icons?i=typescript,nodejs,postgres&theme=dark" alt="Core Technologies"/>
</p>

### Media and AI

<p>
  <img src="https://img.shields.io/badge/Baileys-WhatsApp_Web_API-25D366?style=for-the-badge&logo=whatsapp&logoColor=white" alt="Baileys"/>
  <img src="https://img.shields.io/badge/Google_Gen_AI-SDK-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white" alt="Google Gen AI"/>
  <img src="https://img.shields.io/badge/FFmpeg-Media_Processing-007808?style=for-the-badge&logo=ffmpeg&logoColor=white" alt="FFmpeg"/>
  <img src="https://img.shields.io/badge/Sharp-Image_Processing-99CC00?style=for-the-badge&logo=sharp&logoColor=white" alt="Sharp"/>
</p>

</div>

| Technology        | Purpose                        |
| ----------------- | ------------------------------ |
| TypeScript        | Primary programming language   |
| Node.js           | Bot runtime                    |
| Baileys           | WhatsApp Web connection        |
| PostgreSQL        | Persistent data storage        |
| Google Gen AI SDK | Gemini AI integration          |
| sharp             | Image processing               |
| ffmpeg            | Video and GIF processing       |
| node-webpmux      | WhatsApp sticker metadata      |
| pino              | Structured application logging |

---

## 📋 Requirements

Before installing Mizuki, make sure the system has:

* Node.js 20 or newer
* npm
* PostgreSQL 14 or newer
* ffmpeg
* yt-dlp
* gallery-dl
* Git
* A Gemini or OpenRouter API key
* A dedicated WhatsApp number

PostgreSQL can run locally during development or through a managed database
provider when Mizuki is deployed 24/7.

> A dedicated WhatsApp number is strongly recommended. Do not test an unofficial WhatsApp bot using an important personal or business account.

### Check Node.js

```powershell
node --version
npm --version
```

### Check ffmpeg

```powershell
ffmpeg -version
```

After installing ffmpeg using `winget`, close and reopen PowerShell before running the version command.

### Install and check yt-dlp

```powershell
winget install --exact --id yt-dlp.yt-dlp
yt-dlp --version
```

Close and reopen PowerShell after installation if `yt-dlp` is not immediately recognized.

### Install and check gallery-dl

```powershell
winget install --exact --id mikf.gallery-dl
gallery-dl --version
```

`gallery-dl` handles TikTok/Instagram/X posts containing several pictures or videos.
Some posts are hidden behind platform login. To explicitly allow a dedicated
browser session, set `GALLERY_DL_COOKIES_BROWSER=opera` (or `chrome`/`edge`/`firefox`)
in `.env`. Do not use an important personal account for automated downloads.
Any group member who can use a social command can request media visible to that
browser session, so keep this setting blank unless the bot runs in a trusted group.
On Windows, close the selected browser fully if Mizuki reports that its cookies
database is locked, then retry the command.

### Optional free TikTok API fallbacks

TikTok may reject both local downloaders with a JavaScript challenge and HTTP
403. Mizuki uses this order for `!m tt`: `yt-dlp/gallery-dl → SocialKit → TikWM`.
Local tools stay first so successful downloads do not consume API credits.
Create a free SocialKit API key at https://www.socialkit.dev/ and add it to `.env`:

```env
SOCIALKIT_API_KEY=your_socialkit_key_here
TIKWM_FALLBACK_ENABLED=true
```

SocialKit offers a free tier at the time of writing, but its limits and pricing may
change; check the provider dashboard before relying on it. Mizuki requests 720p MP4
(or MP3 for `!m tt audio`), validates the temporary provider URL, and still enforces
its configured media size and duration limits. The provider receives the public
TikTok link submitted by the WhatsApp user. Keep this key private and never commit
`.env`. Successful fallback requests from group members may consume the shared
provider quota; leave `SOCIALKIT_API_KEY` blank if you do not want to use a
third-party service. If SocialKit is unavailable or its quota is exhausted,
TikWM is tried automatically without an API key. Set `TIKWM_FALLBACK_ENABLED=false`
to disable it. Both providers receive the public TikTok link submitted by the user.
`DOWNLOAD_TIMEOUT_MS` is one overall deadline shared by local tools and both APIs,
so a failed provider cannot restart the full timeout for the next fallback.

---

## 🚀 Installation

For CachyOS/Arch and Linux background operation, see [Linux setup](docs/LINUX.md).

### 1. Clone the Repository

```powershell
git clone https://github.com/TakanashiHaryth/Mizuki.git
cd Mizuki
```

### 2. Install Dependencies

```powershell
npm install
```

### 3. Configure Environment Variables

Copy `.env.example` to `.env`.

```powershell
Copy-Item .env.example .env
```

On Linux or macOS:

```bash
cp .env.example .env
```

Open `.env` and configure the required values:

```env
BOT_PREFIX=!m

GEMINI_API_KEY=your_gemini_api_key
# Optional free fallback, used only for temporary Gemini failures
OPENROUTER_API_KEY=your_openrouter_api_key
OPENROUTER_MODEL=openrouter/free
AI_FALLBACK_ENABLED=true

DATABASE_URL=postgresql://mizuki:your_strong_password@localhost:5432/mizuki_bot
# For a hosted database, paste the private PostgreSQL URL supplied by the provider.
# DATABASE_SSL=true only if the provider requires TLS and its URL has no sslmode.
DATABASE_SSL=false
DATABASE_SSL_REJECT_UNAUTHORIZED=true

LOG_RETENTION_DAYS=90

# Leave blank when pg_dump and psql are in PATH
POSTGRES_BIN_DIR=
DB_BACKUP_DIR=backups
DB_BACKUP_RETENTION_DAYS=30

STICKER_PACK_NAME=Mizuki
STICKER_AUTHOR=Mizuki Bot
```

> Never commit the real `.env` file to GitHub.

Keep `.env.example` inside the repository because it acts as a safe configuration template for other developers.

Run `npm run doctor` after configuration to verify FFmpeg, download tools,
PostgreSQL client/database connectivity, WhatsApp session state and AI provider readiness.

### 4. Create the Database

Open `psql` as the local PostgreSQL administrator:

```powershell
psql -U postgres
```

Then run:

```sql
CREATE ROLE mizuki WITH LOGIN PASSWORD 'your_strong_password';
CREATE DATABASE mizuki_bot OWNER mizuki ENCODING 'UTF8';
\q
```

Do not run Mizuki with the PostgreSQL `postgres` superuser. For 24/7 hosting,
use the provider's private `DATABASE_URL`; Mizuki supports it directly. Existing
MySQL data is not copied automatically, so keep the old database or backup until
you have confirmed PostgreSQL works. Remove the old `DB_HOST`, `DB_PORT`,
`DB_USER`, `DB_PASSWORD` and `DB_NAME` entries because they are no longer used.
The 24/7 host must also keep `auth_state/` on a private persistent volume or the
WhatsApp link will need to be scanned again after a redeploy.

### 5. Run Database Migrations

```powershell
npm run migrate
```

### 6. Run Tests

```powershell
npm test
```

### 7. Start Mizuki

```powershell
npm run dev
```

### 8. Configure Mizuki's Personality

Personality is stored in PostgreSQL for each group and can only be changed by a
group admin:

```text
!m personality
!m personality ceria, lembut dan suka bergurau
!m personality reset
```

The built-in default identifies Mizuki as a cheerful, helpful WhatsApp
assistant for group admins. No personality setting is required in `.env` and no
`personality.md` file is used.

Scan the QR code using:

```text
WhatsApp
└── Settings
    └── Linked devices
        └── Link a device
```

The authentication session is stored inside:

```text
auth_state/
```

Run only one Mizuki process for each `auth_state/` directory. Mizuki creates an
ignored `.mizuki.lock` file and blocks duplicate startup automatically to avoid
WhatsApp `440 conflict / replaced` reconnect loops.

The QR code does not need to be scanned again as long as:

* The `auth_state/` folder remains available
* The linked WhatsApp session is still active
* The account has not logged out
* WhatsApp has not invalidated the session

---

## 💾 PostgreSQL Backup and Restore

Mizuki detects standard PostgreSQL installations on Windows automatically. If
`pg_dump` and `psql` are elsewhere, set `POSTGRES_BIN_DIR` inside `.env`.

```powershell
# Create and list compressed backups
npm run db:backup
npm run db:list

# Verify backup integrity and check all database tables
npm run db:verify -- latest
npm run db:check

# Restore the latest backup
npm run db:restore -- latest --yes
```

Backups use `.pg.sql.gz` with a SHA-256 checksum so old MySQL dumps cannot be
selected accidentally. Before a restore, Mizuki creates a `pre-restore` backup
automatically. Stop the bot before restoring data.

The `backups/` directory contains private user data and must never be uploaded to
GitHub or public cloud storage.

---

## 📁 Project Structure

```text
Mizuki/
├── auth_state/              # Private WhatsApp session (ignored)
├── backups/                # Private PostgreSQL backups (ignored)
├── dist/                   # Compiled output (ignored)
├── src/
│   ├── connection/         # Baileys session and reconnect logic
│   ├── data/               # Migration, database and repositories
│   ├── handlers/           # Admin, AI, general, media and utility commands
│   ├── llm/                # Gemini adapter
│   ├── media/              # Image, video and sticker processing
│   ├── router/             # Parser and command routing
│   ├── services/           # Permissions, limits, logging and queues
│   ├── tools/              # PostgreSQL backup/restore CLI
│   ├── config.ts           # Environment configuration
│   └── index.ts            # Application entry point
├── tests/                  # Automated tests
├── .env.example            # Safe environment template
├── .gitignore
├── CHANGELOG.md
├── SECURITY.md             # Security checklist
├── package.json
├── tsconfig.json
└── README.md
```

> The exact project structure may change as Mizuki continues to develop.

---

## 🌐 Multilingual Support

Mizuki currently contains a mixture of:

* 🇬🇧 English
* 🇲🇾 Malay

Messages are currently written directly in the handlers. Per-user/per-group
language selection and a centralized translation system are planned but are not
implemented yet.

---

## 🔐 Security and Privacy

Mizuki handles WhatsApp authentication, user-generated content, AI memory, and database information. Security must not be treated as optional.

### Protected Files

The following files and directories must remain excluded from Git:

```gitignore
.env
.env.*
auth_state/
backups/
dist/
logs/
node_modules/
```

### WhatsApp Authentication

The `auth_state/` folder provides access to the connected WhatsApp session.

Never:

* Upload it to GitHub
* Share it with another person
* Store it in public cloud storage
* Send it through Discord or WhatsApp
* Include it inside public deployment archives

On Linux, Mizuki sets session folders and files to:

```text
Folder permission: 0700
File permission:   0600
```

On Windows, access depends on the Windows account ACL configuration.

### AI Memory

AI memory is:

* Isolated by user
* Isolated by WhatsApp group
* Stored as a rolling context window
* Limited to required conversational context
* Deletable by the user

Users can inspect the privacy policy using:

```text
!m privacy
```

Users can delete their memory and opt out using:

```text
!m forgetme
```

They can enable memory again for future conversations using `!m rememberme`.

### Rate Limiting and Media Queue

AI commands use per-user limits to reduce:

* Spam
* API abuse
* Excessive AI provider usage

AI input and response text have no Mizuki-level length cap. Provider context
windows and WhatsApp message limits still apply. AI provider requests time out
after `AI_TIMEOUT_MS` (default `20000`) so group replies do not hang too long.
With fallback available, the first provider instead has up to
`AI_PRIMARY_TIMEOUT_MS` (default `10000`, capped by `AI_TIMEOUT_MS`). A single
provider retains the full timeout. Each attempt has a cancellation signal and
an outer deadline; Gemini SDK retries are disabled so fallback is not delayed
by hidden retries. These are client-side deadlines, not a guarantee that the
provider stops processing or charging for an already submitted request.
When both API keys are set, Gemini is tried first. OpenRouter is used only for
rate limits, timeouts, network errors or temporary provider failures. Permanent
errors such as an invalid API key do not trigger fallback. Set
`AI_FALLBACK_ENABLED=false` to prevent Gemini content from being sent to
OpenRouter. When fallback is enabled, the current message, conversation memory
and system instructions may be routed to a third-party free model.

The bot writes one `AI response timing` / `ai_latency` summary to its normal
logs per AI command. It includes a random trace ID, command/user queue waits,
database/memory stages, individual provider durations/outcomes, outbound pacing
and WhatsApp send time. No message text, identity, prompt, key or raw provider
error is included in this summary. Time starts when the bot queues the incoming
command, not when the person sends it; WhatsApp delivery/read receipts are not
measured. No typing notification is sent.

Media conversion commands have no per-user usage limit. By default, Mizuki
processes one conversion at a time while later requests wait in a bounded queue.
This resource guard can be configured or disabled in `.env`:

```env
# Smooth animated stickers (8-30 FPS)
ANIMATED_STICKER_FPS=30
ANIMATED_STICKER_COMPRESSION_LEVEL=4

# Resource controls
MEDIA_QUEUE_ENABLED=true
MEDIA_MAX_CONCURRENT=1
MEDIA_MAX_QUEUE=8
FFMPEG_THREADS=0
STATUS_MAX_FILE_SIZE_MB=64
STATUS_MAX_DURATION_SECONDS=300
STATUS_PROCESSING_TIMEOUT_SECONDS=300

# Random pacing between social downloads
DOWNLOAD_DELAY_MIN_SECONDS=5
DOWNLOAD_DELAY_MAX_SECONDS=10
```

The default `ANIMATED_STICKER_FPS=30` gives the smoothest motion; use `24` for
a size/quality balance. Set `MEDIA_QUEUE_ENABLED=false` to bypass the queue.
`FFMPEG_THREADS=0` allows FFmpeg to choose all available CPU threads; use a
positive number such as `2` to reduce CPU use. Disabling the queue can cause
several conversions to consume CPU and memory simultaneously. Social downloads
remain serial and wait a random 5-10 seconds after the previous job before
starting, even if the conversion queue is disabled. Set both download delay
values to `0` to disable only the pause.

### Media Validation

Media files are checked:

1. Using metadata before download
2. Again after the download is complete
3. Before being processed by sharp or ffmpeg

When enabled, ffmpeg and sharp tasks are processed through the configured queue.

### Log Retention

Old command usage logs and administrative action logs are removed according to:

```env
LOG_RETENTION_DAYS=90
```

The default retention period is 90 days.

Before pushing the project to GitHub, follow the security checklist in [SECURITY.md](SECURITY.md).

---

## ⚠️ WhatsApp Notice

This project uses **Baileys**, an unofficial WhatsApp Web library.

It is not an official WhatsApp Business API integration.

Because of this:

* WhatsApp updates may break some functionality
* Linked sessions may expire
* Commands may stop working after protocol changes
* The connected WhatsApp account may be restricted
* The connected WhatsApp account may be banned

Use a dedicated WhatsApp number and avoid:

* Spam
* Mass unsolicited messages
* Aggressive automation
* Repeated group actions
* Rapid command execution
* Bulk messaging
* Abusive mention commands
* Unapproved promotional messages

The developers and contributors are not responsible for account restrictions caused by improper usage.

---

## 🗺️ Development Roadmap

### Windows background operation

After building with `npm run build`, run `npm run windows:setup` once. It installs
two Windows Task Scheduler tasks for the current user without saving a Windows
password. `Mizuki-DailyBackup` runs daily at 03:00 computer local time, verifies
the SHA-256 checksum and gzip contents, and applies `DB_BACKUP_RETENTION_DAYS`
(default 30). If the PC is asleep/off, the missed backup runs when available.
These tasks require the Windows user to be logged in.

`Mizuki-Bot` is installed **disabled**. Pair a fresh WhatsApp session with
`npm start`, stop the foreground bot with Ctrl+C, then run `npm run windows:enable`.
The bot starts hidden immediately and on future Windows logins. The supervisor
restarts crashes with a 2–60 second backoff and refuses to start without a
registered WhatsApp session. A logged-out session stops the supervisor and needs
manual pairing. `npm run windows:disable` prevents future automatic starts;
it does not stop an already running process. Use `npm run windows:stop` to stop
the owned supervisor/child process tree and disable auto-start. Use
`npm run windows:restart` to restart the managed bot safely.

Check tasks with `npm run windows:status`. To remove stopped tasks, run
`powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows-tasks.ps1 -Action Remove`.
No service runs when the user is signed out; 24/7 unattended server deployment
requires a different service configuration.

The supervisor saves logs in `logs/bot.log` and `logs/backup.log`. Each keeps
one 10 MB active file and five archives by default (about 60 MB per stream).
Configure `LOG_DIRECTORY`, `LOG_FILE_MAX_MB` and `LOG_FILE_ARCHIVES` if needed.
Foreground `npm start` still prints to the terminal for QR pairing. Logs and
backups contain private account data; keep them out of public uploads.

Media conversion now invokes FFmpeg directly with time limits and local-file
protocol restrictions; the unsupported `fluent-ffmpeg` wrapper is no longer used.

Managed mode watches TypeScript/JSON files under `src`, `tsconfig.json`,
`package.json` and `package-lock.json` by default (`BOT_WATCH_ENABLED=true`).
After saves settle, it compiles into `.mizuki-build/` without modifying the running
`dist/`. Failed compilation keeps the previous bot running; a successful build
stops the bot through IPC, replaces the compiled output and starts the bot again.
If more edits arrive during compilation, the outdated build is discarded and the
latest source is built. Expect a short WhatsApp reconnection after successful saves.

Changes to `.env` or Windows scripts need `npm run windows:restart`; `.env` is
excluded from watch. Changes to the supervisor/watcher implementation take effect
after restarting the supervisor too. Dependency changes still require `npm install`
or `npm ci`. Avoid manually running `npm test`/`npm run build` during a watch rebuild,
as these commands also write `dist/`. To disable watch, set `BOT_WATCH_ENABLED=false`
in `.env` and restart. Build results appear in `logs/bot.log`.

`npm test` includes real media conversions, log rotation, crash recovery and
corrupt gzip verification. GitHub Actions runs these checks and dependency audit
on pushes and pull requests; no production secrets or real WhatsApp session are
needed. The workflow starts only after this file is uploaded to GitHub.

* [x] WhatsApp connection through Baileys
* [x] TypeScript command system
* [x] Group administration tools
* [x] Basic group information commands
* [x] Gemini AI integration
* [x] AI memory controls
* [x] Poll creation
* [x] Media conversion
* [x] Simple minigames
* [x] Mixed English and Malay command messages
* [x] Per-group AI, downloader and minigame switches with language preferences for AI/settings
* [ ] Per-user/per-group language preference and translation system
* [ ] Web-based administration dashboard
* [ ] Command permission configuration
* [ ] Custom welcome and goodbye messages
* [ ] Warning and moderation system
* [ ] Scheduled group announcements
* [ ] Anti-link protection
* [ ] Anti-spam protection
* [ ] Additional minigames
* [ ] Plugin-based command system
* [x] PostgreSQL support
* [ ] Official WhatsApp API compatibility research

---

## 🤝 Contributing

Contributions are welcome.

### Contribution Workflow

1. Fork the repository
2. Create a new branch
3. Make the required changes
4. Add or update tests
5. Run the test suite
6. Commit the changes
7. Push the branch
8. Open a pull request

```powershell
git checkout -b feature/new-feature
git add .
git commit -m "feat: add new feature"
git push origin feature/new-feature
```

Use clear commit messages such as:

```text
feat: add warning command
fix: prevent duplicate poll options
docs: improve installation guide
refactor: separate media processing service
test: add admin permission tests
```

---

## 🐛 Bug Reports

When reporting a bug, include:

* Operating system
* Node.js version
* Mizuki version or commit
* Error message
* Relevant logs
* Steps to reproduce the problem
* Expected result
* Actual result

Do not include:

* Gemini API keys
* Database passwords
* `.env` contents
* WhatsApp authentication files
* Personal WhatsApp numbers
* Private group messages

---

## 📜 License

Mizuki is licensed under the [MIT License](LICENSE).

```text
MIT License

You may use, modify, distribute, and build upon this project
according to the conditions of the MIT License.
```

---

## 👨‍💻 Developer

<div align="center">

### Built by TakanashiHaryth

<p>
  <a href="https://github.com/TakanashiHaryth">
    <img src="https://img.shields.io/badge/GitHub-TakanashiHaryth-181717?style=for-the-badge&logo=github&logoColor=white" alt="GitHub"/>
  </a>
</p>

> “Life is like a GitHub repository. No progress happens until you make a commit.”

</div>

---

<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=gradient&customColorList=12,20,24&height=120&section=footer" width="100%" alt="Footer"/>

### Thanks for visiting Mizuki.

**Admin · Automate · Communicate · Protect**

⭐ Star the repository if Mizuki is useful to your community.

</div>
