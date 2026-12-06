# Snapshot Co — Project Memory for Claude Code
# Last updated: 6 December 2026 (session — storage privacy fix step 1, CRON_SECRET, doc reconciliation)

---

## 1. PROJECT OVERVIEW

Browser-based SaaS recreating the disposable camera experience at weddings and events.
Guests scan a QR code → fixed photo limit → no retakes, no filters, no preview → album reveals next day.
No app download required. The constraints are the product.

**Stripe is in TEST MODE. Do not switch to live without explicit instruction from Jack.**

### URLs
| | |
|---|---|
| Vercel (live) | flash-app-gamma.vercel.app |
| Domain (connected, live) | eventsnapshotco.com — verified 2026-12-03, HTTP 200, same build as flash-app-gamma |
| GitHub | github.com/JackFreegrove/flash-app |
| Deployment | GitHub main → Vercel auto-deploy (~60 seconds) |

---

## 2. TECH STACK

| Layer | Technology |
|---|---|
| Frontend | React 19 + Vite 8, JavaScript/JSX only — NO TypeScript |
| Styling | Plain CSS only — NO Tailwind, NO CSS frameworks |
| Auth | Supabase Auth (email/password) |
| Database | Supabase PostgreSQL |
| Storage | Supabase Storage (bucket: `photos`) |
| Payments | Stripe (TEST MODE) via Vercel serverless functions (`/api`) |
| Email | Resend (`hello@eventsnapshotco.com`) |
| Hosting | Vercel (Hobby plan — confirmed via API error 2026-12-05; one daily cron included) |
| Repo | GitHub (`JackFreegrove/flash-app`) |

**Hobby plan constraints:** runtime log retention is ~1 hour, so verify scheduled crons via DB state
(`storage_cleaned`, `expires_at`, notification columns) rather than Vercel logs for anything older than
that. **Vercel Pro is required before taking real payments** — Hobby plan terms restrict commercial use.

**Dev machine:** Windows 11 Pro — **Project path:** `C:\Users\Jack\flash-app`

Key dependencies (from package.json):
- `@supabase/supabase-js` ^2.99.2
- `stripe` ^21.0.1, `@stripe/stripe-js` ^9.0.0
- `resend` ^6.12.4
- `fflate` ^0.8.3 (zip for Download All)
- `qrcode.react` ^4.2.0

---

## 3. FILE STRUCTURE

```
flash-app/
├── api/                              # Vercel serverless functions
│   ├── create-checkout-session.js    # POST — creates Stripe checkout (JWT-authenticated)
│   ├── stripe-webhook.js             # POST — writes entitlements, sends Email 1
│   ├── send-email.js                 # Shared Resend wrapper — imported by all email handlers
│   ├── email-templates.js            # All 6 HTML email template functions
│   ├── send-event-created.js         # POST — sends Email 2 (event created + QR URL)
│   ├── cron-reveal-notify.js         # GET — sends Emails 3+4 at reveal (DORMANT — needs Pro)
│   ├── cron-expiry-warn.js           # GET — sends Emails 5+6 at 48h before expiry (DORMANT)
│   └── cron-cleanup-storage.js       # GET — deletes storage for expired events (daily, 03:00 UTC)
├── src/
│   ├── App.jsx                       # SINGLE FILE — all components and logic. DO NOT SPLIT.
│   ├── supabase.js                   # Supabase client (anon key, frontend only)
│   └── ...
├── public/
│   └── logo.svg
├── .claude/
│   ├── hooks/
│   │   ├── security-scan.js          # PreToolUse — blocks hardcoded secrets + dangerous bash patterns
│   │   ├── memory-persist.js         # Stop — appends session timestamp to memory/sessions.log
│   │   ├── package.json              # {"type":"commonjs"} — overrides project ESM for hook scripts
│   │   └── test-scan.js              # 20-case test suite: node .claude/hooks/test-scan.js
│   ├── commands/                     # Slash commands (new-feature, security-audit, etc.)
│   ├── settings.local.json           # Permissions allowlist + hook registrations
│   └── skills/
├── privacy-policy.txt                # Rendered by PrivacyPage via renderMarkdown
├── vercel.json                       # Rewrites + active cron (cleanup-storage only)
├── DORMANT_CRONS.md                  # Cron entries ready to activate on Vercel Pro
├── CLAUDE.md                         # This file
└── package.json
```

**Do not touch without explicit confirmation:**
- `src/App.jsx` — do not split into multiple files (Rule 11)
- `.flash-overlay`, `flashing`, `setFlashing` — camera shutter effect (Rule 2)
- All Supabase RLS policies (Rule 5)
- `upsert: true` on all Supabase Storage uploads (intentional — prevents orphaned-file blocking retry)

---

## 4. CONSTANTS & PRICING

### Stripe Price IDs (TEST MODE)
```js
const PRICES = {
  momento: 'price_1TME3URoyXRpjOGpiodxnPkb',
  classic:  'price_1TFzdtRoyXRpjOGpQTHJGKQ0',
  premium:  'price_1TME4QRoyXRpjOGpfiWHhcmB',
  archive:  'price_1TFzi0RoyXRpjOGpfO3J11AL',
};
```

