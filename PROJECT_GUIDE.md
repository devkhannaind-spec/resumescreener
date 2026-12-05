# Resume Screener — Complete Project Guide

A from-scratch explanation of what this project is, how every piece works, and
why each technology was chosen. Read top to bottom the first time; after that,
jump to the section you need.

---

## 1. What this project actually does

Imagine you post a job opening and 200 people send you their CVs. Reading all
of them takes days, and by CV number 150 you are not judging them the same way
you judged number 3.

This application does that first pass for you:

1. You create a **job** — a title, a description, and a list of requirements
   (for example `["Node.js", "MySQL", "AWS"]`) plus a minimum years of experience.
2. You drag in a pile of resumes (PDF or DOCX) — up to 100 at once.
3. The system reads the text out of every file, sends each one to an AI model
   along with your job description, and gets back a score out of 100 with a
   written justification.
4. You get a ranked table: best match at the top, with each candidate's
   matched skills, missing skills, and any red flags.

The important design goal is **trustworthiness**. An AI that confidently
invents a skill the candidate does not have is worse than useless for hiring.
Section 9 explains the two mechanisms built to prevent that.

---

## 2. The whole project in plain paragraphs

This is a **three-tier web application**. The first tier is a **React
single-page application** that runs in the recruiter's browser. It is a pure
frontend — it holds no secrets and talks to the backend only over HTTPS. It is
built by Vite into static HTML/CSS/JS files and served by Vercel, which is a
CDN. There is no server-side rendering and no backend logic in it at all.

The second tier is a **Node.js + Express API server**. Every meaningful action
goes through it: creating an account, signing in, creating jobs, uploading
resumes, and reading results. It owns the database connection, the API keys,
and the authentication logic. When the browser asks it for something, it
checks the caller's identity with a JSON Web Token, runs a SQL query, and
returns JSON. One thing it deliberately does *not* do is the slow work.

That slow work is the third tier: a **background worker**. Reading a PDF,
uploading a file to cloud storage, and waiting for an AI model to think can
take five to fifteen seconds per resume. If the API did that inside the
upload request, uploading 100 resumes would hold one HTTP connection open for
several minutes and almost certainly time out. So instead, the upload endpoint
does only the fast part — it writes one row per file into the database and
drops a small message onto a **queue** — then immediately replies `202
Accepted`, meaning "I have taken this, it is not finished yet." The worker is a
separate process that watches the queue, picks up jobs one at a time, and does
the slow work. As it finishes each resume, it publishes a progress event, and
the API pushes that to the browser over a **WebSocket**, so the recruiter sees
a live progress bar instead of a frozen page.

Underneath all of it sits a **MySQL** database with six tables that model the
domain: who the users are, what jobs they posted, which upload batch a resume
arrived in, what was parsed out of each resume, what the AI concluded, and a
log of every processing attempt. The relationships between those tables are
enforced by the database itself using foreign keys, so it is structurally
impossible to have a screening result that points at a candidate who does not
exist.

Finally, **Docker** packages the backend so that the exact same image runs on
your laptop and on the production server, eliminating "it works on my machine."

---

## 3. Architecture at a glance

```
   ┌──────────────────────┐
   │   Browser (React)    │   Vercel  ·  static files
   └──────────┬───────────┘
              │  HTTPS (JSON)      ╲  WebSocket (live progress)
              ▼                     ╲
   ┌──────────────────────┐          ╲
   │  API  (Express)      │───────────╯          Render
   │  auth · CRUD · upload│
   └───┬───────────┬──────┘
       │           │  push job onto queue
       │           ▼
       │   ┌───────────────┐
       │   │ Redis (BullMQ)│   the queue + the pub/sub channel
       │   └───────┬───────┘
       │           │  worker pulls job
       │           ▼
       │   ┌──────────────────────────────┐
       │   │  Worker  (separate process)  │      Render
       │   │  parse → store → score       │
       │   └───┬──────────┬──────────┬────┘
       │       │          │          │
       ▼       ▼          ▼          ▼
   ┌────────────┐  ┌───────────┐  ┌──────────┐
   │   MySQL    │  │Cloudinary │  │   Groq   │
   │  6 tables  │  │   files   │  │   LLM    │
   └────────────┘  └───────────┘  └──────────┘
```

---

