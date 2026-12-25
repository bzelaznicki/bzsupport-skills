#!/usr/bin/env node
/**
 * Keeps a bzSupport workspace agent at work: polls for tickets, starts one
 * command per ticket, keeps its claim alive and returns what it didn't finish.
 * Needs Node.js 20 or newer and nothing else. See README.md.
 */
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import process from 'node:process';
import { setTimeout as wait } from 'node:timers/promises';

const env = process.env;
// The command has no use for the webhook secret.
const commandEnv = { ...env };
delete commandEnv.BZSUPPORT_WEBHOOK_SECRET;
const separator = process.argv.indexOf('--');
const command = separator === -1 ? [] : process.argv.slice(separator + 1);
const minutes = (name, fallback, limit = Infinity) => {
    const value = Number(env[name] || fallback);

    if (!(value > 0 && value < limit)) {
        fail(
            `${name} must be a number of minutes above 0${limit === Infinity ? '' : ` and below ${limit}`}.`,
        );
    }

    return value * 60_000;
};

if (!env.BZSUPPORT_URL || !env.BZSUPPORT_AGENT_KEY || command.length === 0) {
    fail(
        'Usage: BZSUPPORT_URL=https://<workspace>.onbz.support/mcp BZSUPPORT_AGENT_KEY=... node worker.mjs -- <command> [arguments]',
    );
}

if (
    Boolean(env.BZSUPPORT_WEBHOOK_PORT) !==
    Boolean(env.BZSUPPORT_WEBHOOK_SECRET)
) {
    fail(
        'Set both BZSUPPORT_WEBHOOK_PORT and BZSUPPORT_WEBHOOK_SECRET, or neither.',
    );
}

// Five minutes without a poll returns the agent's work.
const pollEvery = minutes('BZSUPPORT_POLL_MINUTES', 1, 5);
// Claims last 15 minutes.
const renewEvery = minutes('BZSUPPORT_RENEW_MINUTES', 5, 15);
const ticketTimeout = minutes('BZSUPPORT_TICKET_MINUTES', 30);

/** Largest webhook accepted, in bytes. */
const MAX_WEBHOOK = 1_000_000;

/** Tickets in a row a command failed on or left unfinished before the worker stops. */
const MAX_FAILURES = 3;

/** Ticket number => { child, done, goneSince }. */
const running = new Map();
let failures = 0;
let stopping = false;
let polling = null;
/** Sooner than pollEvery while the agent answers live chats. */
let nextPoll = pollEvery;
let pollAgain = false;
let timer = null;

function fail(message) {
    console.error(message);
    process.exit(1);
}

function log(message) {
    console.log(`${new Date().toISOString()} ${message}`);
}

async function call(tool, args = {}) {
    const response = await fetch(env.BZSUPPORT_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${env.BZSUPPORT_AGENT_KEY}`,
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: tool, arguments: args },
        }),
        // A redirect would send the key somewhere else.
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
    });

    if (response.status === 401) {
        throw Object.assign(
            new Error(
                'The key was refused. It was replaced, expired or disconnected.',
            ),
            { fatal: true },
        );
    }

    if (!response.ok) {
        throw new Error(`${tool} answered ${response.status}.`);
    }

    const { result, error } = await response.json();

    if (error || result?.isError || !result?.structuredContent) {
        throw Object.assign(
            new Error(
                `${tool} failed: ${error?.message ?? result?.content?.[0]?.text ?? 'no result'}`,
            ),
            { refused: true },
        );
    }

    return result.structuredContent;
}

/**
 * The claim this worker holds on the ticket, if any. An agent limited to its
 * current tickets can't read one it has finished.
 */
async function heldClaim(number) {
    try {
        const { context } = await call('get_ticket', { number });

        return context.claim?.mine ? context.claim : null;
    } catch (error) {
        if (error.refused) {
            return null;
        }

        throw error;
    }
}

async function renew(number) {
    const claim = await heldClaim(number);

    if (claim) {
        await call('manage_ticket_claim', {
            number,
            action: 'renew',
            version: claim.version,
        });
    }
}

/**
 * Returns unfinished work to the fallback queue, or the same ticket would start
 * over at the next poll. A claim with another id is a new allocation: the
 * customer answered while the command was finishing. That one is still to do.
 */
async function release(number, claimId, onSend) {
    const claim = await heldClaim(number);

    if (claim?.id !== claimId) {
        return false;
    }

    onSend();
    await call('manage_ticket_claim', {
        number,
        action: 'release',
        version: claim.version,
    });

    return true;
}

/** Whether the command left the ticket unfinished. Tries a few times. */
async function returnUnfinished(number, claimId) {
    let sent = false;

    for (let attempt = 1; ; attempt++) {
        try {
            const released = await release(number, claimId, () => {
                sent = true;
            });

            // An earlier try can have worked although its answer was lost.
            return released || sent;
        } catch (error) {
            log(`#${number} not returned: ${error.message}`);
            // Only a lost answer leaves open whether the ticket was returned.
            sent &&= !error.refused;

            if (attempt === 5 || error.fatal || stopping) {
                return true;
            }

            await wait(1000 * 2 ** attempt);
        }
    }
}

