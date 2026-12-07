# Run Mizuki on Linux

Mizuki uses Node.js 20+, PostgreSQL 14+, FFmpeg/FFprobe, yt-dlp and gallery-dl.
The Linux service runs as your user with systemd; it does not require sudo.

## Dependencies

On CachyOS/Arch, install system dependencies if they are missing:

```bash
sudo pacman -S --needed nodejs npm postgresql ffmpeg uv
uv tool install yt-dlp
uv tool install gallery-dl
```

PostgreSQL must already be initialized and running, with the role and database
configured in `.env`. See the database setup in the main README.

Install Node dependencies on Linux, even when copying an existing Windows checkout.
Native modules such as sharp need the Linux binaries:

```bash
npm ci --include=optional
```

With npm 12, Baileys' pinned libsignal Git dependency needs an explicit opt-in.
This command uses HTTPS for the GitHub dependency without changing global Git settings:

```bash
GIT_CONFIG_COUNT=1 \
GIT_CONFIG_KEY_0=url.https://github.com/.insteadOf \
GIT_CONFIG_VALUE_0=ssh://git@github.com/ \
npm ci --include=optional --allow-git=all
```

Keep your API keys and database credentials in `.env`. Replace any Windows paths:

```dotenv
FFMPEG_PATH=/usr/bin/ffmpeg
FFPROBE_PATH=/usr/bin/ffprobe
POSTGRES_BIN_DIR=/usr/bin
# Use your own absolute home directory:
YT_DLP_PATH=/home/YOUR_USER/.local/bin/yt-dlp
GALLERY_DL_PATH=/home/YOUR_USER/.local/bin/gallery-dl
```

For a new database run `npm run migrate`. For an existing database, check it with
`npm run db:check`. Then run `npm run doctor` and `npm test`.

## Foreground

```bash
npm run build
npm start
```

If necessary, scan the WhatsApp QR code. Stop with Ctrl+C before starting the service.
An existing paired `auth_state/` can be reused. Keep it private.

## Background service

```bash
npm run linux:setup
npm run linux:start
npm run linux:status
npm run linux:logs
```

Use `npm run linux:stop` to stop, or `npm run linux:restart` after changing `.env`.
The service uses the existing supervisor for crash recovery, rotating logs and
source watching. It refuses to start without a paired WhatsApp session.

Optional auto-start at login: `npm run linux:enable`. Undo with
`npm run linux:disable`; disabling auto-start does not stop a running bot.
This is a user service: it needs an active user manager. It is not configured to
run after logout. The project drive must be mounted before starting the service.
After moving the project or changing the Node executable, rerun `npm run linux:setup`.

To remove the service, stop and disable it, remove
`~/.config/systemd/user/mizuki.service`, then run `systemctl --user daemon-reload`.