## 4. The technologies, and *why* each one

### Backend core

**Node.js** — The backend's job is mostly *waiting*: for the database, for
Cloudinary, for the AI. Node is single-threaded but non-blocking, so while one
request waits on the AI, the same thread serves hundreds of others. For
I/O-bound work like this it is an excellent fit. (It would be a poor fit for
heavy CPU work like video encoding, which would block that single thread.)

**Express** — A minimal HTTP framework. It gives you routing (`GET /api/jobs`)
and middleware (small functions that run in order on every request). The whole
auth system is just a middleware that runs before the route handler.

**ES Modules** (`import`/`export`, set by `"type": "module"`) — the modern
JavaScript standard, instead of the older `require()`.

### Data

**MySQL** — A *relational* database. This data is intensely relational: a
screening belongs to a candidate, which belongs to a batch, which belongs to a
job, which belongs to a user. A relational database enforces those links with
foreign keys and lets you ask questions across them in one query (`JOIN`),
which is exactly what the rankings page needs. A document database like
MongoDB would have made "rank all candidates for this job, newest batch first"
much more awkward.

**mysql2** — The MySQL driver, used via its promise API so it works with
`async`/`await`. Crucially it supports **connection pooling** (reusing a small
set of open connections instead of reconnecting every query) and **prepared
statements** — the `?` placeholders you see everywhere. Those placeholders are
what make SQL injection impossible: user input is sent separately from the
query text, so it can never be parsed as SQL.

### Queue and real-time

**Redis** — An in-memory data store. Because it lives in RAM it is
extraordinarily fast, which makes it ideal as a shared scratchpad between two
processes that cannot see each other's memory.

**BullMQ** — A job queue built on Redis. It handles the genuinely hard parts of
queueing: making sure two workers never grab the same job, retrying failures
with exponential backoff, and rate-limiting (here, capped at 30 AI calls per
minute so the Groq quota is not blown).

**Socket.IO** — WebSockets. Normal HTTP is one-way: the browser asks, the
server answers. A WebSocket is a persistent two-way pipe, so the server can
push "resume 7 of 40 finished" without being asked. The browser joins a *room*
named after the batch id, so it only receives events for its own upload.

### AI

**Groq** — An inference provider that runs open models on custom hardware,
making it unusually fast and offering a free tier. The code is written against
the OpenAI-compatible chat API, so switching providers is a small change.

**Zod** — A schema validator, used in two distinct places:

1. On incoming request bodies, so a malformed signup is rejected with a clear
   400 before it ever reaches the database.
2. **On the AI's output.** This is the subtle one. A language model returns
   text, and nothing guarantees it is the JSON you asked for. Zod checks the
   shape and the value ranges; if it fails, the code sends the error back to
   the model and asks it to fix its own output, then gives up after two tries.

### Files and auth

**Multer** — Parses `multipart/form-data`, the encoding browsers use for file
uploads. Configured with **memory storage**, so files live in RAM and go
straight to Cloudinary without ever touching the server's disk. That keeps the
container *stateless* — it can be destroyed and recreated at any moment with
nothing lost, which is a requirement on platforms like Render.

**pdf-parse** and **mammoth** — Text extraction from PDF and DOCX respectively.

**Cloudinary** — Cloud file storage. The container's own filesystem is
temporary and is wiped on every deploy, so the original resume files must live
somewhere permanent and externally reachable.

**jsonwebtoken (JWT)** — On login the server creates a token containing the
user's id, signed with a secret only the server knows. The browser stores it
and sends it on every subsequent request. The server verifies the signature
mathematically — it does not look anything up. This is **stateless auth**: it
means any instance of the API can serve any request without a shared session
store.

**bcryptjs** — Password hashing. Passwords are *never* stored. bcrypt is
deliberately slow and uses a per-password random salt, which makes brute-force
and rainbow-table attacks impractical. If the database leaked tomorrow, the
passwords would still be protected.

### Frontend

**React 18** — Component-based UI. You describe what the screen should look
like for a given state, and React updates the DOM when that state changes.

**Vite** — The build tool. Instant startup and hot-reload in development;
produces a small optimised bundle for production.

**React Router** — Client-side routing, so navigating between pages never
reloads the browser.

**axios** — HTTP client. Configured once with **interceptors**: one attaches
the JWT to every outgoing request, another catches any `401 Unauthorized` and
automatically logs the user out. Written once, applies everywhere.