### Tier configuration
```js
const TIER_PHOTOS      = { momento: 3,  classic: 5,  premium: 10 };
const TIER_EXPIRY_DAYS = { momento: 5,  classic: 14, premium: 60 };
```

### Consumer pricing (never change without instruction)
| Tier    | Price | Guests    | Photos  | Album Life | Archive       |
|---------|-------|-----------|---------|------------|---------------|
| Momento | €59   | 30        | 3 each  | 5 days     | Add-on €15/yr |
| Classic | €99   | 100       | 5 each  | 14 days    | Add-on €15/yr |
| Premium | €199  | Unlimited | 10 each | 60 days    | 1 year free   |

Archive add-on: €15/year (Stripe subscription, separate from tier purchase). **As advertised, this
does not currently function — see §7.**

Venue licensing (direct sales only — NOT on consumer pricing page):
- Partner €1,200/yr | Professional €2,500/yr | Enterprise €4,500/yr

### Other module-level constants (App.jsx)
```js
const ADMIN_EMAIL        = 'eventsnapshotco@gmail.com';   // demo event creation
const MAX_PHOTO_DIMENSION = 1200;                          // long-edge px cap before upload
const MAX_UPLOAD_BYTES   = 800 * 1024;                    // 800 KB target for compression loop
const QUALITY_STEPS      = [0.85, 0.75, 0.65, 0.55];     // adaptive JPEG quality steps
const SIGNED_URL_EXPIRY_SECONDS = 3600;                   // album view signed URLs (added 2026-12-06)
const QR_CANVAS_SIZE     = 400;
const GUEST_NAME_MAX_LEN = 60;
```

All magic values live in the module-level constants block at the top of `App.jsx`. Add new ones there — never inline them.

---

## 5. DATABASE SCHEMA

RLS is enabled on all tables. Never modify RLS policies without showing exact SQL to Jack first.

```sql
events (
  id                  UUID PK,
  host_id             UUID FK → auth.users,
  name                TEXT,
  date                DATE,
  photos_per_guest    INT,
  reveal_time         TIMESTAMPTZ,
  is_public           BOOL DEFAULT false,
  tier                TEXT,
  archived            BOOL DEFAULT false,
  archive_expires_at  TIMESTAMPTZ,
  expires_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ DEFAULT now(),
  approved_at         TIMESTAMPTZ,                  -- added April 2026
  is_demo             BOOL DEFAULT false,
  storage_cleaned     BOOL NOT NULL DEFAULT false,  -- added 7 June 2026
  reveal_notified_at  TIMESTAMPTZ,                  -- added 7 June 2026
  expiry_notified_at  TIMESTAMPTZ                   -- added 7 June 2026
)

photos (
  id            UUID PK,
  event_id      UUID FK → events,
  taker_name    TEXT CHECK(length ≤ 60),   -- display name string, NOT a UUID/FK
  storage_path  TEXT,
  created_at    TIMESTAMPTZ DEFAULT now()
)

guest_sessions (
  id                 UUID PK,
  event_id           UUID FK → events,
  device_fingerprint TEXT,
  taker_name         TEXT CHECK(length ≤ 60),
  email              TEXT,
  photos_taken       INT DEFAULT 0,
  completed          BOOL DEFAULT false,
  created_at         TIMESTAMPTZ DEFAULT now()
)

entitlements (
  id         UUID PK,
  user_id    UUID,
  tier       TEXT,     -- 'momento' | 'classic' | 'premium' | 'archive'
  used       BOOL DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now()
)
```

Dropped in forensic audit (May 2026): `guests` table (was legacy, 0 rows), `photos.guest_id` column (was unused).

**Storage path format:** `{event-id}/{sanitised taker name} {shot number}.jpg`
e.g. `a3f8b2c1-4d2e-…/Uncle Dave 3.jpg`
If `sanitiseName(takerName)` returns empty (e.g. all-emoji input), `'guest'` is used as fallback.
**Known defect:** two different guests entering the identical display name at the same event collide
on this path — see §7.

---

## 5A. SECURITY DEFINER HELPER FUNCTIONS

`events` RLS only exposes a row to two audiences: the owning host (`host_id = auth.uid()`) or
anyone once the event is public, revealed, and approved (`is_public = true AND reveal_time <= now()
AND approved_at IS NOT NULL`, for `photos`). An anonymous guest interacting with a **private**,
not-yet-revealed event — the normal QR-scan flow — has no RLS path to read the underlying `events`
row at all. Each function below exists to let one narrow, purpose-built check cross that wall
without loosening the underlying policy or exposing the full row. All ten share the same three
technical properties: `SECURITY DEFINER`, `SET search_path TO 'public'`, `EXECUTE` granted to
`anon`, `authenticated`, `service_role`. Nine of the ten exist specifically to cross the
anon-guest RLS wall described above; the tenth (`consume_entitlement_on_event_insert`, listed
last) is a trigger function serving an unrelated purpose — see its entry for why it's
`SECURITY DEFINER` too.