function stop(child) {
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 10_000).unref();
}

async function start(number) {
    const claim = await heldClaim(number);

    if (!claim) {
        log(`#${number} skipped: no readable claim`);

        return;
    }

    if (stopping) {
        return;
    }

    log(`#${number} started`);
    const child = spawn(command[0], command.slice(1), {
        env: { ...commandEnv, BZSUPPORT_TICKET: String(number) },
        stdio: ['pipe', 'inherit', 'inherit'],
    });
    // The command may exit without reading its instructions.
    child.stdin.on('error', () => {});
    child.stdin.end(
        `Handle bzSupport ticket #${number} with the bzsupport-worker skill. ` +
            'This ticket is already allocated to you and its claim is renewed for you. ' +
            'Work only on this ticket, do not call poll_agent_work, and stop when it is replied to, handed off or released.\n',
    );

    let renewing = Promise.resolve();
    const renewal = setInterval(() => {
        renewing = renew(number).catch((error) =>
            log(`#${number} claim not renewed: ${error.message}`),
        );
    }, renewEvery);
    const deadline = setTimeout(() => {
        log(`#${number} took too long`);
        stop(child);
    }, ticketTimeout);

    const done = new Promise((resolve) => {
        child.once('error', (error) =>
            resolve({ ok: false, outcome: error.message }),
        );
        child.once('exit', (code, signal) =>
            resolve({ ok: code === 0, outcome: signal ?? `code ${code}` }),
        );
    }).then(async ({ ok, outcome }) => {
        clearInterval(renewal);
        clearTimeout(deadline);
        // A renewal still on its way would change the version to release.
        await renewing;
        const unfinished =
            !stopping && (await returnUnfinished(number, claim.id));
        const { goneSince } = running.get(number);
        running.delete(number);
        log(`#${number} ended (${outcome})${unfinished ? ', unfinished' : ''}`);

        if (stopping) {
            return;
        }

        // A command that fails or does nothing must not work through the queue.
        failures = unfinished || !(ok || goneSince) ? failures + 1 : 0;

        if (failures >= MAX_FAILURES) {
            log(`${failures} tickets in a row failed or stayed unfinished`);
            void shutdown(1);
        } else {
            void poll();
        }
    });
    running.set(number, { child, done, goneSince: null });
}

async function pollOnce() {
    const { tickets, paused, pollSeconds } = await call('poll_agent_work');
    nextPoll = pollSeconds
        ? Math.min(pollEvery, pollSeconds * 1000)
        : pollEvery;

    if (stopping) {
        return;
    }

    for (const [number, work] of running) {
        if (tickets.includes(number)) {
            work.goneSince = null;
            continue;
        }

        // Replied, handed off or taken over. Let the command finish first.
        work.goneSince ??= Date.now();

        if (paused || Date.now() - work.goneSince >= pollEvery) {
            stop(work.child);
        }
    }

    for (const number of tickets) {
        if (stopping) {
            return;
        }

        if (!running.has(number)) {
            await start(number).catch((error) => {
                if (error.fatal) {
                    throw error;
                }

                log(`#${number} not started: ${error.message}`);
            });
        }
    }
}