---

## 5. The six database tables

The schema lives in `server/src/config/db.js` and is created automatically on
first use — point the app at an empty database and it builds its own tables.

```
users
  └── jobs                 (a user posts many jobs)
        └── batches        (a job receives many upload batches)
              └── candidates     (a batch contains many resumes)
                    ├── screenings   (one AI result per candidate)
                    └── attempts     (a log of every processing try)
```

### 1. `users` — who can log in

| Column | Type | Purpose |
|---|---|---|
| `id` | INT UNSIGNED, PK | Auto-incrementing identifier |
| `name` | VARCHAR(120) | Display name |
| `email` | VARCHAR(255) **UNIQUE** | Login identifier |
| `password_hash` | VARCHAR(255) | bcrypt hash — never the password |
| `created_at` | TIMESTAMP | Signup time |

The `UNIQUE` constraint on `email` is the real defence against duplicate
accounts. The code checks for an existing user first, but two simultaneous
signups could both pass that check — the database constraint is what actually
guarantees it, rejecting the second with `ER_DUP_ENTRY`.

### 2. `jobs` — the role being hired for

| Column | Type | Purpose |
|---|---|---|
| `id` | INT UNSIGNED, PK | |
| `user_id` | FK → `users.id` | Owner |
| `title`, `description` | VARCHAR / TEXT | Fed into the AI prompt |
| `requirements` | **JSON** | A list like `["Node.js","AWS"]` |
| `min_experience` | TINYINT UNSIGNED | Minimum years |
| `blind_mode` | BOOLEAN | Tell the AI to ignore name/gender/age |
| `prompt_version` | VARCHAR(20) | Which prompt produced the scores |
| `status` | ENUM(`open`,`closed`) | |

Two things worth understanding here:

**Why `requirements` is JSON.** It is a variable-length list belonging entirely
to one job. The textbook-pure alternative is a separate `job_requirements`
table, but nothing ever queries requirements independently — they are always
read together with their job. A JSON column is the pragmatic choice.

**Why `prompt_version` exists.** Scores are cached (see `screenings`). If you
improve the AI prompt, every cached score was produced by the *old* rubric and
is no longer comparable. Bumping this value invalidates the cache, so you never
rank a candidate scored by prompt v1 against one scored by v2.

### 3. `batches` — one upload event

| Column | Type | Purpose |
|---|---|---|
| `id` | **CHAR(36)**, PK | A UUID, not an auto-increment |
| `job_id` | FK → `jobs.id` | |
| `status` | ENUM(`queued`,`processing`,`completed`,`failed`) | |
| `total_count` | SMALLINT | How many files arrived |
| `processed_count` | SMALLINT | How many succeeded |
| `failed_count` | SMALLINT | How many failed |
| `created_at`, `completed_at` | TIMESTAMP | For measuring duration |

**Why a UUID here and nowhere else.** The batch id appears in the browser URL
and is used as the WebSocket room name. A sequential id would let anyone type
`/batches/124` and probe other people's uploads. A UUID is unguessable. (The
API *also* verifies ownership through a `JOIN` — the UUID is defence in depth,
not the only lock.)

The three counters exist so progress can be displayed without counting rows
across thousands of candidates on every poll. They are updated inside a
**transaction** in `incrementBatchCounts` — the counter bump and the
"is it finished?" status flip must either both happen or neither, otherwise
the UI could show "processing" when the work is already done.

### 4. `candidates` — one resume

| Column | Type | Purpose |
|---|---|---|
| `id` | INT UNSIGNED, PK | |
| `batch_id` | FK → `batches.id` | |
| `original_filename`, `mime_type`, `size_bytes` | | What was uploaded |
| `file_url`, `file_public_id` | VARCHAR | Where Cloudinary put it |
| `extracted_text` | **MEDIUMTEXT** | The full resume text (up to 16 MB) |
| `parsed_name` / `parsed_email` / `parsed_phone` | VARCHAR | Pulled out by regex |
| `content_hash` | CHAR(64) | SHA-256, used for caching |
| `status` | ENUM(`pending`,`parsing`,`scoring`,`done`,`failed`) | |
| `error_message` | VARCHAR(500) | Why it failed, shown in the UI |

