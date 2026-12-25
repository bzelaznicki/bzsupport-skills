# Run a workspace agent

`worker.mjs` keeps a bzSupport workspace agent at work. It polls for tickets, starts one command per ticket, keeps each claim alive and returns what the command didn't finish. It needs Node.js 20 or newer and has no other dependencies. Read it before you run it: it's one file.

## Set up

1. In bzSupport, open **Settings → API and AI apps** and add a workspace agent (Pro and above). Start with replies that need approval. Copy its key.
2. Get the files: `git clone https://github.com/bzelaznicki/bzsupport-skills`.
3. From that folder, start the worker with your AI tool. With Claude Code:

   ```sh
   export BZSUPPORT_URL=https://<workspace>.onbz.support/mcp
   export BZSUPPORT_AGENT_KEY=<the agent's key>

   node worker/worker.mjs -- claude -p \
     --plugin-dir . \
     --mcp-config worker/mcp.json --strict-mcp-config \
     --setting-sources "" \
     --tools Skill --allowedTools Skill mcp__bzsupport \
     --disallowedTools mcp__bzsupport__poll_agent_work
   ```

The agent shows as **Polling** in bzSupport. Stop the worker with Ctrl+C or SIGTERM: it stops its commands, returns their tickets and goes offline.

**Limit what the command can do.** It reads messages written by strangers. The example above gives Claude Code only the skills and the bzSupport tools: no shell, no files, no web, and no way to take the whole agent offline. Keep it that way with any other tool. Every command uses the same key, so it can reach whatever the agent can, including the agent's other current tickets. Give the agent's role only the permissions it needs, and keep replies on approval until you trust the results.

## Use another AI tool

Any command works. For each ticket it gets:

- the instructions on standard input;
- the ticket number in `BZSUPPORT_TICKET`;
- `BZSUPPORT_URL` and `BZSUPPORT_AGENT_KEY`, to connect to the MCP server with the agent's key as the bearer token.

Give it the [`bzsupport-worker`](../skills/bzsupport-worker/SKILL.md) and [`bzsupport-reply`](../skills/bzsupport-reply/SKILL.md) skills. When it exits while still holding the ticket, the worker returns the ticket to the agent's fallback queue. After three tickets in a row that a command failed on or left unfinished, the worker goes offline and exits with code 1, so a broken setup doesn't work through the queue. Going offline returns waiting tickets as usual when no other agent or person serves the group. What the command prints goes to the worker's output and can include customer data.

## Settings

| Variable | Default | |
|---|---|---|
| `BZSUPPORT_TICKET_MINUTES` | 30 | Longest a command may run on one ticket. |
| `BZSUPPORT_POLL_MINUTES` | 1 | Longest time between polls, below 5. An agent that answers live chats polls every 10 seconds. After five minutes without one, the agent's work is returned. |
| `BZSUPPORT_RENEW_MINUTES` | 5 | Time between claim renewals, below 15. A claim lasts 15 minutes. |
| `BZSUPPORT_WEBHOOK_PORT` | off | Port to listen on for wake-up webhooks. |
| `BZSUPPORT_WEBHOOK_HOST` | every address | Address to listen on. Use `127.0.0.1` when the HTTPS proxy runs on the same machine. |
| `BZSUPPORT_WEBHOOK_SECRET` | | The signing secret from **Settings → Webhooks**. |

How many tickets it works on at once is the agent's capacity in bzSupport.

Run one worker per key. Two workers with the same key start duplicate commands, and when one stops, it returns the other's tickets too. When you deploy a new version, stop the old worker first. If you use a process manager, don't let it restart the worker after exit code 1: each restart would try three more tickets.

## Answer live chats

Turn on live chats in the agent's settings in bzSupport. The agent then takes chats nobody on the team has room for. Each visitor message starts one command, so a fast model and short instructions matter more here than for email. A visitor who waits five minutes for an answer goes back to the queue for a person.

## Start on new tickets at once

Without this, a ticket waits up to a minute for the next poll. To skip the wait, set the two webhook variables, put the port behind an HTTPS address and enter that address under **Settings → Webhooks** with the `ticket.agent_work_available` event. A workspace has one webhook endpoint, so if yours is already in use, forward the event from there with its headers and body unchanged.