**`get_event_for_guest(p_event_id uuid)`**
Returns `id, name, date, photos_per_guest, reveal_time, is_public, approved_at` for one event.
Called directly as an RPC from App.jsx's guest deep-link handler (`/event/:id`), not wired to a
table policy. Exists because `events` has no anon-readable SELECT policy for a private event by
UUID — without it, guests scanning a private event's QR code got "Event not found" (fixed 2026-08-18).

**`check_photo_insert_allowed(p_event_id uuid, p_taker_id text)`**
Backs the `photos` INSERT policy `Guests can insert photos within event and shot limits`
(`with_check = check_photo_insert_allowed(event_id, taker_name)`). Returns true only if the event's
`reveal_time` is still in the future AND the taker's existing photo count is under `photos_per_guest`
(counted with `FOR UPDATE` locking to serialise concurrent shutter taps). Exists because a plain
policy expression can't read `events.reveal_time` for a private event, and can't take a row lock —
both require running with elevated read access. **Counts by `taker_name` string, not by guest
session or device — see §7's same-name collision item.**

**`check_photo_select_allowed(p_event_id uuid)`**
Backs the `photos` SELECT policy `Photos visible after reveal or to host`
(`qual = check_photo_select_allowed(event_id)`). Returns true if `host_id = auth.uid()` (host viewing
their own event) OR the event is revealed, public, and approved. Exists for the same reason as
`get_event_for_guest` — the underlying `host_id`/`reveal_time`/`is_public`/`approved_at` fields
aren't readable by a guest through plain RLS on `events`.

**`check_guest_session_insert_allowed(p_event_id uuid)`**
Backs the `guest_sessions` INSERT policy `anon_insert_guest_sessions`
(`with_check = check_guest_session_insert_allowed(event_id)`). Returns true if the event's
`reveal_time` is still in the future. Replaces a raw correlated subquery
(`EXISTS (SELECT 1 FROM events e WHERE e.id = guest_sessions.event_id AND e.reveal_time > now())`)
that was evaluated under the *calling* role's RLS context — for a private event, anon couldn't see
the `events` row at all, so the subquery always returned zero rows regardless of the real
`reveal_time`, causing guest_sessions inserts to fail with 42501 for every private event
(fixed 2026-08-18).

**`get_guest_session(p_event_id uuid, p_device_fingerprint text)`**
Returns `id, completed, taker_name, photos_taken, email` for one guest_sessions row. Called
directly as an RPC from App.jsx's guest resume-check (GuestEntry) and the deep-link
returning-visitor check — not wired to a table policy. Exists because after
anon_select_guest_sessions (a blanket `qual = true` policy exposing every guest's email and
device fingerprint to any anonymous caller) was dropped, no anon-readable SELECT policy
remained that could scope a read to just the caller's own row — RLS has no way to verify a
client-claimed device_fingerprint against anything, so the read is scoped inside the function
body instead (fixed 2026-09-15).

**`create_guest_session(p_event_id uuid, p_device_fingerprint text, p_taker_name text)`**
Returns the `id` of the newly created guest_sessions row. Called directly as an RPC from
GuestEntry's handleOpen, replacing a raw `.insert(...).select('id').single()`. Exists because
once anon_select_guest_sessions was dropped, a plain INSERT with `.select()` (PostgREST
`return=representation`) required the newly-inserted row to satisfy a SELECT policy to be
handed back — with none available to anon, every session creation failed with 42501 and
rolled back entirely, even though the INSERT's own WITH CHECK (check_guest_session_insert_allowed)
passed. The function performs the insert and returns the id directly, sidestepping the
RETURNING-visibility check (fixed 2026-09-15). **Nothing here (or anywhere else) checks for an
existing session with the same `taker_name` at the same event — see §7's same-name collision item.**

**`check_storage_upload_allowed(p_event_id uuid)`**
Backs both `storage.objects` write policies: the INSERT policy `Allow uploads to valid event
paths` and the UPDATE policy `Allow updates to valid event paths` (added 2026-09-17, so that
`upsert: true` retries in GuestCamera's takeShot stop 403ing when a shot's path already has an
object — see DECISION_LOG.md). Returns true if the event's `reveal_time` is still in the future
— identical logic to check_guest_session_insert_allowed, kept as a separate function since it
backs a different table's policies (avoids coupling storage write rules to guest-session insert
rules). Replaces
a raw correlated subquery (`... IN (SELECT events.id FROM events WHERE events.reveal_time > now())`)
that predated the 2026-08-18 fixes and was never updated to this pattern — same root cause as
check_guest_session_insert_allowed's original bug, evaluated under the calling (anon) role's
RLS context, silently rejecting every upload to a private, not-yet-revealed event regardless
of the real reveal_time (fixed 2026-09-16).

**`update_guest_session_progress(p_session_id uuid, p_device_fingerprint text, p_photos_taken integer, p_completed boolean)`**
Called directly as an RPC from takeShot (photo count/completion after each shot) and
GuestEntry's resume-check (auto-completing a session already at its photo limit) — both call
sites do the same underlying write. Verifies device_fingerprint matches the target row inside
the function body, then updates photos_taken/completed; raises check_violation (23514) if no
row matches, so callers can distinguish a deterministic mismatch from a transient failure worth
retrying. Exists because anon_update_guest_sessions's WITH CHECK compared the row to itself via
a self-referential subquery — a plain SELECT against guest_sessions that, once
anon_select_guest_sessions was dropped, resolves to NULL for anon, silently excluding every row
from every update with no error raised. The original policy has been dropped entirely (was
dead weight once bypassed by this function — left in place, it read as functional but
permanently rejected everything) (fixed 2026-09-16).