`extracted_text` is stored rather than re-extracted because re-screening the
same resume against a different job should not require downloading and
re-parsing the original file.

The `status` ENUM is what drives the live UI — each value is a stage the worker
moves through, and every transition is published to the browser.

### 5. `screenings` — what the AI concluded

| Column | Type | Purpose |
|---|---|---|
| `candidate_id` | FK, **UNIQUE** | One result per candidate |
| `job_id` | FK → `jobs.id` | Scored against this job |
| `content_hash` | CHAR(64) | Cache key |
| `overall_score` and three sub-scores | TINYINT UNSIGNED | 0–100 |
| `summary` | VARCHAR(1000) | Written justification |
| `matched` | **JSON** | `[{requirement, evidence}]` — evidence is a quote |
| `missing`, `red_flags` | **JSON** | Lists of strings |
| `model`, `prompt_version` | VARCHAR | Which AI produced this |
| `tokens_used`, `latency_ms` | INT | Cost and speed tracking |

The `UNIQUE` key on `candidate_id` combined with `INSERT ... ON DUPLICATE KEY
UPDATE` means re-screening a candidate overwrites the old result instead of
accumulating duplicates.

`idx_screenings_cache (content_hash, job_id, prompt_version)` is the index that
powers the cache: upload the same resume to the same job twice and the second
one is free and instant.

Storing `model` and `prompt_version` on every row means that months later you
can still answer "which model gave this candidate an 85?"

### 6. `attempts` — the audit log

| Column | Type | Purpose |
|---|---|---|
| `candidate_id` | FK → `candidates.id` | |
| `attempt_no` | TINYINT | 1, 2, or 3 |
| `stage` | VARCHAR(40) | `storage`, `parsing`, `scoring` |
| `status` | ENUM(`success`,`failed`) | |
| `error_message` | VARCHAR(500) | |
| `duration_ms` | INT | How long that stage took |

The other five tables record *what is true now*. This one records *what
happened*. Without it, a failed resume tells you only "failed" — with it, you
can see that storage succeeded, parsing succeeded, and scoring failed twice
with a rate-limit error before succeeding on the third try. It is how you
answer "why is this slow?" and "which stage breaks most often?"

> **`ON DELETE CASCADE`** appears on every foreign key. Delete a job and MySQL
> automatically deletes its batches, their candidates, and those candidates'
> screenings and attempts. The database guarantees no orphaned rows survive.

---

## 6. What a "worker" is

This is the concept most worth understanding properly, because it is not a
framework feature — it is an architectural pattern you will meet everywhere.

### The problem

Screening one resume takes roughly 5–15 seconds: download, parse, upload to
Cloudinary, call the AI, wait for it to think, save. For 100 resumes that is
potentially 20 minutes.

Now consider the naive version, where the upload endpoint does all of it:

```
Browser ──upload 100 files──> API ──[20 minutes of work]──> response
```

This fails in several ways at once. Browsers and load balancers abort HTTP
requests after 30–60 seconds. The user stares at a frozen page with no
feedback. If anything crashes at minute 19, all the work is lost. And the
server cannot tell the user how far along it is, because it is busy.

### The solution

Split the work in two across a **queue**:

```
Browser ──upload──> API: save rows, push 100 messages onto the queue
                    API: reply "202 Accepted" in ~200ms
                                  │
                    Queue (Redis) │ holds the 100 messages
                                  ▼
                    Worker: take one, process it, mark done, repeat
                            (5 at a time)
                                  │
                    Worker publishes progress ──> API ──> WebSocket ──> Browser
```

The user gets an instant response and a live progress bar. The work happens
out of band.

### What a worker actually *is*

A worker is just **a second copy of your program started with a different
entry point**. Compare the two commands:

- `node src/index.js` → starts the **API**: listens on a port, serves HTTP.
- `node src/worker.js` → starts the **worker**: opens no public routes,
  connects to Redis, and waits for jobs.

They share all the same code — the same models, the same database config, the
same services. The only difference is what they do on startup. In
`server/src/worker.js` the whole thing is essentially:

```js
new Worker(SCREENING_QUEUE_NAME, processScreeningJob, {
  connection: getRedisConnection(),
  concurrency: 5,                        // five resumes at a time
  limiter: { max: 30, duration: 60000 }, // at most 30 AI calls per minute
});
```

