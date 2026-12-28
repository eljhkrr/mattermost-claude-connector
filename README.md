# Mattermost connector for Claude

A small MCP server that runs on your machine and lets Claude read, search and (if you allow it) post in a self-hosted Mattermost. Claude starts it when needed; it opens no port and talks only to your Mattermost server. Whatever Claude reads through it becomes part of your Claude conversation.

This is an independent project, not made or endorsed by Mattermost or Anthropic.

- Works with a personal account or a bot, on your own server or a local test one
- Read-only unless you turn posting on
- The token stays in one local file and is sent only to your Mattermost server

## Quick start

You need Git and Node 20.12 or newer. To try it without touching a real server, you also need Docker with Compose.

```bash
git clone https://github.com/eljhkrr/mattermost-claude-connector.git
cd mattermost-claude-connector
npm install
npm run local:up    # local test server; or set up your own, below
npm run check
npm run register    # adds it to the Claude desktop app
```

Quit and reopen Claude, then ask: *"Use Mattermost to list my channels."*

Developed and tested on Linux with Mattermost Team Edition 12.1.2. macOS and Windows paths are included but untested.

## 1. Choose a server

### Your existing Mattermost

1. Copy `.env.example` to `.env`, run `chmod 600 .env`, and set `MATTERMOST_URL`.
2. Get a token and put it in `MATTERMOST_TOKEN`:
   - **Your own account:** Profile > Security > Personal Access Tokens. Claude sees what you see and posts as you.
   - **A bot:** Integrations > Bot Accounts. Posts are clearly from the bot. Add it to your team, and to each private channel it should read.

   If you don't see either option, a system admin has to enable it in the System Console under Integrations.
3. Run `npm run check`.

Avoid a system admin token: Claude would get everything an admin can read.

### A local test server

```bash
npm run local:up
```

This starts Mattermost 12.1.2 and Postgres in Docker at http://localhost:8065, reachable from this machine only. It creates an admin, a team called `local` and a `claude` bot, then writes `.env` for you. It never overwrites a `.env` that points somewhere else. The admin password is in `.env.local-server`.

- Stop it: `npm run local:stop`. It does not start by itself after a reboot.
- Delete it **with all its data**: `docker compose --env-file .env.local-server down -v`, then remove `.env.local-server`.
- Port 8065 taken: `LOCAL_PORT=8066 npm run local:up` on the first run.

## 2. Connect Claude

**Desktop app** (chat and local Code tab sessions):

```bash
npm run register
```

This adds a `mattermost` entry to `claude_desktop_config.json` and keeps a copy of the previous file. Quit and reopen the app. `npm run unregister` undoes it. Run `register` again if you move this folder or change Node versions.

**Claude Code in a terminal** has its own settings:

```bash
claude mcp add --scope user mattermost -- node "$PWD/src/index.js"
```

## Tools

| Tool | What it does |
| --- | --- |
| `whoami` | Connected account, teams, whether posting is on |
| `list_channels` | Joined channels, or search visible ones by name |
| `list_unread` | Channels with unread messages and mentions |
| `read_channel` | Recent messages in a channel or direct message |
| `read_thread` | A whole thread, from an ID or permalink |
| `search_messages` | Search, with `from:`, `in:`, `before:` and so on |
| `search_users` | Find people |
| `post_message` * | Post, reply, or send a direct message |
| `add_reaction` * | React with an emoji |

\* Only when `MATTERMOST_ALLOW_WRITES=true`. The local test setup turns this on; `.env.example` leaves it off. Restart Claude after changing `.env`.

`@all`, `@channel` and `@here` are refused unless Claude explicitly sets `notify_everyone`. Editing, deleting and file contents are not supported.

## Problems

- **Certificate errors** with a private CA: add `"env": {"NODE_EXTRA_CA_CERTS": "/path/to/ca.pem"}` to the `mattermost` entry. For `npm run check`, set the same variable in the shell.
- **"Mattermost redirected the request":** the URL is not exact, or a single sign-on proxy sits in front of the API.
- **A channel is not found:** the account cannot see it. Add the account to it.

## Security

- Messages are written by other people and could contain text meant to steer Claude. The connector tells Claude to treat them as information only, but that is not a guarantee. Keep posting off unless you need it, and review what Claude is about to post.
- Use a bot or account with only the access Claude needs, and revoke its token in Mattermost when you stop using it.
- `.env` and `.env.local-server` hold secrets and are ignored by Git. Don't commit or share them.
- The Docker setup is for local testing, not for hosting Mattermost for a team.

## Tests

`npm test` needs nothing running. `npm run test:live` uses the local test server and archives the channels it creates.

## License

[MIT](LICENSE)