/** One poll at a time. A request during a poll causes one more after it. */
function poll() {
    if (polling) {
        pollAgain = true;

        return polling;
    }

    clearTimeout(timer);
    polling = pollOnce()
        .catch((error) => {
            if (error.fatal) {
                log(error.message);
                void shutdown(1, false);
            } else {
                log(`Poll failed: ${error.message}`);
            }
        })
        .finally(() => {
            polling = null;

            if (stopping) {
                return;
            }

            timer = setTimeout(poll, pollAgain ? 0 : nextPoll);
            pollAgain = false;
        });

    return polling;
}

async function shutdown(code, signOff = true) {
    if (stopping) {
        process.exit(1);
    }

    stopping = true;
    clearTimeout(timer);
    log('Stopping');
    const work = [...running.values()];
    work.forEach(({ child }) => stop(child));
    await Promise.all(work.map(({ done }) => done));
    await polling;

    if (signOff) {
        await call('poll_agent_work', { offline: true })
            .then(() => log('Offline, work returned'))
            .catch((error) => log(`Not marked offline: ${error.message}`));
    }

    process.exit(code);
}

/** What is wrong with a request before its body is read, as a status code. */
function refusal({ method, headers }) {
    if (method !== 'POST') {
        return 405;
    }

    if (!headers['x-bzsupport-signature'] || !recent(headers)) {
        return 401;
    }

    return Number(headers['content-length'] ?? 0) > MAX_WEBHOOK ? 413 : null;
}

function recent(headers) {
    return (
        Math.abs(Date.now() / 1000 - Number(headers['x-bzsupport-timestamp'])) <
        300
    );
}

function signed(headers, body) {
    const timestamp = headers['x-bzsupport-timestamp'] ?? '';
    const expected = Buffer.from(
        `sha256=${createHmac('sha256', env.BZSUPPORT_WEBHOOK_SECRET).update(`${timestamp}.`).update(body).digest('hex')}`,
    );
    const actual = Buffer.from(headers['x-bzsupport-signature'] ?? '');

    return (
        recent(headers) &&
        actual.length === expected.length &&
        timingSafeEqual(actual, expected)
    );
}

if (env.BZSUPPORT_WEBHOOK_PORT) {
    // Anyone who finds the port can connect. The limits keep that from using up
    // the worker's memory; a webhook lost to them only waits for the next poll.
    const server = createServer(
        {
            headersTimeout: 5_000,
            requestTimeout: 10_000,
            connectionsCheckingInterval: 1_000,
        },
        receiveWebhook,
    );
    server.maxConnections = 20;
    server
        .on('error', (error) => fail(`Webhook port: ${error.message}`))
        .listen(
            Number(env.BZSUPPORT_WEBHOOK_PORT),
            env.BZSUPPORT_WEBHOOK_HOST || undefined,
            () =>
                log(
                    `Listening for webhooks on port ${env.BZSUPPORT_WEBHOOK_PORT}`,
                ),
        );
}

function receiveWebhook(request, response) {
    const refused = refusal(request);

    if (refused) {
        response.writeHead(refused, { Connection: 'close' }).end();

        return;
    }

    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
        size += chunk.length;

        if (size > MAX_WEBHOOK) {
            request.destroy();

            return;
        }

        chunks.push(chunk);
    });
    request.on('end', () => {
        const body = Buffer.concat(chunks);

        if (!signed(request.headers, body)) {
            response.writeHead(401).end();

            return;
        }

        let event;

        try {
            event = JSON.parse(body);
        } catch {
            response.writeHead(400).end();

            return;
        }

        response.writeHead(204).end();

        if (!stopping && event?.type === 'ticket.agent_work_available') {
            void poll();
        }
    });
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
log('Ready');
void poll();