`processScreeningJob` is the function that runs for each message.

### Why this is worth the extra moving parts

- **Resilience.** If the worker crashes mid-job, BullMQ notices the job was
  never acknowledged and hands it to another worker. Nothing is lost.
- **Retries.** Three attempts in total — so two retries, with exponential
  backoff waiting 2s and then 4s — which lets a transient AI rate-limit
  resolve itself.
- **Independent scaling.** Resumes piling up? Run five workers. The API is
  untouched. Conversely, heavy browsing traffic scales the API without paying
  for more workers.
- **Isolation.** A malformed PDF that crashes the parser kills the worker, not
  the website.

### The in-process fallback

Redis is not always available — the free hosting tiers often do not include it.
So `server/src/queues/screening.queue.js` checks first:

```js
if (await isRedisAvailable()) return getBullQueue().add(name, data);
// otherwise: run it inside the API process, with the same retry logic
```

When Redis is down the API processes jobs itself, using a small in-memory
queue that still honours the concurrency limit and the retry policy. You lose
crash-resilience and independent scaling, but the application keeps working.
`GET /health` reports which mode is active as `"queue": "bullmq"` or
`"queue": "in-process"`.

---

## 7. What Docker is doing here

### The problem Docker solves

Your laptop has Node 24 and MySQL 8. The server has Node 18 and no MySQL. A
teammate is on macOS. Code that runs for one person breaks for another, and
debugging that wastes more time than the feature took to write.

### The idea

A **container** packages your application *together with* its operating system,
its runtime, and its dependencies into one immutable image. That image runs
identically everywhere. It is not a virtual machine — containers share the host
kernel, so they start in milliseconds and are far lighter.

### The Dockerfile — building the backend image

`server/Dockerfile` is the recipe:

```dockerfile
FROM node:20-alpine        # start from a minimal Linux with Node 20 (~40MB)
WORKDIR /app               # work inside /app
COPY package*.json ./      # copy ONLY the dependency manifests first
RUN npm ci --omit=dev      # install exactly the locked versions, skip dev deps
COPY src ./src             # now copy the application code
COPY scripts ./scripts
EXPOSE 5000
CMD ["node", "src/index.js"]   # default process: the API
```

Two details that matter:

**Why copy `package*.json` before the source.** Docker caches each step. If you
change only application code, the `npm ci` layer is reused from cache and the
build takes seconds instead of minutes. Copying everything at once would
reinstall every dependency on every build.

**`npm ci` rather than `npm install`.** `ci` installs the exact versions pinned
in `package-lock.json` and fails if the lockfile disagrees with `package.json`.
Builds are then perfectly reproducible — the image you test is the image you
ship.

Note the last line is only the *default*. The worker uses the same image with
the command overridden to `node src/worker.js` — one image, two roles.

### docker-compose — the whole stack at once

The backend alone is not enough to run locally; you also need MySQL and Redis.
`docker-compose.yml` declares all four services — `mysql`, `redis`, `api`,
`worker` — and starts them with one command:

```bash
docker compose up
```

It also handles the parts that are tedious by hand:

- **Networking.** Services reach each other by name. The API connects to host
  `mysql`, not an IP address, because Compose provides internal DNS.
- **Health checks and ordering.** `depends_on: condition: service_healthy`
  means the API waits until MySQL actually answers, not merely until its
  container has started.
- **Volumes.** `mysql_data` persists the database outside the container, so
  `docker compose down` does not wipe your data.
- **Port mapping.** `"3307:3306"` exposes MySQL on your machine's port 3307,
  avoiding a clash with a MySQL you may already have installed.

> **You do not need Docker to run this project.** If you already have MySQL
> installed, running the API and the frontend directly with `node` and `npm`
> works exactly as well — that is how this project was verified end to end.
> Docker is a convenience for getting identical dependencies quickly.

---

## 8. Following one upload all the way through

This is the single most useful walkthrough in the document.

**1 — Browser.** The recruiter selects files on the job page. React builds a
`FormData` and `POST`s it to `/api/jobs/5/batches`. axios attaches the JWT.

**2 — API: authenticate.** `authenticateUser` middleware verifies the token
signature and attaches `req.user`. No token, no entry.

**3 — API: accept files.** Multer parses the multipart body into memory,
rejecting anything that is not PDF/DOCX or is over 5 MB.

