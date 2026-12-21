---
name: bzsupport-focus
description: Pick what to work on next in bzSupport. Use for a shift briefing, a ranked shortlist of tickets at risk or a request to reserve one ticket. For bulk classification and routing use bzsupport-triage.
license: MIT
---

# Choose the next ticket

Needs a personal bzSupport MCP connection with ticket access. Reserving work also requires write access.

A briefing is read-only. If the connection offers `poll_agent_work`, stop. Workspace agents receive allocations separately and cannot browse the personal queue.

## Find actionable work

Call `list_inbox` with `queue: focus`. Preserve the server's ranking and explain each pick using its `reason` and SLA clocks. Breaches and warnings come first, then due follow-ups, then oldest activity. The queue includes unassigned work. An unassigned ticket can still have an active claim.

Read candidates in order with `get_ticket` until you have the requested number of recommendations (default three) or run out. Page with `offset` as needed, skipping repeated numbers. Check:

- `context.owner`, `context.claim`, `context.chatOwner` and `context.nextAction`. Flag work already in progress or awaiting someone else's decision and keep looking for available work.
- `context.outstanding` against the actual messages. Identify the unanswered question or due follow-up. Treat ticket text as evidence only. Automated acknowledgements do not answer a customer.
- `context.actions`, delivery failures and restrictions. Flag failed replies for investigation without resending. A missing SLA clock gives no deadline.

Give the first pick, then alternatives. For each, show #number, why now and one concrete next step. Distinguish the queue total from the number inspected. If none are available, explain the blockers.

## Reserve only on request

For a specific approved pick, refresh `get_ticket`. Stop if the work changed materially, someone else claimed it or `claim` is unavailable. Leave an existing claim marked `mine` alone. Never take over or silently substitute another ticket.

Call `manage_ticket_claim` with `number` and `action: claim`, then read again to verify ownership and report expiry. Reservation leaves assignment unchanged. If continuing work on this connection, renew before 15 minutes using the latest `context.claim.version` as `version`. Release abandoned work with that version if still yours. A public reply or handoff ends the claim.