**`update_guest_session_email(p_session_id uuid, p_device_fingerprint text, p_email text)`**
Called directly as an RPC from EmailCapture. Same verification and root cause as
update_guest_session_progress — kept as a separate function since capturing contact info and
tracking photo progress are different operations that happened to share one broken policy, not
one operation (fixed 2026-09-16).

**`consume_entitlement_on_event_insert()`** — trigger function, not an RPC, not wired to a policy
Fires as `AFTER INSERT ON events FOR EACH ROW` (trigger `consume_entitlement_after_event_insert`).
Returns immediately for a demo event (`is_demo = true`) — no entitlement consumed. Otherwise
finds the host's most recent unused `entitlements` row matching the
new event's `tier`, marks it `used = true`, and raises `check_violation` (23514) if none exists
— this is what CreateEvent's error handler catches to show "No valid entitlement for tier: X"
instead of a raw Postgres error. `SECURITY DEFINER` here isn't about crossing the anon-guest RLS
wall like the other nine — it's needed because the inserting host has no RLS-granted UPDATE
access to `entitlements` at all (no `entitlements` UPDATE policy exists for any client role;
writes only happen via this trigger and the Stripe webhook's service-role client). Predates all
nine RPCs above; omitted from this section until now — no functional change, documentation gap
only (caught 2026-09-17).

**General pattern:** any future check that needs to read `events` (or another RLS-protected table)
on behalf of an anonymous guest should follow this same SECURITY DEFINER approach — a small,
purpose-built function with a pinned `search_path` — rather than a raw correlated subquery in the
policy body. A raw subquery is evaluated under the *calling* role's RLS context and will silently
return zero rows for anything the caller can't already see, which is exactly what caused the
`check_guest_session_insert_allowed` bug.

---

## 6. WHAT IS BUILT AND WORKING

### Core product
- Host auth (signup/login/logout) via Supabase
- Pricing page — 3 consumer tiers with T&C gate on all Book Now buttons
- Stripe checkout (TEST MODE) + webhook handler (entitlements written server-side)
- Event creation form with tier guard + retry on Supabase insert
- QR code generation (links to `eventsnapshotco.com/event/{id}`) + PNG download
- Guest browser camera — rear/front toggle, shot countdown, film strip thumbnails
- Photo capture: resize to 1200px long edge → adaptive JPEG compression (target 800 KB, quality loop 0.85 → 0.55) → upload with retry → createObjectURL preview
- Album reveal with countdown timer (tier-aware expiry: 5/14/60 days)
- Host approval gate — public albums require host sign-off before guests can view
- Guest-facing album view (GuestAlbumView) — read-only, 3-column grid
- Guest session persistence — device fingerprint, resume with correct shot count, email capture
- Demo event flow (admin-only: eventsnapshotco@gmail.com)
- Host dashboard with guest/photo counts, QR card, approval prompt
- HostDashboardEmpty shown when no active event
- Page refresh restores host event state from Supabase
- Payment polling with linear backoff (2s × attempt, up to 5 attempts)
- Privacy Policy + T&Cs page (/legal route)
- Checkout endpoint validates caller via Supabase JWT (Authorization header, service role client — userId no longer trusted from request body)
- Camera page locks proactively at reveal (30s interval, no tap required)
- Download All button in host album view (zip via fflate)
- Album sort toggle — chronological vs grouped by photographer
- Privacy Policy DPO section — dedicated `## Data Protection Officer` heading between sections 1 and 2, showing Jack Freegrove / eventsnapshotco@gmail.com; source has `// TODO` to update email once Google Workspace is live. `renderMarkdown` strips `//` lines so they are invisible on the rendered page.
- Album photos served via signed URLs (`createSignedUrls`, 1hr expiry) since commit `cee3cd6` (2026-12-06), replacing `getPublicUrl`. **This is step 1 of the storage-privacy fix only — the bucket is still public and the SELECT policy is still permissive, so this change alone does not yet restrict who can view photos. See §7.**

**Not actually working despite being purchasable — see §7:** Archive add-on subscription (€15/yr)
and Premium's advertised "1 year free" archive. Both can be bought/applied, but neither protects
an event's photos from the cleanup cron (confirmed from code 2026-12-06).

### Claude Code hooks (23 June 2026)
See section 13 for full detail. Summary:
- `security-scan.js` — PreToolUse on Write/Edit/MultiEdit/Bash: blocks hardcoded Stripe/Supabase/Resend secrets and dangerous bash patterns (`curl | bash`, `rm -rf /`, fork bomb, etc.)
- `memory-persist.js` — Stop hook: appends session timestamp to `memory/sessions.log`
- Both registered in `.claude/settings.local.json`; hooks use `.claude/hooks/package.json` to declare CJS so `require()` works despite project `"type":"module"`

### Serverless hardening (7 June 2026)
- 10s AbortController timeout on `supabase.auth.getUser` in `create-checkout-session.js` (Promise.race + AbortController)
- 10s AbortController timeout on entitlement DB write in `stripe-webhook.js` (`.abortSignal()`)
- Stripe SDK `{ timeout: 10_000 }` per-request option on checkout session creation
- Timeout in webhook returns 200 (not 503) to prevent Stripe retrying and creating duplicate entitlements

### Email sequence (7 June 2026)
All emails sent from `hello@eventsnapshotco.com` via Resend. Failures are silent to the user (logged only).

| # | Email | Trigger | Status |
|---|---|---|---|
| 1 | Purchase confirmation | Stripe webhook `checkout.session.completed` | **Live** — fire-and-forget after entitlement write |
| 2 | Event created + QR URL | App.jsx `handleCreate` after Supabase insert | **Live** — POST to `/api/send-event-created`, fire-and-forget |
| 3 | Album reveal | Cron: `reveal_time <= now() AND reveal_notified_at IS NULL` | **Built, dormant** — needs Vercel Pro |
| 4 | 48h expiry warning | Cron: `expires_at <= now()+48h AND expiry_notified_at IS NULL` | **Built, dormant** |
| 5 | Archive upsell | Same cron tick as Email 4 (skipped if archive entitlement exists) | **Built, dormant** — the skip condition itself is dead code; see §7, archive entitlements are never written |

Idempotency: `reveal_notified_at` and `expiry_notified_at` columns on `events` prevent duplicate sends.

### Storage cleanup cron (7 June 2026)
- Handler: `api/cron-cleanup-storage.js`
- Schedule: daily 03:00 UTC (`0 3 * * *`) — **active**, Hobby-compatible
- Deletes storage for events where `expires_at <= now() AND archived = false AND archive_expires_at IS NULL AND storage_cleaned = false`
- Belt-and-suspenders: also skips if host has an `archive` entitlement row — **this entitlement is never actually written; see §7**
- Batch deletes in groups of 100; marks `storage_cleaned = true` only after all batches succeed
- **Lists objects via a single `.list(event.id)` call with no options — defaults to `limit: 100`; events with more than 100 photos keep the remainder forever. See §7.**
- Logs: events processed, events skipped, files deleted, errors
- `CRON_SECRET` bearer auth required since commit `3778b77` (2026-09-18) — **the secret itself was never set in Vercel until 2026-12-06**, so every nightly run 401'd for over two months. Fixed; see DECISION_LOG.md.

---

## 7. KNOWN OUTSTANDING TASKS

| Task | Blocker |
|---|---|
| Activate dormant email crons (Emails 3–6) | at Vercel Pro upgrade. See DORMANT_CRONS.md |
| Supabase Pro upgrade | Same date — prevents free tier pausing under load |
| Switch Stripe to live mode | After Professional Indemnity Insurance confirmed. **DO NOT switch without explicit instruction.** |
| Professional Indemnity Insurance | ~€300–500/year — Jack to arrange |
| Transactional email domain auth | hello@eventsnapshotco.com sending via Resend — confirm DKIM/SPF now that DNS is live |

### Open findings — verified from code and live checks (2026-12-03 to 2026-12-06)

- **Photo storage still publicly readable.** The `photos` bucket has `public = true`, and the
  `storage.objects` SELECT policy `Allow public reads` only checks `bucket_id = 'photos'` — no
  reveal/approval/ownership condition at all. *Evidence:* confirmed 2026-12-03 — `anon` could list
  and read photos of a private, unapproved event directly via SQL. **Plan:** app switched to signed
  URLs (**DONE**, commit `cee3cd6`, 2026-12-06) → unique-per-session upload paths + drop `upsert:true`
  → strict SELECT policy (no pre-reveal carve-out) → bucket set private. The bucket is still public
  and the SELECT policy is still permissive today — no access-rule change has landed yet.
- **Same-name collision.** Two guests entering the identical display name at one event silently
  share one storage path and one photo quota. *Evidence (confirmed from code, 2026-12-06):*
  `GuestCamera.takeShot`'s path is `${event.id}/${sanitiseName(takerId) || 'guest'} ${shots.length + 1}.jpg`
  with `upsert:true` — a second device using the same name overwrites the first guest's file; and
  `check_photo_insert_allowed` counts `WHERE event_id = ... AND taker_name = ...`, so the two guests
  share one combined quota rather than one each.
- **`cron-cleanup-storage`'s 100-item list limit.** `.list(event.id)` is called with no options, so
  it defaults to `limit: 100` (Supabase JS docs). For any event with more than 100 photos (possible
  on Premium's unlimited-guest tier), only the first 100 get deleted and the rest are orphaned
  permanently once `storage_cleaned` flips to `true` — nothing re-queues a "clean" event.
- **Archive add-on and Premium's "1 year free archive" do not protect anything.** *Evidence
  (confirmed from code, 2026-12-06):* `stripe-webhook.js`'s `ENTITLEMENT_TIERS` set is
  `{momento, classic, premium}` — `'archive'` isn't in it, so a standalone Archive purchase's
  `checkout.session.completed` event is silently dropped with no entitlement row ever written.
  Separately, no code path anywhere writes `events.archived` or `events.archive_expires_at` — both
  are only ever initialized `false`/`null` at event creation. `cron-cleanup-storage`'s skip
  conditions are therefore never triggered by either path: **photos are deleted at the normal tier
  expiry regardless of whether Archive was purchased or is "included" with Premium.**
- **Leaked password protection disabled.** Supabase security advisor
  (`auth_leaked_password_protection`, WARN) — HaveIBeenPwned checking is off for Auth. Requires
  Supabase Pro (dashboard returned "available on Pro Plans and up", 2026-12-06). Enable at Pro
  upgrade.
- **Admin `AnalyticsDashboard` queries `event_analytics` directly from the browser** (App.jsx
  ~1821) as the signed-in admin. Since the 2026-09-18 host-scoping migration, RLS only returns rows
  for events the admin account itself owns — so the cross-host admin view will show only the
  admin's own events. Side effect of the 09-18 fix, never checked. **UNVERIFIED in practice**
  (table empty). Fix later via a server-side/admin path, not by loosening RLS.
- **`STRIPE_SECRET_KEY` Vercel configuration issues.** Set for `development, preview, production`
  (breaks the Production/Preview-only pattern every other server secret follows), stored as Vercel
  `type: encrypted` rather than `sensitive` (flagged by Vercel's own scanner,
  `securityIssues: ["readable-secret"]`), and its TEST-mode value was incidentally displayed in a
  Claude Code transcript on 2026-12-06. **Action:** remove the `development` target, re-add as
  `sensitive`, roll the test key in Stripe's dashboard.
- **Stripe price IDs hardcoded in two places.** `PRICES` in `src/App.jsx` and `VALID_PRICES` in
  `api/create-checkout-session.js` both hardcode the same four price IDs independently — both must
  be updated together at go-live, and it's easy to update one and miss the other.
- **Host dashboard / UI gaps.** `HostDashboard` shows only the most recently created event — a host
  with multiple past events has no UI path to any album but the newest. The "Expires in N days"
  display reflects the tier's configured length (`TIER_EXPIRY_DAYS`), not the actual remaining time
  from `expires_at`. `handleDownloadAll`'s zip filename sanitiser strips hyphens along with every
  other non-alphanumeric character, with no word-boundary preserved.
- **Legacy non-UUID storage folders.** `Demo Event ef67caf3` (1 object) and `First Ever Photo`
  (5 objects) in the `photos` bucket predate the current `{event-uuid}/...` path convention and
  don't correspond to any `events` row. To delete once the storage-privacy fix lands.

**Resolved 2026-09-15/16:** `guest_sessions` had two RLS vulnerabilities not previously listed
here — the SELECT policy exposed every guest's email, taker name, and device fingerprint to any
anonymous caller with no row-level filtering, and the UPDATE policy's WITH CHECK was a
self-referential tautology that silently dropped every update once the SELECT policy was fixed
(the stale policy itself has since been dropped, not just bypassed). Both fixed — see
DECISION_LOG.md.

**Resolved 2026-09-17:** `storage.objects` had no UPDATE policy at all — only INSERT existed, so
`upsert: true` retries silently 403'd whenever a shot's path already had an object, breaking
GuestCamera's documented lost-response retry path in takeShot. Added `Allow updates to valid
event paths`, reusing `check_storage_upload_allowed(event_id)` (the same function already backing
the INSERT policy) for both `USING` and `WITH CHECK`. Verified live via `SET ROLE anon`: a
positive control overwrote an existing object at a private, not-yet-revealed event's path, while
negative controls confirmed a revealed event and a nonexistent event both still deny; `anon`
already held the table-level UPDATE grant, so this was purely an RLS-policy gap, not a missing
grant. Also verified end-to-end via the actual app client — real anon key, real Storage REST API,
from the running dev server — where an upload followed by a retry against the same path returned
the same object id with the retried bytes persisted. Fixed — see DECISION_LOG.md.

**Resolved 2026-09-18:** `event_analytics`'s SELECT and UPDATE policies were unscoped
(`to authenticated` with `qual = true`), letting any logged-in host read or modify any other
host's event analytics. Fixed via migration `20260918011710_tighten_event_analytics_to_owning_host`
— both policies now gated by `EXISTS (... e.host_id = auth.uid())`. **Not yet tested against real
data** — the table is currently empty (0 rows, 0 distinct hosts as of 2026-12-06), so the
host-scoping logic has only been verified by reading the policy SQL, not by exercising it against
real cross-host rows. Test once events start producing analytics rows.

### Future only — do not build yet
- Custom branding add-on (€49/event)
- Venue licensing portal

---

## 8. ENVIRONMENT VARIABLES

Actual Vercel configuration as of 2026-12-06 (names, targets, and Vercel's own `type` — never
values):

| Variable | Target(s) | Vercel type | Notes |
|---|---|---|---|
| `CRON_SECRET` | production | sensitive | Added 2026-12-06 — see DECISION_LOG.md |
| `VITE_ADMIN_EMAIL` | development | sensitive | |
| `VITE_ADMIN_EMAIL` | production | sensitive | |
| `RESEND_API_KEY` | preview, production | sensitive | |
| `STRIPE_WEBHOOK_SECRET` | preview, production | sensitive | |
| `SUPABASE_SERVICE_ROLE_KEY` | preview, production | sensitive | **High — never expose to frontend** |
| `STRIPE_SECRET_KEY` | development, preview, production | encrypted | **See §7 — should be Production+Preview only, type sensitive, and rolled** |
| `VITE_STRIPE_PUBLISHABLE_KEY` | development, preview, production | encrypted | Frontend-safe by design |
| `VITE_SUPABASE_URL` | production, preview, development | encrypted | Frontend-safe by design |
| `VITE_SUPABASE_ANON_KEY` | production, preview, development | encrypted | Frontend-safe by design |

`STRIPE_PRICE_MOMENTO` / `STRIPE_PRICE_CLASSIC` / `STRIPE_PRICE_PREMIUM` / `STRIPE_PRICE_ARCHIVE`
are **not set in Vercel and not used anywhere in the code** (price IDs are hardcoded — see §7) —
removed from this table; don't assume they exist.

All server-only variables are set in Vercel dashboard. Frontend variables prefixed `VITE_` are also in `.env.local` for local dev.

---

## 9. CODING RULES — NEVER VIOLATE

1. NEVER hardcode API keys, Stripe keys, or Supabase credentials in code
2. NEVER rename `.flash-overlay`, `flashing`, or `setFlashing` — these are the camera shutter effect
3. NEVER switch Stripe to live mode without explicit instruction
4. NEVER introduce TypeScript, Tailwind, or new UI libraries
5. NEVER modify Supabase RLS policies without showing exact SQL first for review
6. NEVER delete or overwrite working components without explicit confirmation
7. NEVER push without a descriptive commit message
8. ALWAYS explain what you are about to do in plain English before writing code
9. ALWAYS make one change at a time — confirm it works before proceeding
10. ALWAYS match existing code style and naming conventions
11. NEVER split App.jsx into multiple files
12. NEVER modify email templates without confirming the change with Jack first
13. ALWAYS — before ending any session that changed DB schema, RLS policies, or App.jsx behavior — propose one line for DECISION_LOG.md (see that file for the one-line format) and add it once Jack confirms.
14. NEVER print the contents of any `.env` file. To check a variable exists, report its NAME only (e.g. `grep -c '^NAME=' .env.local` or list keys with values stripped).
15. NEVER run `git stash` / `reset` / `checkout` / `restore` without explicit instruction.
16. Verification-first: "fixed" means shown with live evidence. Access-control fixes are tested as
    the restricted role with a positive control; test the failure path, not just the happy path;
    sweep for the same bug pattern elsewhere; say **UNVERIFIED** when you can't prove something.

---

## 10. KEY CODE CONVENTIONS

- DB columns are `snake_case`; JS state uses `camelCase`. `rowToEvent()` is the single mapping function.
- `taker_name` in both `photos` and `guest_sessions` stores a guest display name string (e.g. "Uncle Dave") — it is NOT a foreign key.
- `upsert: true` on storage uploads is intentional — prevents orphaned file blocking retry when DB insert fails after a successful upload.
- All magic values live in the module-level constants block at the top of `App.jsx`. Add new ones there — do not inline them.
- `sanitiseName()` is a module-level utility. Do not redefine it inline.
- Blob URLs from `URL.createObjectURL()` are used for local shot previews in `GuestCamera` and are revoked on unmount via a dedicated cleanup effect.
- Serverless functions create their own Supabase client using the service role key directly — they do not import from `src/supabase.js`.
- Email failures are always silent to the user — log with `console.error`, never surface in UI.

### Components in App.jsx
`SignUp` · `Login` · `PrivacyPage` · `TermsPage` · `PricingPage` · `CreateEvent` · `HostDashboardEmpty` · `HostDashboard` · `AlbumView` · `EmailCapture` · `GuestCamera` · `GuestEntry` · `GuestAlbumView`

---

## 11. DEPLOYMENT WORKFLOW

```bash
git add <files>
git commit -m "type: description"
git push origin main
# Vercel auto-deploys in ~60 seconds
```

Always use descriptive commit messages. Never push without one.

---

## 12. DORMANT CRONS

See `DORMANT_CRONS.md` in the project root.

To activate on Vercel Pro: move both entries into the `"crons"` array in `vercel.json` and redeploy.

```json
{ "path": "/api/cron-reveal-notify", "schedule": "0 * * * *" },
{ "path": "/api/cron-expiry-warn",   "schedule": "0 * * * *" }
```

Both handlers are fully built and tested. The only blocker is the Vercel Pro plan (required for hourly schedules).

---

## HOW TO START EACH SESSION

```
[TASK]: What needs doing
[FILE]: Which file(s)
[CURRENT STATE]: What the code does now
[DESIRED STATE]: What it should do after
[CONSTRAINTS]: Any limitations
[DO NOT TOUCH]: Related code that must not change
```

---

## CRITICAL — MCP CONFIGURATION — DO NOT TOUCH

The following MCP servers are configured and working. They must never be modified, removed, or re-added without explicit instruction from Jack. Never run claude mcp add, claude mcp remove, or any command that modifies ~/.claude.json without Jack explicitly requesting it.

WORKING MCP SERVERS (confirmed 13 June 2026):
  - supabase  → connected (user-level, HTTP, 20 tools)
  - github    → connected (user-level, HTTP, 44 tools)
  - vercel    → connected (user-level, OAuth authenticated, 18 tools)

HOW VERCEL MCP WORKS (do not redo this):
  Vercel MCP uses OAuth — NOT API tokens. API tokens do not work.
  If Vercel shows as failed in a future session:
    Type /mcp inside Claude Code, select Vercel, re-authenticate in browser.
    That is the only fix needed. Do not touch config files or create tokens.

NEVER:
  - Run claude mcp remove vercel
  - Run claude mcp add vercel (any variant)
  - Edit ~/.claude.json for MCP purposes
  - Create Vercel API tokens for MCP use
  - Modify any MCP server without Jack explicitly requesting it
  - Assume an MCP is missing without checking /mcp first

---

## ANALYTICS LAYER — STATUS (updated 2026-12-06, supersedes the 13 June 2026 note)

LIVE IN PRODUCTION:
  - `event_analytics` table — RLS enabled, now host-scoped (see §7, resolved 2026-09-18)
  - `AlbumView`'s reveal-opened tracking `useEffect` (reads/writes `event_analytics.reveal_opened`)
  - `AnalyticsDashboard` component exists in App.jsx

CURRENT STATE: `event_analytics` has **0 rows** as of 2026-12-06 — the table has never been
exercised with real data, so the host-scoping fix above is verified by reading policy SQL only,
not by a live test. `api/cron-reveal-notify.js`'s analytics call is dormant along with the rest of
that cron (needs Vercel Pro — see §12).

BLOCKER (from the original 13 June note) carried forward for reference: `hello@eventsnapshotco.com`
needed a Supabase auth password before the admin analytics view could be used — Google Workspace is
now live (see EMAIL section below), which should have resolved this; **not re-verified this
session.**

---

## MONTHLY INFRASTRUCTURE COSTS (planned)

  Vercel Pro        $20/month   — needed to activate email crons
  Supabase Pro      $25/month   — prevents free tier project pausing
  Google Workspace  €5.20/month — business email inbox (now live, confirmed 2026-11-12)
  Resend            Free tier   — 3,000 emails/month sufficient for launch
  TOTAL             ~€46/month (recurring)

  Professional Indemnity Insurance   ~€300–500/year (estimate, ANNUAL — not part of the monthly
  total above) — required before switching Stripe to live mode. Jack to arrange.

---

## EMAIL — hello@eventsnapshotco.com

  Google Workspace is live (Jack confirmed 2026-11-12) — hello@eventsnapshotco.com now has a
  working inbox; Resend remains the outbound sender for transactional email.
  Still outstanding: confirm DKIM/SPF for Resend now that DNS is live (see §7), and update the
  Privacy Policy's DPO section email from eventsnapshotco@gmail.com to hello@eventsnapshotco.com
  (source has a `// TODO` marker for this — see §6).

---

## 13. CLAUDE CODE HOOKS (installed 22 June 2026)

Two hooks are registered in `.claude/settings.local.json` and live in `.claude/hooks/`.

### security-scan.js — PreToolUse (Write | Edit | MultiEdit | Bash)

Blocks the operation and exits with code 2 if any of the following are detected:

**Secret patterns in file content (Write/Edit/MultiEdit):**
- Stripe secret key (`sk_test_*` / `sk_live_*`)
- Stripe webhook secret (`whsec_*`)
- Resend API key (`re_*` ≥ 24 chars)
- JWT token that looks like a Supabase service role key (very long, 3-part base64url)

**Safe skips:** `.env` / `.env.local` / `.envrc` files are not scanned. Lines containing
`process.env.VARIABLE` or `import.meta.env.VARIABLE` are not scanned (those are env
references, not hardcoded values). Comment lines (`//`, `*`, `#`) are also skipped.

**Dangerous Bash patterns:**
- `curl | bash` / `curl | sh` (or wget equivalents)
- Fork bomb (`:(){ :|: & };:`)
- `dd` writing to a block device (`/dev/sda`, `/dev/nvme*`, etc.)
- `rm -r*` on dangerous targets: `/` (root), `~` (home), `.` (current dir), `*` (bare wildcard)

**To bypass a false positive:** adjust the relevant pattern array at the top of
`.claude/hooks/security-scan.js`, or temporarily rename the hook file.

### memory-persist.js — Stop

Runs when a Claude Code session ends. Appends one line to:
`~/.claude/projects/C--Users-Jack-flash-app/memory/sessions.log`

Format: `<ISO timestamp> | sid=<session-id-prefix> | memory_updated=<true|false>`

`memory_updated` is `true` if any `.md` file in the memory directory was modified within
the last 2 hours of the session. This creates an audit trail for when sessions occurred
and whether memory was saved during them.
