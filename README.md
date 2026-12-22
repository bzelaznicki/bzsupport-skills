# bzSupport skills

[Agent Skills](https://agentskills.io) for working a [bzSupport](https://onbz.support) helpdesk through its MCP server.

| Skill | What it does |
|---|---|
| [`bzsupport-focus`](skills/bzsupport-focus/SKILL.md) | “What should I work on next?” Checks ranked tickets for SLA risk, unanswered messages and active claims. Reserves a ticket on request. |
| [`bzsupport-handoff`](skills/bzsupport-handoff/SKILL.md) | “Ask Billing to check both charges by Friday at noon.” Records who acts next and when, keeping the ticket owner in place. |
| [`bzsupport-review`](skills/bzsupport-review/SKILL.md) | “Which replies need my approval?” Checks saved proposals in My handoffs. You can edit, return or explicitly approve a reply for sending. |
| [`bzsupport-triage`](skills/bzsupport-triage/SKILL.md) | Reads an inbox queue or saved view, proposes a category, priority, assignee or group and tags for each ticket, and applies them once you approve. |
| [`bzsupport-reply`](skills/bzsupport-reply/SKILL.md) | Drafts a reply to a ticket from the conversation, the customer's history, the knowledge base and your canned replies, and sends it once you approve the wording. |
| [`bzsupport-worker`](skills/bzsupport-worker/SKILL.md) | One full work cycle for a workspace agent: read the allocated ticket, find the answer, then reply, propose a reply, ask a person or return it. |
| [`bzsupport-report`](skills/bzsupport-report/SKILL.md) | Reports on a period: volume, response and resolution times, SLA breaches, satisfaction and the busiest topics, compared with the period before. Read-only. |
| [`bzsupport-kb-gaps`](skills/bzsupport-kb-gaps/SKILL.md) | Finds questions customers keep asking that the knowledge base doesn't answer well, and drafts articles from the answers agents already gave. Nothing is published, and a live article changes only once you approve the new text. |

On personal connections, you approve ticket changes and customer replies. Publishing articles stays with you in the app. Workspace agents can use the reply and handoff skills on allocated tickets under their configured policy. Their role and ticket access decide which customers, articles and earlier tickets they can look up. Each agent's rules decide which replies it sends without approval and which statuses and fields it may set. Only a designated human reviewer can approve a saved reply.

## Connect the MCP server

The skills call the bzSupport MCP server, so connect it first. Each workspace has its own server at `https://<workspace>.onbz.support/mcp`. Your assistant signs in with OAuth and acts as you, with your permissions, in that workspace only. MCP access over OAuth comes with every plan, with no per-call fees.

- **Claude Code:** `claude mcp add --transport http bzsupport https://<workspace>.onbz.support/mcp`
- **Claude (web and desktop):** Settings → Connectors → Add custom connector, with the same URL.

## Run a workspace agent

A workspace agent takes tickets by itself, under its own name, with its own MCP key (Pro and above). [`worker/`](worker/README.md) has a small script that keeps one running with any AI command-line tool, for example Claude Code.

## Install the skills

- **Claude Code:**
  ```
  /plugin marketplace add bzelaznicki/bzsupport-skills
  /plugin install bzsupport@bzsupport
  ```
- **Other agents that read Agent Skills:** `npx skills add bzelaznicki/bzsupport-skills`, or copy the `skills/` folders to where your agent loads skills.
- **Claude (web and desktop):** download a skill's folder as a zip and upload it under Settings → Capabilities → Skills.

bzSupport also lists the skills at `https://onbz.support/.well-known/agent-skills/index.json`.

## Contributing

This repository is a read-only mirror: changes made here are overwritten. To suggest a change or report a problem, open an issue.
