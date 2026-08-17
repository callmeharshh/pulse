# Pulse — build the loop, stay the engineer

A from-scratch, **loop-native personal agent**. Not a chatbot you open — a loop that runs on a
heartbeat, finds what matters to *you*, drafts the move, checks its own work with a different
agent, remembers everything, and brings you only what's worth your attention.

Built by hand, no agent frameworks, so you understand every line. Because you can't stay the
engineer of a loop you didn't build.

> "You shouldn't be prompting coding agents anymore. You should be designing loops that prompt
> your agents." The same is true for your life.

## The five primitives (+ memory), hand-built

| Primitive | Where it lives | What it does |
|---|---|---|
| **Heartbeat** | [src/loop/scheduler.ts](src/loop/scheduler.ts) | Ticks each loop on its cadence. You stop poking the agent; the timer does. |
| **Memory spine** | [src/memory/](src/memory/) (SQLite) | State on disk, not in context. Dedupe, audit trail, who-you-are, the money ledger. |
| **Loops-as-config** | [loops/come-up.yaml](loops/come-up.yaml) | The loop's brain is a YAML file. Retune it without touching code. |
| **Maker / Checker** | [src/agents/](src/agents/) | One agent drafts; a *different, stronger* one grades it. The anti-slop gate. |
| **Connectors (in)** | [src/sources/](src/sources/) | Where work comes from — live Devpost hackathons + Gemini web-search for grants/fellowships. |
| **Connectors (out)** | [src/connectors/](src/connectors/) | Where the brief lands — ntfy push to your phone, Telegram, or console. |
| **Budget governor** | [src/llm/budget.ts](src/llm/budget.ts) | Every model call is forced through a hard $ ceiling. A runaway loop *cannot* drain you. |

The control flow — find work → decide what matters → make → check → record → surface — is all in
one readable file: [src/loop/runner.ts](src/loop/runner.ts).

## v1: The Come-Up Loop

Every day: discover opportunities (hackathons / grants / bounties / fellowships) → triage by
fit × deadline × effort × reward → maker drafts outreach in your voice → checker rejects slop →
you get **one brief** with the 2–3 things worth your eyes, drafts attached.

## Run it (zero setup)

```bash
npm install
npm run tick     # run one tick now — uses a MOCK model, $0 spend, prints to console
npm start        # stay alive and tick on the heartbeat
```

It runs with an empty `.env`: a **mock LLM** so you can watch the whole loop, and **console**
output. Add real power when ready:

```bash
cp .env.example .env
# GEMINI_API_KEY=... (or ANTHROPIC_API_KEY) -> real discovery, drafts + grading
# NTFY_TOPIC=<unguessable>                   -> the brief pushes to your phone (no account)
# PULSE_BUDGET_USD_PER_DAY=...               -> your hard spend ceiling
```

With a key, discovery goes live: **Devpost** ([src/sources/devpost.ts](src/sources/devpost.ts)) for
real open hackathons and **Gemini + Google Search** ([src/sources/websearch.ts](src/sources/websearch.ts))
for grants/fellowships. Transient API errors retry with backoff; a down source can't kill the run.

Edit **[profile.yaml](profile.yaml)** to change who the loop works for, and
**[loops/come-up.yaml](loops/come-up.yaml)** to retune what it hunts and how strict the checker is.

## Talk to it (web UI)

Pulse has a real-time chat face — talk to it like a friend; it streams replies and, when you ask
for opportunities, runs the live loop and drops in cards with ready-to-send drafts.

```bash
npm run web                 # → http://localhost:3000
PORT=4537 npm run web       # if 3000 is taken
```

- [src/web/server.ts](src/web/server.ts) — no-framework Node server; streams `/chat` over SSE.
- [public/index.html](public/index.html) — the chat UI (one self-contained file).
- The conversation persists in the same SQLite spine (`messages` table) — it remembers you.

**Let someone else try it** (e.g. on their phone) — open a public link to your local server, no deploy:

```bash
npx cloudflared tunnel --url http://localhost:4537
```

That prints an `https://…trycloudflare.com` URL anyone can open. (Quick tunnels are public and
temporary — fine for a demo; for anything real, add auth before exposing it.)

## What's next

- **More loops** — Follow-Through, Build-in-Public, Daily-Brief: each is just another `loops/*.yaml`.
- **Two-way replies** — act on a draft (send / edit / skip) from the notification.
- **A comprehension gate** — the loop shows you what it did and won't mark "acted" until you ack.
- **More sources** — Unstop, Twitter/X, grant aggregators: each is one file in [src/sources/](src/sources/).

## The discipline

The loop changes the work; it doesn't delete you from it. Verification is still yours. Read what
the loop makes. Build it like someone who intends to stay the engineer — not just the person who
presses go.
