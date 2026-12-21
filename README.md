# CareerMate AI — Backend

**An AI careers assistant API: Claude reads a user's resume and profile and
coaches them in a streamed conversation, with an eval harness that measures
the quality of its resume reviews.**

Node.js · Express 5 · MongoDB · Claude API (`@anthropic-ai/sdk`) · server-sent
events · AWS S3 · Jest

**Live:** [careermate.pages.dev](https://careermate.pages.dev) (frontend on
Cloudflare Pages), backed by this API at `https://careermate-be.onrender.com/v1`
on Render's free tier. The API sleeps when idle, so the first request after a
quiet spell can take around 50 seconds while it wakes up. A scheduled workflow
pings `/health` to keep it awake most of the time, and the frontend waits for
it when it is not. Signing up needs an
emailed verification code.

Frontend repository: [CareerMate-FE](https://github.com/GeneCLee6/CareerMate-FE).

## What it does

- **AI careers chat.** A signed-in user talks to Claude about resumes,
  interviews and career planning. The server builds each request from the
  user's profile (role, field, goal) and the text of their uploaded resumes,
  so the assistant can quote their resume instead of asking for it.
- **Streamed replies.** Answers stream over server-sent events, with a
  readable summary of the model's thinking shown before the answer starts.
- **Attachments.** Images and PDFs can be attached to a message. They are sent
  to the model for that request only; their bytes are never stored.
- **Resumes.** PDFs upload straight from the browser to S3 through presigned
  URLs; the server checks the stored object (type and size via `HeadObject`),
  then extracts its text for the assistant.
- **Accounts.** Registration with an emailed six-digit code, JWT sign-in,
  password reset, profile and avatar, and deletion of chat history.

## Architecture

```mermaid
flowchart LR
    FE["CareerMate-FE<br/>React SPA"] -- "REST + SSE /v1" --> API["Express 5 API"]
    FE -- "presigned PUT" --> S3[("S3<br/>resume files")]
    API --> DB[("MongoDB<br/>users, resumes,<br/>conversations")]
    API -- "HeadObject, GET" --> S3
    API -- "claude.service.js" --> Claude["Claude API"]
    API --> Brevo["Brevo<br/>email"]
    Evals["evals/<br/>(run by hand)"] -- "same buildRequest()" --> Claude
```

Every call to Claude from the product goes through one module,
[`src/chat/claude.service.js`](./src/chat/claude.service.js): the model and
its settings, the system prompt, the request builder, error mapping and
refusal handling all live there. The eval harness imports the same
`buildRequest`, so an eval measures the request the product actually sends.

Routes, controllers, services and models are grouped by feature
(`src/auth`, `src/chat`, `src/resumes`, …); see
[`ARCHITECTURE.md`](./ARCHITECTURE.md). The reasoning behind the assistant's
design, including why it is a single call rather than an agent, is in
[`AI.md`](./AI.md).

## Engineering highlights

1. **Refusals are handled as successes, not errors.** A Claude refusal comes
   back as HTTP 200 with `stop_reason: "refusal"`, so reading `content`
   without checking would store an empty reply. `toReply` checks the stop
   reason first and returns a fixed, polite redirect; when a refusal arrives
   mid-stream, the partial text already sent is replaced. Requests also opt
   into server-side fallbacks, so a decline can be rescued on the same call.
2. **No orphaned turns.** The user's message is saved before the model is
   called. If the call fails, `rollBackTurn` deletes that message (and the
   conversation, if it was new), so the transcript never shows a question
   with no answer. The same rollback runs when a stream fails part-way.
3. **Streaming that survives real infrastructure.** The SSE endpoint sends
   `X-Accel-Buffering: no` and `Cache-Control: no-transform`, sends a
   heartbeat comment while the model is thinking so proxies do not close an
   idle connection, and aborts the upstream Claude request when the client
   disconnects, so nobody pays for an answer nobody will read. The reply is
   stored only once it is complete.
4. **Uploaded documents are treated as data, not instructions.** Resume text
   goes into the system prompt fenced in `<resume>` tags, followed by an
   explicit statement that the content is an uploaded document that carries no
   instructions — a prompt-injection defence for untrusted text. Resume text
   is also capped before it reaches the prompt.
5. **An eval harness that does not trust its own judge** ([`evals/`](./evals/README.md)).
   Synthetic resumes are generated with known, planted problems and reviewed
   by a person before use. Each candidate configuration (effort `medium` or
   `high`; resume sent as extracted text or as the PDF) reviews them, and a
   blind LLM judge with structured output decides which planted problems each
   review found. A run stays marked as not valid until the judge has been
   checked against hand labels (agreement rate and Cohen's kappa), and again
   if the judge changes; that first round of labelling is still in progress.
   Runs go through the Message Batches API at half price, can be
   resumed after a crash, and stop before sending anything if the estimated
   cost is over budget.

Also worth a look: SDK errors are mapped to typed HTTP errors (429, 502, 503)
without matching on message text; 5xx responses never return internal error
messages; every query on a user's data goes through ownership checks; and
`trust proxy` is scoped so per-client rate limiting works behind Render's load
balancer.

## Tech stack

| Area | Choice |
| --- | --- |
| Runtime | Node.js, Express 5 (CommonJS) |
| Data | MongoDB with Mongoose; zod for request validation |
| AI | Claude API via `@anthropic-ai/sdk`: adaptive thinking, streaming, Message Batches, structured output (evals) |
| Files | AWS S3 presigned uploads; `pdf-parse` for resume text |
| Auth | JWT, bcrypt, emailed verification codes |
| Email | Brevo |
| Hardening | helmet, CORS allow-list, express-rate-limit, daily AI message caps per account and site-wide, winston logging |
| Tests | Jest, supertest |

## Getting started

```bash
npm install
cp .env.example .env   # then fill in your own values
npm run dev            # http://localhost:3000
```

You need a MongoDB instance (local, or an Atlas connection string). The
database name in `MONGODB_URI` is case-sensitive: MongoDB refuses to create a
database whose name differs from an existing one only by case, and the failure
surfaces as an opaque 500 on the first write.

**Required:** `MONGODB_URI`, `JWT_SECRET`, `S3_BUCKET`. The server refuses to
start without them.

**Optional** (the server starts without any of them):

| Variable | What it enables |
| --- | --- |
| `ANTHROPIC_API_KEY` | The assistant. Without it, `/v1/chat/status` reports `configured: false` and sending a message returns 503 |
| `CHAT_DAILY_USER_LIMIT`, `CHAT_DAILY_TOTAL_LIMIT` | AI messages per UTC day, per account (20) and for the whole site (200). Over the limit, sending returns 429 |
| `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `CLOUDFRONT_DOMAIN` | Resume and avatar uploads, and avatar URLs |
| `BREVO_API_KEY`, `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME`, `EMAIL_SUPPORT_ADDRESS`, `APP_URL` | Sending email. Outside production, emails are written to the log instead, so the verification flow stays testable. In production, sending without them returns 503 |
| `CORS_ORIGINS` | Allowed frontend origins (required in production) |
| `PORT`, `NODE_ENV`, `LOG_LEVEL`, `JWT_EXPIRES_IN`, `TRUST_PROXY` | Runtime settings |
| `SEED_USER_EMAIL`, `SEED_USER_PASSWORD` | The local testing account (below) |

`.env.example` lists every variable without values. Never commit a key.

### Local testing account

Registration goes through an emailed code, which is tedious when all you want
is a signed-in session. `npm run seed:dev-user` creates an already-verified
account and prints its credentials once. By default it is
`dev@careermate.local` with a freshly generated password; override either
with `SEED_USER_EMAIL` / `SEED_USER_PASSWORD`. Re-running it resets the same
account, and it refuses to run when `NODE_ENV=production`.

### Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development mode with nodemon |
| `npm start` | Production start |
| `npm test` | Run the test suite |
| `npm run test:watch` | Watch mode |
| `npm run email:preview` | Render every transactional email to `tmp/email-preview` without sending |
| `npm run seed:dev-user` | Create or reset a verified account for local testing |
| `npm run backfill:resume-text` | Extract text for resumes uploaded before extraction existed |
| `npm run migrate:profile-codes` | Rewrite stored role/field codes after a rename (`--dry-run` to preview) |
| `npm run eval:echo` | The free demonstration eval (no API key needed) |
| `npm run eval -- <name>` | Run an eval; see [`evals/README.md`](./evals/README.md) for options and costs |

## API surface

Base path `/v1`. Everything except `/auth/*` requires
`Authorization: Bearer <token>`.

| Group | Endpoints |
| --- | --- |
| `auth` | register, verify-email, resend-verification, login, forgot-password, verify-code, reset-password |
| `users` | me (GET/PUT), me/password, me/avatar |
| `upload` | presigned-url |
| `resumes` | create, list, download, delete |
| `chat` | status, conversations (list / delete one / delete all), messages (one-shot or streamed) |

Registration does **not** return a token: the account is created unverified,
a six-digit code is emailed, and `login` answers 403 until that code is
entered. See [`docs/PRD/e1-registration.md`](./docs/PRD/e1-registration.md).

## Testing and CI

```bash
npm test
```

Tests need no keys. They never reach a real database and never call Anthropic
or Brevo — every external service is mocked, so the suite costs nothing and is
safe in CI. The eval harness is unit-tested with the model mocked; the evals
themselves call paid APIs and are run by hand, never in CI.

GitHub Actions ([`ci.yml`](./.github/workflows/ci.yml)) runs on every pull
request and every push to `main`: `npm ci`, `npm test`, and a boot check that
loads `src/app.js` to catch broken require paths.

## Status

- **Done:** accounts and email verification, profiles, resume upload and text
  extraction, the AI conversation (streaming, attachments, refusal handling,
  history deletion), deployment to Render, and the eval harness with its
  resume-review dataset, LLM judge and hand-labelling tool.
- **In progress:** hand-labelling reviews to validate the judge, then a full
  eval run to choose the assistant's configuration. No eval results are
  published yet.
- **Planned:** saved job ads with structured extraction, retrieval-augmented
  answers over them, and conversation memory (`docs/PRD/e7`–`e9`).

Open work is tracked as unticked tasks in [`docs/PRD/`](./docs/PRD/README.md).

## Documentation

| Document | Contents |
| --- | --- |
| [`PRD.md`](./PRD.md) | Product overview, epics, non-functional requirements |
| [`docs/PRD/`](./docs/PRD/README.md) | One PRD per epic: requirements, acceptance criteria, tasks |
| [`ARCHITECTURE.md`](./ARCHITECTURE.md) | Layering, data models, error contract |
| [`AI.md`](./AI.md) | How the assistant is designed: context assembly, model choice, failure behaviour |
| [`evals/README.md`](./evals/README.md) | How evals are run, judged and validated |
| [`RULES.md`](./RULES.md) | Engineering conventions, naming, testing, branch/PR/CI rules |
| [`DEPLOY.md`](./DEPLOY.md) | Hosting comparison, configuration, email authentication |

---

Built spec-first with AI coding agents (Claude Code); every change goes
through review, tests and CI.