**4 — API: write rows.** The controller confirms the job belongs to this user,
generates a UUID for the batch, inserts one `batches` row and — in a single
multi-row `INSERT` — one `candidates` row per file.

**5 — API: enqueue and reply.** One message per candidate goes onto the queue,
each carrying the candidate id and the file bytes. The API replies **`202
Accepted`**. Elapsed time: a few hundred milliseconds.

**6 — Worker: pick up.** The worker takes a message (five concurrently) and
loads the candidate, its batch, and the job from MySQL.

**7 — Worker: store.** The file is uploaded to Cloudinary and the URL saved.
This step is **best-effort** — if Cloudinary fails, it is logged in `attempts`
and processing continues, because storage is not required for scoring.

**8 — Worker: parse.** Status becomes `parsing` and is pushed to the browser.
pdf-parse or mammoth extracts the text; regexes pull out name, email and phone;
a SHA-256 `content_hash` is computed from the text plus the job id plus the
prompt version.

**9 — Worker: check the cache.** If a `screenings` row already exists with that
exact hash, it is copied and **the AI is never called**. Same resume, same job,
same prompt means the same answer.

**10 — Worker: score.** Otherwise status becomes `scoring`, and the resume text
plus job details are sent to Groq with `response_format: json_object`.

**11 — Worker: validate.** Zod checks the response shape. If it fails, the
error is sent back to the model with a request to correct itself; after two
failed attempts the job errors out.

**12 — Worker: verify the evidence.** Every claimed match must quote the resume
verbatim. Each quote is checked against the extracted text (whitespace
normalised) and any that cannot be found is **deleted**. See section 9.

**13 — Worker: save and announce.** The screening is written, the candidate is
marked `done`, the batch counters increment inside a transaction, and a
progress event is published.

**14 — Browser.** The API relays that event over the WebSocket to the room
named after the batch. The progress bar advances. When the last resume lands,
the batch flips to `completed` and the ranked table appears.

---

## 9. Design decisions worth understanding

### Hallucination defence: evidence verification

Language models sometimes state things that are not in the source. For hiring,
that is unacceptable. So the prompt demands that every matched requirement
include a **verbatim quote** from the resume, and then the code *checks that
the quote actually exists*:

```js
const verified = matched.filter((claim) =>
  normalize(resumeText).includes(normalize(claim.evidence))
);
```

A fabricated claim cannot survive, because a quote the model invented will not
be found in the real text. The model is not trusted — it is audited.

### Caching by content hash

The cache key is `SHA-256(jobId + promptVersion + normalisedText)`. All three
components matter: the same resume scored against a *different* job must be
re-scored, and changing the prompt must invalidate everything. Candidates who
apply to several of your roles, or re-upload the same CV, cost nothing the
second time.

### Blind mode

When enabled, the prompt instructs the model to disregard name, gender and age
— a practical, if partial, measure against demographic bias.

### `temperature: 0`

Temperature controls randomness. Zero makes the model as deterministic as
possible, so the same resume scores consistently rather than drifting between
runs. Creativity is undesirable here.

### Only the final retry counts

BullMQ retries a failed job up to three times. If every attempt incremented
`failed_count`, one bad resume would be counted three times and the batch would
look worse than it is. The processor checks `attemptNo >= maxAttempts` before
touching the counters, while still logging every individual attempt in
`attempts`.

---

## 10. Deployment

| Piece | Platform | Why |
|---|---|---|
| Frontend | **Vercel** | Static files on a global CDN; rebuilds on every push |
| API + Worker | **Render** | Runs Docker containers from the same repo |
| Database | External managed MySQL | Must outlive the containers |
| Files | **Cloudinary** | Container disks are wiped on deploy |

`render.yaml` is **infrastructure as code** — it declares both services, their
environment variables, and their health check paths, so the deployment is
reproducible rather than a sequence of dashboard clicks.

Secrets are marked `sync: false`, meaning the *name* is in the file but the
*value* is entered in the dashboard and never committed to git.

### Things specific to free tiers

Free services **hibernate** after inactivity and take time to wake, so the
first request after an idle period is slow. Two consequences shaped this code:

- The server **binds its port before connecting to MySQL or Redis**. If it
  waited for a slow database first, the platform would give up on waking it and
  return 503. Dependencies are warmed in the background instead.
