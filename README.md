# OpenCode Telegram Bot

Telegram bot for controlling locally running OpenCode servers from a Telegram DM.

Each registered server maps to one repo/workspace.

## Features

- Telegram polling mode via Chat SDK
- Single allowed Telegram user
- Local `setup-cli` for registering OpenCode servers
- Switch server/repo from Telegram
- Switch or create OpenCode sessions from Telegram
- Send prompts to the active OpenCode session
- Abort the active session

Phase 1 does not include OpenCode permission approve/deny flows.

## Install

```bash
npm install
npm run build
```

## Setup

Run the interactive setup CLI:

```bash
npm run setup-cli -- setup
```

This writes config to:

```text
~/.config/opencode-telegram-bot/config.json
```

Runtime chat selections are stored in:

```text
~/.config/opencode-telegram-bot/runtime-state.json
```

## Server Registration

Add a server non-interactively:

```bash
npm run setup-cli -- server add --name work-repo --url http://127.0.0.1:4096
```

Optional basic auth via env var:

```bash
export WORK_REPO_OPENCODE_PASSWORD=your-password
npm run setup-cli -- server add \
  --name work-repo \
  --url http://127.0.0.1:4096 \
  --username opencode \
  --password-env WORK_REPO_OPENCODE_PASSWORD
```

Other CLI commands:

```bash
npm run setup-cli -- server list
npm run setup-cli -- server default work-repo
npm run setup-cli -- server remove work-repo
npm run setup-cli -- config-show
npm run setup-cli -- doctor
```

## Run

Start your local OpenCode servers first, then start the bot:

```bash
npm run build
npm run bot
```

## Telegram Commands

- `/start`
- `/help`
- `/current`
- `/servers`
- `/use <server>`
- `/sessions`
- `/new [title]`
- `/session <id>`
- `/abort`
- `/refresh`
- `/prompt <text>`

Plain text messages prompt the active session. If no session is active, the bot creates one automatically.

## Notes

- The bot only responds to the configured Telegram user ID.
- The Telegram adapter runs in polling mode.
- Buttons are provided for server switching, session switching, refresh, new session, and abort.