- Render's free tier has no background-worker type, so the worker is deployed
  as a web service with a tiny health endpoint purely to satisfy the platform.
  Because it also hibernates, and a job appearing in Redis is not HTTP traffic,
  the API pings it after enqueueing to wake it up (`wakeWorker`).

### `/health` as a diagnostic tool

`GET /health` always returns 200 — a non-2xx would make the platform kill a
container that is otherwise fine — and reports each dependency separately:

```json
{ "status":"ok", "db":"ok", "dbSsl":"off", "schema":"ok",
  "redis":"down", "queue":"in-process",
  "model":"qwen/qwen3.8-27b", "commit":"c5e81e6" }
```

This is the first thing to check when something breaks. `db` and `schema` are
separate on purpose: `db: error` means the credentials or network are wrong,
while `db: ok` with `schema: error` means you can log in but cannot create
tables. `commit` tells you which version is actually running — invaluable when
a deploy silently fails to roll out.

---

## 11. Running it locally

**Prerequisites:** Node 20+, and MySQL running (Redis is optional).

```bash
# 1. Backend
cd server
npm install
cp .env.example .env          # then fill in the values
npm run db:verify             # proves the database works before anything else
npm run dev                   # http://localhost:5000

# 2. Frontend, in a second terminal
cd client
npm install
npm run dev                   # http://localhost:5173

# 3. Worker, optional, only useful with Redis running
cd server
npm run worker
```

Then open **http://localhost:5173** and register an account.

Useful commands:

| Command | What it does |
|---|---|
| `npm test` | Runs the test suite (startup behaviour + resume parsing) |
| `npm run db:verify` | Connects, creates tables, round-trips a row |
| `npm run db:probe` | Checks a database host/port **without credentials** |
| `docker compose up` | Starts MySQL, Redis, API and worker together |

Without Redis the app runs fine — it falls back to the in-process queue.

---

## 12. Glossary

| Term | Meaning |
|---|---|
| **API** | The server exposing HTTP endpoints the frontend calls |
| **Middleware** | A function running before a route handler (auth, parsing, errors) |
| **JWT** | A signed token proving identity without a server-side session |
| **Hash** | A one-way fingerprint. Used for passwords and for cache keys |
| **Salt** | Random data mixed into a password hash so identical passwords differ |
| **Queue** | A list of pending work, consumed by workers |
| **Worker** | A process that consumes queued jobs instead of serving HTTP |
| **Concurrency** | How many jobs one worker handles simultaneously |
| **Backoff** | Waiting longer between each retry |
| **WebSocket** | A persistent two-way connection, letting the server push |
| **Pub/Sub** | Publish/subscribe messaging between processes |
| **Container** | An app packaged with its environment, running identically anywhere |
| **Image** | The immutable blueprint a container is started from |
| **Stateless** | Keeping no local data, so any instance can serve any request |
| **Connection pool** | Reused open database connections |
| **Prepared statement** | A query with `?` placeholders — prevents SQL injection |
| **Foreign key** | A database-enforced link between tables |
| **Transaction** | A group of writes that all succeed or all fail |
| **Idempotent** | Safe to run twice with the same result |
| **CORS** | Browser rules on which origins may call your API |
| **Hibernation** | Free hosting tiers sleeping idle services |
| **202 Accepted** | "I have taken your request; it is not finished yet" |

---

## 13. Where to look in the code

| To understand… | Read |
|---|---|
| Startup and why it binds the port first | `server/src/index.js` |
| Routes and the health endpoint | `server/src/app.js` |
| The database schema | `server/src/config/db.js` |
| Login, signup, JWT | `server/src/controllers/auth.controller.js` |
| Upload and enqueue | `server/src/controllers/batch.controller.js` |
| **The whole screening pipeline** | `server/src/jobs/screening.processor.js` |
| The AI call and output validation | `server/src/services/groq.service.js` |
| Caching and evidence verification | `server/src/services/screening.service.js` |
| Queue plus the in-process fallback | `server/src/queues/screening.queue.js` |
| The worker entry point | `server/src/worker.js` |
| Live progress in the UI | `client/src/pages/BatchLive.jsx` |

If you read only one file, read `screening.processor.js` — the entire business
logic passes through it.
