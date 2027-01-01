# Navera — Fresh Paneer Ordering Site

Read this before doing anything. It carries context from the build so far —
without it you'd be starting blind. `docs/NAVERA_WEBSITE_MASTER_SPEC.md` is
the full locked specification; this file is the working summary.

## What this is

A made-to-order fresh paneer business in Koliyanur, Viluppuram, delivering to
apartment communities in Chennai. Milk + fresh lemon only — no vinegar, no
preservatives, no additives. Prepared after the order is placed, not stocked.
Operated by Gowri. FSSAI 22426358000260.

The milk is described to customers as **"From free-roaming cared cows, around
100 km away from Chennai."** — see the sourcing rule under Business rules.
"Country cow milk" is the old wording and must not go back on the site.

This repo is the customer-facing ordering site: Next.js (App Router), talking
directly to Supabase via two RPC functions, no ORM, no auth SDK on the public
side. Deployed on Vercel.

**Voice:** warm, honest, plain, never hyped. Canonical phrasing: "Prepared
after your order." Never use "Made to Order" or "Subscription" — the brand
says "Fresh Paneer, Every Week" instead of subscription.

## The home page is the customer app (2026-12-20, branch `feat/web-app`)

`/` serves the customer app from the sibling repo `C:\projects\navera-app`
(its `public/`), copied into **`public/app/`** and committed so Vercel builds
without the other repo. **After an app change, run `npm run sync-app` and
commit.** `public/app/SYNCED_FROM.txt` says which app commit the copy is.

- `scripts/sync-app.mjs` leaves out `config.js`, `admin.html` (the app's local
  server dashboard) and `public/` (its farm-photo folder), and sets the copied
  `index.html`'s title, description and icon. Nothing else is changed.
- **`public/app/config.js` is generated, never committed** (git-ignored):
  `scripts/app-config.mjs` runs as `prebuild` / `predev` and writes it from
  `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` (else
  `NEXT_PUBLIC_SUPABASE_KEY`, the name this repo already uses). Production
  gets LIVE and Preview DEV from Vercel's env. A missing value fails the build,
  and so does Preview pointing at LIVE or Production at DEV.
- `next.config.js` rewrites `/` → `/app/index.html` (address stays `/`) and
  serves each top-level `public/app` entry from the root as a **fallback**
  rewrite, because the app asks for `/config.js`, `/vendor/…` etc. Fallback
  means any page or file of this site wins, so nothing existing is shadowed.
- **The old order form moved to `/order`**, unlinked and `noindex`, as a
  fallback for a week or two. Much of this file still calls it "the order
  page" / "/"; read those as `/order`.
- Links to `/` from the site's own pages are plain `<a>`, not `next/link`: `/`
  is a static file, not a Next route, so it needs a full page load.

## Division of labour (do not drift from this without asking)

- **Claude builds.** Stay within P0/P1 scope (see master spec §33) unless
  there's a stated business reason to go further.
- **Never change a locked business rule silently.** If a decision in the spec
  conflicts with what's being asked, say so — don't quietly resolve it.
- **Never claim a feature works until it has been tested** against the real
  database, not just "the code should do X."
- **No further planning/spec-revision rounds.** The 28-day plan is frozen.
  Build, or test with a real person. If asked to re-review the plan, say so
  and propose building instead.

## Supabase DEV project — test against this, never the live one

Since 2026-12-11 there is a DEV project, ref `rnwsmaktsklyyceyjtga`, with the
live schema plus the app's additions (wallet, weekly, app orders). Local work
reads it through a git-ignored `.env.local` setting `NEXT_PUBLIC_SUPABASE_URL`
/ `NEXT_PUBLIC_SUPABASE_KEY`; Vercel **preview** deployments use the same DEV
values, and production stays on the live project below. **Never point a test
at the live project.** Test orders on DEV carry `ADMIN-R1 TEST` (or similar)
in `notes`; one with a wallet ledger entry cannot be deleted (the ledger's
foreign key is `ON DELETE RESTRICT`), so it stays as a cancelled row.

## Supabase — already live, do not recreate

- Project: **Navera**, ref `vslcxoshqwlomdrdpmqx`, region `ap-south-1` (Mumbai)
- URL: `https://vslcxoshqwlomdrdpmqx.supabase.co`
- Publishable/anon key (safe to be public — RLS is what protects data, not
  key secrecy): `sb_publishable_af0TFU_gi3U84MgLIDhc3A_LEUlCVZV`
- These are already inlined as defaults in `lib/db.js`, so the site runs with
  no `.env` file required. Override with `NEXT_PUBLIC_SUPABASE_URL` /
  `NEXT_PUBLIC_SUPABASE_KEY` if ever needed.
- If you have the Supabase MCP connector available in this session, it can
  reach this same project directly for schema work. If not, schema changes
  can also be made from the Claude.ai chat where this was built — that
  session has the connector configured.

### Schema (8 tables, RLS on all of them)

`settings` (single row — cutoff, delivery days, window, litres/kg, lemons/litre,
min order, delivery charge — all admin-editable from `/admin` → Settings since
2026-08-14, never hardcode these), `delivery_areas`,
`products`, `customers` (phone is identity, `access_token` is the private
account-wide "My Navera" link — no passwords, no OTP), `orders` (NAV-001 style
reference, plus its **own** `access_token` opening that one order, and
`delivery_name` / `delivery_area_id` / `delivery_flat` holding what was typed
for that order — all four added by the 2026-08-17 security fix),
`order_items`, `subscriptions`, `subscription_skips`.

`orders` also carries `order_type` / `payment_status` / `payment_method` /
`paid_at` since 2026-08-21 — see the payment-and-samples section below. The
sample rule is enforced by a trigger **and** a constraint, not by the admin UI.

**RLS is deny-by-default.** Public (anon) role has zero direct read access to
customers, orders, order_items, subscriptions. It can only read `settings`,
active `delivery_areas`, active `products`. All public reads of private data
and all public writes go through four `SECURITY DEFINER` functions:

- `get_ordering_info()` — returns everything the order page needs: cutoff,
  delivery dates already computed server-side, areas, products, prices.
- `place_order(...)` — the only public write path. Validates phone format,
  recomputes the cutoff server-side (never trust a date from the browser),
  checks the area exists and is active, prices items from the `products`
  table (never from client input), **always writes `order_type = 'sale'`** —
  explicitly at the insert since 2026-08-21, and `order_type` is deliberately
  not a parameter, so a browser cannot ask for a free order —
  creates/updates the customer by phone,
  creates the order and items, returns the reference + a link token — **which
  one depends on whether the customer is new, see the two-token rule below.**
  Also
  takes optional `p_time_preference` / `p_address_note` (see the delivery-time
  rule below). Both are conveniences, so an unrecognised preference is coerced
  to null and the note is trimmed and capped at 200 chars, rather than
  refusing the order over a cosmetic field.
  - **Rate limits (added 2026-08-20), all read from `settings`, none hardcoded.**
    They sit after the cutoff and delivery-day checks and before the items loop,
    so a refusal writes nothing and a customer picking a non-delivery day hears
    that rather than "the day is full":
    - `max_orders_per_phone_per_day` (5) — orders from one phone in a rolling
      24 hours. Counts every order, cancelled ones included.
    - `max_orders_per_delivery_date` (60) — non-cancelled orders on one date,
      the circuit breaker on what can actually be made in an evening.
    - `duplicate_window_seconds` (120) — a second order from the same phone for
      the same delivery date inside the window is treated as a double tap.
    - **`p_source` of `manual` or `whatsapp` skips all three.** A WhatsApp order
      has already arrived and refusing to record it is what breaks the milk
      forecast; Gowri may also key several in a row. The test is
      `coalesce(p_source, '')` — a bare `not in` would return null on a null
      source and silently skip every check.
    - All three raise `P0001` with a message written to be read by a customer,
      because `lib/db.js` passes raise-exception text straight through to the
      page. Keep them in Navera's voice; no codes, no jargon.
    - Backed by `orders(customer_id, created_at)`. The pre-existing
      `orders_customer_idx` covers only the leading column.
  - Note for future changes: adding a parameter means a **new signature**, so
    the function has to be dropped and recreated, not `CREATE OR REPLACE`d —
    otherwise the old overload lingers and a call becomes ambiguous. Grants
    are lost on drop, so re-`grant execute` to `anon`, `authenticated` and
    `service_role` afterwards (`PUBLIC` stays revoked).
  - **`PUBLIC` really is revoked now, on all four functions** — the founder
    revoked it on `place_order` directly on 2026-08-16. Until then this note
    described the intent and `place_order` alone still carried the default
    `PUBLIC` grant it was created with. Not a hole (`anon` has the same
    capability and the function is meant to be public), but the drift is worth
    knowing about because a **newly created function is granted to `PUBLIC` by
    default** — the `revoke` is a required step, not a tidy-up. Check with
    `has_function_privilege('public', oid, 'EXECUTE')`, which should be
    `false` for all four while `anon` stays `true`. Re-checked 2026-08-19,
    including `get_order_by_token`: `anon` true, `public` false on all four.
- `get_my_orders(p_token)` — added 2026-08-16, the read behind `/my/<token>`
  (spec §15). Takes the customer's `access_token` and returns only that
  customer's own name, community, flat and last 20 orders with their items.
  **It never returns the phone, the token, customer notes, or any id.**
  - **Every failure returns SQL `null`, and that uniformity is the feature.**
    Unknown token, truncated token, one character altered, a rotated token, a
    blocked customer, and a real customer with no orders are all
    indistinguishable — there is deliberately no "not found" error and no
    empty-but-present payload, because either would confirm that a guessed
    token exists. The page above it says one identical thing for all of them
    too; verified by fingerprinting the rendered HTML for six bad-token
    variants, all byte-identical (1388 bytes, same digest) against a different
    valid response. **Do not add a distinguishing error message here.**
  - Revocation needs no schema change: rotating the column
    (`update customers set access_token = encode(gen_random_bytes(24),'hex')`)
    makes the old link return null like any other unknown token. `is_blocked`
    also suppresses the whole payload.
  - There is a cheap `length(p_token) between 24 and 128` guard before the
    lookup. It exists to stop a megabyte of text reaching the query, not as
    validation — it returns the same null as everything else.
- `get_order_by_token(p_token)` — added by the founder's 2026-08-17 security
  fix. Takes an **order's** `access_token` and returns that one order, in the
  same payload shape `get_my_orders` uses plus a `'scope': 'order'` field, so
  the page can say honestly that the link opens one order rather than a
  history. Same null-for-everything rule, same length guard, and `is_blocked`
  on the owning customer suppresses the whole payload. It never returns a
  token, a phone or an id either.

**The two-token rule — the single most load-bearing thing on this page.**
Since 2026-08-17 there are two kinds of private link and they are not
interchangeable:

- **New customer** → `customers.access_token` → `get_my_orders` → the whole
  account. Safe to hand out at that moment precisely because the order just
  placed *is* the entire account: it exposes nothing the caller did not type.
- **Returning customer** → `orders.access_token` → `get_order_by_token` → that
  one order and nothing else. `place_order` deliberately does **not** re-issue
  the account token to anyone who types a known phone number, because a phone
  number on a public form is not proof of ownership. Recovering a lost account
  link is a WhatsApp conversation, not something ten guessable digits buys.

The same fix also stopped `place_order` overwriting the stored customer row
from the form. What was typed is recorded against the order instead, on
`orders.delivery_name` / `delivery_area_id` / `delivery_flat` — so an order
placed on a neighbour's number can no longer redirect their next delivery.
`get_order_by_token` reads those, falling back to the account's for older rows.

**Anything reading a token must resolve both kinds**, because each function
returns the same `null` for the other's token type as it does for a forgery.
This was learned the hard way: `/my/<token>` called only `get_my_orders`, so
every repeat customer's confirmation link — a perfectly valid one — landed on
"This link didn't open" (reported as NAV-019, fixed 2026-08-19). The page now
asks both, **in parallel rather than one after the other**: same two calls for
a good token and a bad one, so response time cannot tell a guesser which kind
of token they hit, and a returning customer's page is not a round trip slower
than a first-timer's. Keep that shape if this is ever touched again.

**Keep this pattern for every future public-facing feature** (Order Again,
Change Tomorrow's Order, subscriptions, skip/pause): a narrow
`SECURITY DEFINER` function that does its own validation, never a direct
table grant to `anon`. This was tested against 7 refusal cases (bad phone,
empty name, past date, after-cutoff, unknown area, no items, missing flat)
plus a valid mixed-pack order — all passed before this was trusted.

## What's built (Days 1–2 of 28)

- **Day 1:** schema, RLS, seed data, security advisor scan clean.
- **Day 2:** the order page (`app/page.js` → `app/OrderFlow.js`). Pack
  selection, date picker (cutoff-aware), delivery details, order summary,
  submission, confirmation screen, WhatsApp deep links (customer help +
  post-order). Includes a 5-step timeline under "What happens after you
  order?" — the print banner's *sequence*, in the site's own words since
  2026-08-20 (You order → We bring in the milk → We make the paneer → We
  pack it → We deliver it). The order of the five steps is the thing that
  matches the banner; the wording no longer does, and that was the founder's
  call, so do not "restore" the banner's labels here.
- Design tokens in `app/globals.css` are derived from the existing Navera
  banner (deep green, cream, mustard, cocoa) for visual consistency across
  print and web. Fonts: Fraunces (display) + Instrument Sans (body), loaded
  via a `<link>` tag in `app/layout.js` rather than `next/font`, because the
  sandbox this was built in couldn't reach Google Fonts to verify a
  `next/font` build — this works but could be switched to `next/font` for a
  small perf gain if you can verify the build with network access.
- **The masthead logo is `public/Logo.png`, and it must not be processed.**
  `Masthead()` in `app/OrderFlow.js` renders it with `next/image`, `fill` +
  `object-fit: contain`, boxed by `.masthead .logo-wrap`. It is the founder's
  finished artwork — cow, barn, sun, leaves, brown "Navera", green "FRESH
  PANEER" — on its own **opaque** cream ground (alpha 255 throughout). It is
  committed byte-for-byte as supplied.
  - **There used to be a `public/navera-logo.png`, deleted 2026-08-14, and the
    note here used to describe flood-filling it transparent.** That was a hack
    for the old *dark green* masthead, where an opaque light background would
    have shown as a white box. The masthead is light now, so the hack is not
    just unnecessary — the founder explicitly ruled it out. Do not make this
    file transparent, and do not "restore" the old one. There is one logo file.
  - The image is **1114 × 601 (1.85358)**. `.masthead .logo-wrap` must carry
    that `aspect-ratio`. It was `1 / 1` for the old square logo; leaving a
    square box around a landscape mark letterboxes it and adds ~50 px of dead
    space under the artwork, which was most of the gap the founder complained
    about.
  - Every pixel of the file's 1-pixel border is exactly **`#F8F6F0`**, flat and
    opaque — which is why `--masthead` can match it outright and the artwork
    has no edge. Using the page's `--cream` there instead puts most of that
    border visibly off-colour, i.e. a box around the logo.
  - The artwork carries its own whitespace — 3.7% of height above, **7.7%
    below**, and under 1% at each side (the "FRESH PANEER" flourishes run
    nearly edge to edge). So the visible gap under the mark is that baked-in
    space *plus* the CSS margin, and the box width is effectively the mark's
    width on screen. Tune the CSS against the rendered result, not on paper.
  - **The founder uploads this file through the GitHub web UI** ("Add files via
    upload" commits), so it can arrive on `origin/main` without ever being in
    the local working copy. If a new logo is mentioned and `public/` doesn't
    have it, `git fetch` before concluding it is missing — and re-sample the
    background and ratio, because a re-export changes both.
- **Day 3:** the admin dashboard (`app/admin/`). Production forecast (litres
  of milk as the hero number, packs by size, kg paneer), orders list for a
  chosen delivery date, manual WhatsApp order entry, and per-order Confirm /
  Dispatch `wa.me` links. Dispatch also sets `status='dispatched'`. See the
  Admin section below for the access pattern. Verified end-to-end in a
  browser against the live database — login, forecast, manual entry for both
  a new and a returning customer, and the dispatch status write.
- **Day 4:** customer-page polish, responsive and accessibility pass. No new
  features and no schema change — see the "Customer page" rules below for what
  is now locked. Verified in a browser at 360 / 414 / 768 px: no horizontal
  scroll at any width, no tap target under 44 px, every text/background pair
  at or above WCAG AA, and all 20 focusable controls carrying a visible ring.
  A throwaway order was placed against the live database to check the
  confirmation screen, then deleted.
- **The database was wiped clean on 2026-08-14**, after the last round of
  testing: every customer, order and order_item deleted, and
  `order_reference_seq` restarted at 1. Verified — the next `nextval()` returns
  1, so **the first real customer gets NAV-001**. There is no reference gap any
  more; earlier notes in this file about the sequence running ahead are
  superseded. `settings`, `products` and `delivery_areas` were untouched.
- **Day 5:** the admin **Settings** screen (`app/admin/Settings.js`) and a
  **lemon** figure on the forecast. `/admin` now has two tabs, Dashboard and
  Settings. Settings edits cutoff time, delivery days, litres per kg, lemons
  per litre, minimum order, delivery charge and the internal delivery-window
  note, writing straight to the `settings` singleton. Forecast maths moved out
  of the component into `app/admin/forecast.js` so it can be exercised on its
  own. Verified: 8 maths cases pass including the founder's measured batch
  (1 kg → 8.5 L → 9 lemons), the same module re-run against real database rows
  agrees with the SQL answer, and a committed delivery-day change was seen to
  add and then remove Wednesday on the live customer page with no redeploy.
  Admin CSS checked at 360 and 768 px — no overflow, seven weekday cells on one
  row, 11 text/background pairs all at WCAG AA.
- **2026-08-16 — first hand-testing round.** Five fixes from the founder's own
  pass over the built site. See the "Private link" and "Order card" sections
  below for the rules each one established.
  - **The confirmation is now a real route, `/my/<token>`** (spec §15), not
    React state. This was a genuine bug: refreshing the confirmation dropped
    the delivery address and returned to step 1, which made the page's own
    "keep this page" line untrue.
  - **The customer's details are remembered on their own device** and offered
    back for review, with a "Not you?" link that clears them.
  - **The order summary doubles as a review step**, with a Change control per
    step that moves focus back to it.
  - **The admin order card was split into two axes** — status, and messages.
  - Verified end to end against the live database: an order placed through the
    browser (NAV-009) landed on its private page, survived a hard refresh and a
    cold load with every cookie and storage key cleared; six bad-token variants
    rendered byte-identical pages; `anon` still gets `42501` on orders,
    order_items, customers and subscriptions over real HTTP. Contrast and tap
    targets re-checked at 360 px on every new control.
- **2026-08-19 — repeat customers could not open their own link.** Since the
  2026-08-17 security fix `place_order` hands a returning customer an
  order-scoped token, but `/my/<token>` still only called `get_my_orders`,
  which answers `null` for one — indistinguishable from a forgery. Every repeat
  customer's confirmation therefore landed on "This link didn't open"
  (reported as NAV-019). The page now asks both functions in parallel and
  renders from whichever answers, and leads with the order itself rather than
  burying it under history. No schema change and no new grant: the fix was
  entirely in the page, which is the right place for it — the database was
  already correct.
  - Verified against the live database as the `anon` role: a fresh order for a
    new phone came back with an account token, one for the existing 9159786085
    with an order token opening only NAV-022, and the full matrix of eight
    tokens (both good ones, the account token, random, truncated, altered,
    over-long, empty) resolved exactly as intended. Seven bad-token variants
    rendered one identical page — same digest, same length — while the valid
    ones did not. The order-scoped page for NAV-019 was checked to contain no
    account token, no phone number and none of that customer's other ten order
    references. Rotating a token was re-confirmed to close the link. Both test
    orders were deleted afterwards so the milk forecast stays honest.
- **2026-08-19 (second round) — the two production screens disagreed.** The
  dashboard counted every live order; the production tab counted only
  `confirmed`. With NAV-007 dispatched, the tab correctly showed nothing left
  to make for Mon 17 Aug while the dashboard still asked for 10.2 litres. Same
  day, same rows, two answers, and the wrong one was the headline a purchase is
  made from. Fixed by moving the filter into `computeForecast` so there is one
  rule rather than two call sites agreeing to differ, and by giving it a `milk`
  field — whole litres, rounded up — that both screens render.
  - Verified with 33 maths cases over the **real Mon 17 Aug rows** pulled from
    the live database: dashboard and production now return an identical
    `{orders, done, toMake, kg, milk, lemons}` both as the day stands
    (1 order, 1 done, 0 to make, 0 L) and with NAV-007 as `confirmed`
    (1.2 kg, 11 L, 11 lemons). The confirmed case was run as an in-memory
    variant of those same rows — **no order's status was changed in the
    database**, which is both the instruction and the safer test.
  - The dashboard now also spells out what it left out ("N already preparing or
    later, not counted"), because a headline of 0 is otherwise
    indistinguishable from a day with no orders.
- **2026-08-19 (third round) — the device now keeps the account link.** Until
  this, only a customer's very first order ever returned an account-wide token;
  every reorder returned an order-scoped one, so a regular customer accumulated
  isolated single-order pages and no history. `navera.you.v1` now carries
  `accountToken` alongside the details, written only after `get_my_orders`
  confirms the returned token really is account-scoped, and never overwritten
  by a later order-scoped one. `place_order`, `get_my_orders` and
  `get_order_by_token` were **not** touched.
  - Verified in a real browser (headless Chromium driving the actual order
    form against a local build): 21 checks covering a first order on cleared
    storage, a repeat order on the same browser, a repeat order on cleared
    storage, "Not you?", and the token never reaching a WhatsApp message, an
    outbound link or visible text. The `place_order` responses and every read
    payload were captured from the live database as `anon` and replayed
    byte-for-byte, SHA-256 verified against the database's own hash.
- **2026-08-20 — `preparing` briefly counted as still to make, then did not.**
  The rule was changed to count `confirmed` + `preparing` and reverted the same
  day by the founder, who identified the double-count: milk is bought before
  Start is pressed, so a `preparing` batch has already been paid for and
  counting it asks Gowri to buy the same litres twice. The counting rule is
  back to `confirmed` only. Recorded because the same argument will recur.
  - Kept from the reverted change, because both are improvements in their own
    right: `computeForecast` returns `notStartedCount`, and the production
    tab's Start button reads it rather than `toMakeCount`. Under the restored
    rule the two are the same set — see the note in the forecast section.
  - Verified in a real browser against live rows, both screens read off the
    rendered page. With the rule counting preparing: Sat 22 Aug (NAV-001,
    preparing, 1.6 kg) showed 14 L on dashboard and production alike, and a
    throwaway dispatched order on Sun 23 Aug showed 0 on both — the dispatched
    exclusion and the shared function verified in the same pass. The same rows
    through the pre-`e38020d` modules gave dashboard 13.6 L vs production 0,
    and 8.5 L vs 0, which is the disagreement that was fixed. 37 maths cases
    pass under the restored rule. The test order was deleted.
- **2026-08-20 — rate limits on `place_order`.** Three additive guard rails on
  a function that is anon-callable by design; the SECURITY DEFINER architecture
  is unchanged and was not "hardened". Limits live in `settings`, so they are
  tunable without a migration. See the `place_order` notes above for the rules.
  - The migration did **not** retype the function body. It read
    `pg_get_functiondef` from the catalogue, spliced in the declarations and the
    checks at two anchors, and refused to run unless each anchor matched exactly
    once — so the token scoping, the untouched-customer-row behaviour and the
    pricing reads are preserved byte for byte rather than by careful copying.
    Worth reusing: it is the safest way to edit a function whose other lines are
    load-bearing security fixes. Same signature, so `CREATE OR REPLACE` kept the
    grants (re-verified: `anon` true, `public` false).
  - Verified against the live function as `anon`: a normal order succeeded, the
    6th from one phone in 24 h was refused, an identical repeat inside two
    minutes was refused, and that same repeat went through with
    `p_source = 'manual'`. Also checked that a phone already at the daily limit
    still succeeds with `p_source = 'whatsapp'`. All eight test orders and both
    test customers were deleted.
- **2026-08-21 — payment tracking and sample orders.** Four columns on
  `orders`, a normalising trigger, a 100g inactive sample product, and the
  admin surfaces for all of it: a sale/sample toggle in manual entry, a payment
  axis on every order card, an unpaid filter, and a Money panel carrying
  outstanding / unpaid count / oldest age and the revenue metrics. See the
  payment-and-samples section above for the rules each one established. Nothing
  on the customer ordering page was touched, and no new anon-executable
  function was added — the only public-path change is `place_order` naming
  `order_type = 'sale'` explicitly at its insert.
  - The `place_order` edit reused the **catalogue-splice** technique from the
    2026-08-20 rate-limit migration rather than retyping the body: read
    `pg_get_functiondef`, splice at two anchors, refuse to run unless each
    matched exactly once. Same signature, so the grants survived
    (re-verified: `anon` true, `public` false).
  - Verified as the real `anon` role against the live function: a website order
    came back `sale` / `pending` / null / null; the 100g pack was invisible to
    a bare `select`, absent from `get_ordering_info`, and refused by
    `place_order` even when named by its literal uuid. As `authenticated`: a
    sample inserted with `total 115`, `payment_status 'pending'` and a method
    was corrected to `not_applicable` / 0 / null on the way in, and again on a
    later attempt to charge it; all three enum constraints raised `23514` on
    bad values; the sample constraint raised `23514` with the trigger disabled.
  - **Blended price per kg was changed the same day**, at the founder's call,
    from `revenue / kgSold` (money collected over all grams sold) to
    `billed / kgSold` — both terms now count every sale, paid or not, so the
    figure no longer drifts as payments arrive. "Revenue collected" remains as
    its own figure beside the outstanding total. See the rule above.
  - 51 maths cases and 65 browser assertions pass. The browser ran real
    Chromium against a production build with every Supabase payload captured
    byte-for-byte off the live database and replayed (the build container has
    no network egress to `supabase.co`), recording every write the page
    attempted. It caught the `₹0 per kg` bug that the maths tests did not.
  - Contrast re-checked at 390 and 360 px: 13 new text/background pairs all at
    or above WCAG AA, no horizontal scroll, no new control under 44 px.
  - Both test orders and the test customer were deleted afterwards so the milk
    forecast stays honest. **`order_reference_seq` now sits at 15**, so the
    next real order is NAV-016 — the gap is testing, not lost orders.
- **Tests: `npm test`** runs `tests/*.test.mjs` with Node's built-in runner
  (forecast counting and the order rules; no dependency). `tests/resolve.mjs`
  lets Node load the app's extensionless imports. Added 2026-12-11 — the
  earlier "N maths cases" in this file were run ad hoc and never committed.
- `.claude/launch.json` already carries a `navera-dev` config, so
  `preview_start` can run the dev server by that name. Note that `npm run
  build` and `next dev` share `.next/`: running a build while the dev server
  is up makes it serve 404s for its own chunks until it is restarted.
- **A folder under `app/` whose name starts with `_` is private to Next and
  gets no route** — `app/admin/__cardtest/` 404s, `app/admin/cardtest/` does
  not. Worth knowing before debugging a "missing" page for ten minutes.
- **Deployed and live.** The old note here said "not yet deployed" and
  described a `403: You don't have permission to create a project`. That was
  resolved long ago — the `navera` project exists on Vercel and every push to
  `main` has auto-deployed since. Corrected 2026-08-16 after confirming 18
  deployments against the repo.
  - Production is **https://naverafresh.in** — the primary domain, and the
    one that serves the HTML. Team `vinothm13579-7150's projects`, project
    `prj_mUpNLTIUiVSxZfFSdYahx9rKs3Fb`, framework auto-detected as Next.js,
    region `iad1`.
  - **`navera-rouge.vercel.app` is no longer the address to check, and
    fetching it does not mean the deploy is broken.** It is still aliased to
    the same production deployment, but Vercel redirects it to the primary
    domain at the edge, so a request to it returns **307** with `location:
    https://naverafresh.in/` and no markup at all. Nothing is wrong when that
    happens — verify against `naverafresh.in`, or follow the redirect. The
    older note here named rouge as production, which was true until the custom
    domain was attached; corrected 2026-08-20. The other two aliases,
    `navera-vinothm13579-7150s-projects.vercel.app` and the branch alias
    `navera-git-main-…`, are also on the same deployment.
  - **Vercel reports the merge commit for production, not the commit you
    pushed.** A production deploy is built from whatever `main` points at, so
    after a PR is merged the deployment's `githubCommitSha` is the *merge*
    commit — `dd494ad`, say, not the `e2a4b8e` that was on the branch. The
    branch's own sha appears only on its preview deployment. **A sha that
    doesn't match what you pushed is the expected result after a merge, not
    evidence the wrong thing shipped**; confirm by checking that your commit
    is an ancestor of the deployed one (`git merge-base --is-ancestor`), and
    then verify the artefact as below.
  - There is no `.vercel/project.json` in the repo and none is needed —
    deploys come from the GitHub integration, not from `npx vercel`.
  - **`READY` is not proof the change shipped.** It means the build finished.
    Verify the deployed artefact itself: fetch the production URL and check
    for markup only the new code emits, and for old markup that should be
    gone. `/` and `/my/<token>` are server-rendered so their HTML shows it
    directly; `/admin` is a client component, so pull the
    `/_next/static/chunks/*.js` it references and grep those, plus
    `/_next/static/css/*` for style changes.

### Admin — a different access pattern on purpose

`/admin` does **not** go through `SECURITY DEFINER` functions. That pattern
exists to make the *public* path safe for `anon`; it has no job once there is
a real signed-in user. Admin signs in with Supabase Auth and queries the
tables directly — the `admin manages X` policies (`ALL` / `to authenticated`
/ `USING true`) plus full table GRANTs to `authenticated` cover every table.
**Do not add SECURITY DEFINER functions for admin features.**

**The one exception is wallet money (2026-12-11).** The wallet ledger is
append-only, so anything that can move wallet money goes through a
`SECURITY DEFINER` function that checks `public.is_admin()` itself:
`admin_cancel_order(p_order_id)`, `admin_delete_order(p_order_id)`,
`admin_wallet_adjust(p_customer_id, p_amount, p_type, p_note)` and
`admin_wallet_summary(p_customer_id)`. The admin calls them through `adminRpc`
in `lib/admin.js`. Nothing else in the admin should, and no new definer
function should be added for a feature that does not touch wallet money.
Admin access itself is now limited to the `admins` table via `is_admin()` —
the `admin manages X` policies read `is_admin()`, not `USING true`.

- `lib/admin.js` — password sign-in against `/auth/v1/token`, session in
  `localStorage`, proactive refresh a minute before expiry plus one retry on a
  401, and a `db()` helper for authenticated PostgREST calls. No SDK, matching
  `lib/db.js`.
- `anon` has **no table GRANT at all** on customers/orders/order_items — a
  direct REST read fails with `42501` before RLS is even consulted. Worth
  knowing: it means a broken RLS policy alone cannot leak those tables.
- **`settings`, `products` and `delivery_areas` are now hardened the same way**
  (fixed 2026-08-14). They used to grant `anon` the full DML set
  (INSERT/UPDATE/DELETE/TRUNCATE) with only a SELECT policy, so RLS alone stood
  between the public key and those tables — an anon `PATCH /settings` returned
  `200 []` (zero rows, nothing written) rather than being refused outright.
  `products` made it worth fixing: `place_order` prices every order from that
  table, so one mis-scoped policy would have meant free paneer.
  `insert, update, delete, truncate` were revoked from `anon` on all three.
  - `anon` now holds only `REFERENCES, SELECT, TRIGGER` on them. Verified over
    real HTTP: PATCH on all three, plus DELETE on products and INSERT on
    delivery_areas, every one refused with `42501 permission denied` **before
    RLS is consulted** — the same belt-and-braces posture as
    customers/orders/order_items.
  - Reads are untouched and must stay that way: `GET settings`, `products`,
    `delivery_areas` all still `200`, and `get_ordering_info()` still returns
    its full payload. The public path only ever reads, which is why nothing
    needed those write grants.
  - **Admin is unaffected** — `authenticated` keeps full DML, re-tested after
    the revoke by updating `settings` as that role. If the Settings screen ever
    starts failing with `42501`, the revoke was applied too broadly; it should
    only ever have touched `anon`.
  - Note when testing this: a `PATCH` with an empty `{}` body is a PostgREST
    no-op that returns `204` **without** reaching the permission check. Send a
    real column value or the test proves nothing.
- **Manual entry deliberately ignores the 6 PM cutoff.** The cutoff governs
  what *customers* may do; a WhatsApp order has already arrived, and refusing
  to record it is what breaks the milk forecast in the first place. This is
  the one place the cutoff is intentionally not applied.
- Manual entry writes in four steps (customer → order → items). If the items
  insert fails the order is deleted again — an order with no items would
  silently under-count milk, which is worse than no order.
- Admin dates are handled as plain `YYYY-MM-DD` strings and "today" is
  resolved through `settings.timezone`, so the forecast can't slide a day if
  the browser is in another zone.
- **Every WhatsApp control stays a real `<a href>`.** They open `wa.me` in a
  new tab and WhatsApp's own Send still has to be pressed, so nothing goes out
  without a human reading it. If one ever needs to do work as well, keep the
  navigation on the anchor and put the work in `onClick` — never `await`
  something and then `window.open()`. The await spends the click's
  user-gesture window and the browser silently blocks the popup, so the thread
  never opens. That was measured in this project, not guessed.
  - **Superseded 2026-08-16: no message control writes anything any more.** The
    note above used to say Dispatch fired a status write from `onClick`. It
    does not. See the order card section below.
- The first table read straight after sign-in can come back `401` while the
  new token propagates. `lib/admin.js` refreshes and retries once, which
  absorbs it; expect to see that 401 in the network log even on a healthy
  login. It is not a bug to chase.

#### Wide screens (added on the `claude/admin-responsive-widescreen-4k2p9x` branch)

`admin.css` had exactly one media query in 922 lines — `max-width: 359px` for
`.ad-pair` — so a 1440px monitor showed a 560px column with ~440px of dead
cream either side. It is now phone-first **plus** min-width breakpoints at
**md 768 / lg 1024 / xl 1280**. Rules to keep:

- **Two custom properties on `.ad` drive everything**: `--ad-pad` (gutter,
  18 → 28 → 32 → 40) and `--ad-max` (column, 560 → 720 → 1080 → 1280). Four
  places used to spell `18px` independently — `.ad-top`, `.ad-tabs`,
  `.ad-wrap` and **`.ad-tablewrap`'s negative margin, which has to cancel the
  gutter exactly or the production table bleeds out of its scroll box**. They
  all read the variables now; do not re-hardcode one.
- **The base rules are the phone layout and stay that way.** Verified by
  pixel-diffing all three tabs at 375px against the previous build: the
  dashboard, production and settings screenshots are **byte-identical**. If a
  change here alters a 375px byte, it is a regression, not a refinement.
- **`.ad-prod-split` is `display: block` below lg on purpose.** A grid item is
  `min-width: auto`, so the table's `min-width: 480px` became the column's
  floor and pushed the whole page sideways at 375px — the exact thing
  `.ad-tablewrap` exists to prevent. `minmax(0, 1fr)` is the same guard on the
  grid track at lg. Every admin grid track here uses `minmax(0, …)`.
- **`.ad-tablewrap` must keep `position: relative`, and it is not decoration.**
  An absolutely positioned `.sr-only` element is only clipped by an ancestor's
  `overflow` if that ancestor is **positioned**. Without `position: relative`
  on the scroll container, the visually hidden header on the Start column sits
  at the table's full width and sets `document.scrollWidth`, so the *page*
  scrolls sideways on a narrow screen — 149/134/95px at 360/375/414.
  - **It presents as "the table is escaping its container", and the table is
    fine.** It scrolls correctly inside its own box the whole time; what is
    outside the box is a 1px invisible span. Check `.sr-only` first, before
    touching the table's `min-width`, the wrap's margins or the split.
  - Fixed in `3d57f34` by adding `position: relative` to `.ad-tablewrap`. The
    same trap applies to any future scroll container holding an `.sr-only`.
- **`.ad-tab`'s md rule must sit *after* the `.ad-tab` block, not before.**
  Same specificity, so source order decides; placed earlier it silently lost
  and the tabs stayed stretched across 1280px.
- `.ad-top` is full-bleed but its contents align to the content column via
  `padding-inline: max(--ad-pad, (100% - --ad-max)/2 + --ad-pad)`. The
  `+ --ad-pad` term is what makes the brand line up with the table below it;
  without it the header sits one gutter to the left.
- **Settings/Communities take `.ad-wrap.is-narrow`** (capped at 720px). A form
  is read along its lines — a 1280px text input is harder to use, not easier.
  `.ad-entry` and `.ad-add` are capped at 640px from md for the same reason.
- **`.field` was not touched.** Admin uses the plain variant and the customer
  page's floating labels depend on `.field.float`; nothing in admin.css may
  reach either.
- **Tap targets: `.ad-refresh` and `.ad-signout` are no longer exceptions.**
  They were 33.5px and 35.5px when this section was first written; both went
  to 44px in #7, the "Or any date" input followed from 43px in #8, and
  `.ad-close` (the ×, 26px) and `.ad-editlink` ("Change details", 20px) in #9.
  **There is no standing exception left in the admin**: every control on every
  tab is at or above 44px, measured at 360/375/768/1280.
  - **Measure with manual entry OPEN.** `.ad-close` and `.ad-editlink` only
    exist while the form is on screen, so a sweep of the closed dashboard says
    "all clear" and means nothing about them. That is exactly how those two
    survived two separate passes before anyone saw them.
  - `.ad-editlink` takes the customer page's `.notlisted` / `.notyou`
    treatment — `inline-flex`, `align-items: center`, `min-height: 44px`, and
    nothing else. It stays a text link: no background, no border, no padding,
    shrink-to-fit width. Verified against a build of the previous commit that
    its left edge and width are unchanged to the pixel (48 / 97) and only the
    box height moved, 20 → 44; every other element in the form measured
    identical. **A link inside a sentence gets height, never a box.**
  - `.ad-close` also takes `min-width: 44px`, unlike the text links: it was
    about 21px wide, and a 44px-tall 21px-wide button is still a 21px-wide
    button. Its right edge does not move (340px before and after) — the glyph
    just centres in its own box.
- **`.ad-fc-grid` has no column-count ladder any more.** It was 2 columns at
  md and 4 at lg, which left three tiles filling three quarters of the panel
  with a ragged gap; #7 replaced the whole thing with a single
  `repeat(auto-fit, minmax(90px, 1fr))` and dropped both media queries. How
  many tiles there are is data — one per pack size actually ordered — so
  auto-fit collapses the empty tracks and the survivors share the row evenly
  at any width.
  - **The 90px floor is the old `flex: 1 1 90px` basis and is load-bearing.**
    It is what keeps the phone layout still: 375px fits three tiles on one
    line and stretches two to half each, exactly as the flex version did.
    Lower it and a phone silently gains a fourth column.

#### "Already added" warning (`app/admin/duplicates.js`), added 2026-12-03

Founder request: the same person should not be entered twice by mistake. On
Save in manual entry, that delivery date's non-cancelled orders are read fresh,
and a pop-up asks before adding if one matches by **phone**, or by **name**
(spaces, dots and case ignored) under a different number.

- **It warns, never blocks or merges.** Second orders can be real, and two
  customers can share a name.
- Scope is the **same delivery date** only. Weekly repeat orders are normal.
- Nothing is written until the check passes or "Yes, add again" is tapped. If
  the check itself fails, nothing is saved and the form says so.
- "No, don't add" has the focus; Esc means No.
- Manual entry only. Edit (moving an order to another date) does not check.

#### The order card — two axes, and they must stay apart

Rebuilt 2026-08-16 after the founder found it confusing in hand testing. The
old card had five controls — Back / Preparing changed status, Confirm sent a
message, and **Dispatch quietly did both**. One control doing two unrelated
jobs is what made it unpredictable.

- **STATUS is the only thing on the card that writes `orders.status`.** One
  row, advance and back, along `confirmed → preparing → dispatched →
  delivered`. Cancel is separate.
- **Cancel keeps the order (founder decision, 2026-12-11).** This replaces the
  2026-11-03 rule "Cancel deletes for good". Cancel calls
  `admin_cancel_order`: the order stays, marked `cancelled`; a wallet hold is
  released (holds are computed from live orders by `_wallet_reserved`, so the
  status change is what releases it); and money already paid by **UPI or from
  the wallet** goes back to the customer's wallet as a `refund` ledger entry.
  Cash is not refunded by the function. The card says "Refunded ₹X to wallet"
  when that happened. Cancel keeps a two-step confirmation.
  - **Restore** stays for cancelled orders **not yet past the cutoff** (the
    day before delivery at `settings.cutoff_time`, in `settings.timezone`).
    It is refused for an order that was refunded to the wallet — restoring it
    would give the customer the paneer and the money. Restoring a wallet order
    checks `admin_wallet_summary` first; if balance − reserved no longer covers
    it, it comes back `payment_choice 'cod'`, `wallet_short true`, the same way
    the weekly job marks a short order.
  - **Delete for good** is a separate, smaller action, shown only for unpaid
    orders, with its own two-step confirmation. It calls `admin_delete_order`,
    which refuses anything paid or with any wallet ledger entry; the
    database's message is shown as written. `order_items` follow by cascade.
  - The rules live in `app/admin/order-rules.js` (pure, "now" passed in).
  - The 13 cancelled orders deleted on 2026-11-03 are gone for good; that was
    the rule then.
- **MESSAGE writes nothing, ever.** One WhatsApp button opening a menu of four
  templates — Confirm, Dispatch, Reminder (§21), Feedback (§27). All four are
  plain anchors to `wa.me`. **Dispatch no longer sets `status='dispatched'`.**
- The two touch in exactly one place and in one direction: `MESSAGE_FOR_STATUS`
  maps a status to the message that suits it, so **advancing the status offers
  the matching message and never sends it** — §20 and §21 both put a human in
  that loop deliberately: Gowri taps, reviews, sends. Sending never moves a
  status.
- The offer is captioned from the status just written, not from `order.status`.
  The prop only catches up when `onStatusChanged`'s reload returns, so reading
  it there captions the offer with the status just left.
- Verified by intercepting `fetch` in the browser: all four message templates
  opened WhatsApp and issued **zero** requests; walking the status chain up and
  back down issued **exactly one** `PATCH` per tap with the right body, and
  stopped at both ends.
- **Nothing in the app writes `orders.time_preference` any more.** The badge on
  the card went first (dead UI — the customer page had already stopped sending
  a preference), and the admin's Morning/Evening control in manual entry
  followed on the same day, because with no badge it was a field that silently
  discarded whatever Gowri typed. A field that throws away what you tell it is
  worse than no field.
  - **The column and `place_order`'s `p_time_preference` both stay**, nullable
    and defaulting to null, and the Confirm template still echoes a preference
    when a row happens to carry one — two legacy test rows do. Nothing new can
    set one. Reinstating the control means reinstating the badge in the same
    change, or the same trap comes back.
- `orders.created_at` is shown as "placed Sun 16 Aug, for Mon 17 Aug",
  converted to `settings.timezone` first — it is a `timestamptz`, and an order
  placed at 11:40 PM in Chennai is an earlier day in UTC. **Deliberately not
  added to the Production table**: that table aggregates by delivery date, and
  several orders on one row can have been placed on different days.

#### Settings screen (`app/admin/Settings.js`)

- It PATCHes `settings?id=eq.true` directly with the admin's JWT. That is the
  correct pattern here — **do not** wrap it in a `SECURITY DEFINER` function.
- `updated_at` is maintained by the `settings_touch` BEFORE UPDATE trigger, so
  the screen must not send it.
- `cutoff_time` is a `time` column: PostgREST returns `"18:00:00"`, and
  `<input type="time">` speaks `"HH:MM"`. `toTimeInput` / `toTimeColumn` convert
  in both directions — don't drop the seconds on the way back in.
- **Delivery days are 0=Sunday**, matching `extract(dow)` and the existing
  `settings.delivery_days` array. Do not renumber to Monday-first.
- Saving with **zero delivery days is blocked**, and that is a refusal rather
  than a warning: `get_ordering_info` would return an empty date list and no
  customer could order at all. Same for a non-positive litres-per-kg or
  lemons-per-litre, which would render a zero or NaN forecast.
- **`delivery_window` is an internal note and nothing more.** It is edited here
  for the founder's own reference, and the screen says so. The customer page
  does not read it and the WhatsApp templates no longer quote it — see the
  no-fixed-window rule. If anything ever starts rendering it to a customer,
  that is the retired promise coming back.
- **Removing a delivery day no longer needs a check here.** The old
  TODO(subscriptions) planned to block the save while active plans sat on a
  removed weekday. Instead, the database's `settings_days_changed` trigger
  (and `area_days_changed` for an apartment's own days) moves stranded plans
  to another day (`_move_stranded_plans`, `moved_reason 'day_stopped'`) and
  flags orders already on the day (`_flag_orders_on_stopped_days`); the team
  sees both in More → Day requests. Verified on DEV in a rolled-back
  transaction, 2026-12-11. Moving back does **not** move a plan back.

#### Forecast maths (`app/admin/forecast.js`)

- Pulled out of `AdminDashboard` so the numbers that decide how much milk gets
  bought can be tested without rendering anything. `computeForecast(orders,
  settings)` takes the rows exactly as `ORDER_SELECT` returns them — note that
  PostgREST hands back numerics as **strings**, which is what the tests pin.
- **The counting rule lives in this module and is applied by it**, which is the
  whole point of the 2026-08-19 fix:

  ```
  still to make   = status 'confirmed'      → every headline figure
  already handled = preparing | dispatched | delivered
  excluded        = cancelled
  ```

  **`sourced_at` is not part of this rule.** The old `feat/admin-round-1`
  branch took "milk sourced" orders out of milk to buy; that was **not**
  ported. Instead (founder decision, 2026-12-16, settled 2026-12-17) **Start
  batch also stamps `sourced_at`** on that delivery date's orders that are
  `confirmed` or `preparing` and have no stamp yet, so the customer app's
  tracker shows "Milk sourced". **Never dispatched, delivered or cancelled** —
  a stamp later than the delivery would put the tracker out of order. In code
  the stamp filters `status=eq.preparing`, because Start has just moved every
  confirmed order there; a row still `confirmed` at that moment is one placed
  in between, which Start did not move. The milk-to-buy
  figures do not change: Start already takes those orders out by moving them
  to `preparing`, and `computeForecast` never reads `sourced_at`. Both Start
  buttons (Plan and the old Production table) go through
  `app/admin/start-batch.js`; Undo puts the status back and clears
  `sourced_at` only on the orders that Start stamped. Pinned by
  `tests/forecast.test.mjs` and `tests/start-batch.test.mjs`.

  **Samples are counted like any other order.** `computeForecast` filters on
  `status` and nothing else, so a `confirmed` sample contributes its grams to
  the milk, the lemons and the pack counts — which is right, because a sample
  is made from milk exactly like a sale. Verified against the live Sat 22 Aug
  rows: 1.3 kg / 11.05 L / 12 L milk / 12 lemons with the sample, 10 L without.
  **Do not add an `order_type` filter to this module.** Money is the only axis
  samples are excluded from, and that lives in `payments.js`.

  **`preparing` counts as already handled, and the reason is purchasing rather
  than production.** Gowri buys the milk and *then* presses Start, so an order
  in `preparing` has had its milk bought. Counting it would tell her to buy the
  same litres twice — the identical double-count this rule removes at
  `dispatched`, one status earlier. These screens carry a shopping number, so
  it follows the money, not the paneer. This was briefly reversed on
  2026-08-20 and reverted the same day; if it is proposed again, settle first
  whether the headline means "milk to buy" or "paneer still to make", because
  those differ the moment a batch is underway and the label says milk.
- **`isNotStarted` asks a different question from `isToMake` and currently
  selects the same orders** (both `status === 'confirmed'`). They are kept
  apart so a future rule change stays a one-line edit; a test pins that they
  are equal today.

  **Pass orders in raw — cancelled ones included — and never pre-filter at a
  call site.** Both screens used to call `computeForecast`, so the arithmetic
  could not drift; only the production tab filtered, so the *inputs* did, and
  the dashboard asked Gowri to buy 10.2 litres for a batch already dispatched.
  A shared function with an unshared filter is not a shared rule. `gross` is
  returned alongside for anything that wants the whole live day, and a screen
  showing it must label it — it is never the purchasing number.
- **`milk` is the only milk figure a screen may render**: whole litres, always
  rounded up. `litres` stays exact for the maths and for tests, and the two are
  deliberately different fields — the dashboard used to print `litres` to one
  decimal (10.2) beside a production tab printing 11 for the same evening, and
  you cannot buy 0.2 of a litre. Lemons keep deriving from exact litres, so the
  founder's measured batch still reads 8.5 L → 9 lemons.
- Cancelled orders are excluded from every figure, as before.
- **Customers are counted by `customerCount` / `countCustomers`, added
  2026-10-25 — people, not orders.** Distinct customers behind the same live
  (non-cancelled) orders `orderCount` counts, so "19 orders · 18 customers" is
  one sentence about one set of orders. It is **not** filtered to still-to-make:
  a customer whose batch is preparing or delivered is still a household
  reached that evening, so the figure answers "how many people is this day",
  not "what is left to buy". The milk, lemon and pack figures keep their own
  rule above, untouched.
  - **Identity is `customer.id`**, falling back to `customer_id`, then phone,
    then the order's own id. An order with no customer at all counts as its own
    person rather than being dropped — a count that skips them reads low.
  - **Never add per-day customer counts to get a window total.** Someone who
    orders for Saturday and Sunday is one customer across the window. The
    production table's bottom row calls `countCustomers` over every live order
    on the dates shown; against the live database, three delivery days summed
    to 46 and were really 28 people. Pinned against the database's own
    `count(distinct customer_id)`.
  - Samples count, as they do everywhere in this module — no `order_type`
    filter.

#### App, weekly and wallet orders on the admin — added 2026-12-11

The customer app (separate from this repo) and the weekly job write orders
with `source` `'app'` / `'weekly'`, a `payment_choice` (`cod` | `upi` |
`wallet`), `wallet_short`, `subscription_id` and the step timestamps
`sourced_at` / `prepared_at` / `dispatched_at` / `delivered_at`.
`payment_method` can be `'wallet'`.

- **Badges on every card and in All Orders:** App and Weekly source chips,
  the customer's choice (Pay on delivery / Wallet / UPI), and **"Wallet short
  — collect on delivery"**.
- **Wallet payment is taken by the database, never by a control.** The
  `orders_wallet_on_delivered` trigger debits the wallet when a wallet order
  is marked Delivered. Such an order shows "Paid from wallet" with no payment
  control; before delivery it shows "Wallet — taken when delivered", also with
  no control. "Paid (Wallet)" exists in `PAYMENT_CHOICES` as a display value
  only and is filtered out of every drop-down; `paymentWrite` throws on it.
- **Short:** `wallet_short` is set when an order is made without enough in
  the wallet, and — since 2026-12-11 — by the Delivered trigger when the
  debit fails (it also logs `wallet_debit_failures`). The UI also treats a
  delivered, still-pending wallet order as short, which covers rows from
  before the trigger set the flag. Either way the normal Paid (cash/UPI)
  choice applies. See `isWalletShort`.
- **WhatsApp templates (2026-12-11):** Confirm, Reminder and Dispatch say
  "Paid from your Navera wallet." when the order was paid from the wallet or
  its choice is wallet and it is not short, "Already paid." when it was paid
  by UPI, and "₹X to pay on delivery." otherwise. `paymentSentence` in
  `order-rules.js`. Cash-paid orders still read "to pay on delivery" — not
  part of the decision.
- **A paid order's items and total cannot be edited (2026-12-11)**, whatever
  the method. Edit shows "This order is paid. Cancel it to refund to the
  wallet, then add a new order." and offers only a new delivery date, which
  is the one field it still PATCHes. See `isEditLocked`.
- **Nothing filters on `source`.** Production, the forecast and Money count app
  and weekly orders exactly like any other. Weekly orders are created by the
  `navera-weekly-orders` pg_cron job (`_create_due_weekly_orders`, every 15
  minutes) after each cutoff, so they appear by themselves.
- **Cancelled orders are no longer faded with opacity** — they now carry
  Restore and Delete, and opacity took the button text under AA. A dashed
  border and greyer ground mark them instead.

#### More: weekly plans, wallet, day requests, ratings — added 2026-12-11 (round 2)

`app/admin/More.js`, with every rule in `app/admin/more-rules.js` (pure,
"today" passed in, pinned by `tests/more-rules.test.mjs`).

- **It is a "More" button in the header beside Sign out, not a fifth tab.**
  Measured in Chrome with the real CSS and fonts: a fifth tab ended at 430px on
  a 360px screen, and the four tabs only just fit as it is. In the header,
  More fits at 360 / 375 / 414 / 768 / 1280 with a two-digit badge, the header
  stays 74px, and the four tabs measure exactly as before. At 320px (below the
  360 floor) a two-digit badge wraps Sign out. Its badge is the open
  day-request count, read on sign-in and updated as requests are ticked.
- Inside, a 2×2 switch (one row from md): Weekly plans · Wallet · Day
  requests (n) · Ratings.
- **Weekly plans are read-only.** The per-delivery price is `planPrice`, the
  same sum as the database's `_plan_total`: `subscription_items` only, each at
  `subscriber_price` when set, else `price`. The legacy
  `subscriptions.product_id` / `quantity` columns are ignored, as the weekly
  job ignores them. `paused_until` is the day deliveries start again (the job
  skips while `date < paused_until`); null means until resumed. Default filter
  is active + paused.
- **Wallet short list** = orders with `wallet_short` true, still pending and
  not cancelled, plus `wallet_debit_failures` rows whose order is still
  pending and not cancelled, one row per order. A failure carries what was
  needed and the balance at delivery. Paid or cancelled orders drop off,
  because there is nothing left to collect.
- **Customer wallet:** search by name or phone. The text goes into a
  PostgREST `or=()` filter, so `customerSearchPath` keeps only letters, digits
  and spaces. Balance and held come from `admin_wallet_summary`; history is a
  plain read of `wallet_ledger`.
- **Add credit** goes through `admin_wallet_adjust` only: Review, then a
  confirm that names the amount, customer, type and note. `checkCredit` mirrors
  the function's checks so the form can say what's wrong first, but the
  database decides and its message is shown as written. Admin cannot insert
  into `wallet_ledger` directly: RLS refuses it, verified.
- **Weekly plans show the customer's phone** with a WhatsApp link, like the
  Wallet short and Day requests rows.
- **Day requests:** newest first, Open / Followed up filter. The "Followed up"
  tick is the only write, `handled_at` = now or null. It was called "Done"
  until the founder renamed it (2026-12-11), because "Done" read as a
  delivery. The open count on the More button is unchanged.
- **Ratings:** reviews on delivered orders only, newest first. Any others are
  counted and said, not silently hidden. The Approved toggle writes
  `reviews.approved` and nothing else.
- Every WhatsApp control here is a real `<a>` in a new tab, like the order
  card's.

#### Round 3 (2026-12-11): apartment days, packs, Add to Home screen

- **Delivery days per apartment** (Settings → Communities → Days).
  `delivery_areas.delivery_days` is an `int[]` (0 = Sunday); **null means
  "use the global days"**. The database reads it as
  `coalesce(area.delivery_days, settings.delivery_days)`, so an empty array
  would mean no days at all. The screen therefore writes null for "use the
  global days" and refuses an own-days set with nothing ticked. The database
  itself accepts `{}`, so the screen is the only guard. Rules are in
  `area-days.js`. The list says which apartments use their own days. A change
  that removes days says, before and after saving, that weekly plans move
  automatically and the team is told in Day requests.
- **The admin's date row and Production window walk every delivery day**: the
  global days plus each active apartment's own days (`allDeliveryDays`).
  Walking only the global days would hide an apartment's extra day, and its
  orders and milk, from both screens. With no apartment on its own days this
  is exactly the old list.
- **Packs carry `kind` (paneer | ghee) and `unit` (g | ml).**
  `weight_grams` holds the size in the pack's own unit, so it is always
  printed through `packSize`, never with a hardcoded "g". "Weekly price" is
  `subscriber_price`, which `_plan_total` uses. **Ghee never has one**:
  hidden in the form, and cleared if a ghee price is saved. Settings →
  Products can now add a pack (`products-rules.js`). An active pack reaches
  the public order info at once (verified), which the form says.
- **Ghee and the milk forecast — not decided.** `computeForecast` turns
  every order line's `weight_grams` into milk. A ghee line's size is
  millilitres of ghee, so if ghee is ordered it is counted as paneer's worth
  of milk. DEV has 11 ghee order lines. Left as it is pending a founder
  decision, because it touches the counting rule.
- **Add to Home screen, /admin only.**
  `public/admin-app/manifest.webmanifest` (name "Navera Admin", id, start_url
  and scope `/admin`, standalone, theme `#123D28` = `--green`, background
  `#F8F6F0`) and four icons in the same folder. They are linked from
  `app/admin/page.js` metadata only, which also sets the admin's theme colour
  and Apple web-app tags. The customer pages carry no manifest and keep their
  cream theme (checked in the built HTML). The icons are `public/Logo.png`
  rendered, unaltered, centred on its own cream. The maskable one keeps the
  mark inside the 80% safe circle. To regenerate them, render the logo on a
  square cream page with headless Chrome — Pillow is not installed here.

#### App features on the new layout — branch `feat/admin-app-features`, 2026-12-16

The rounds above were built on the old Dashboard card (PR #23, closed). This
branch puts the same features into Plan · Deliver · All Orders · Settings and
the header's More button. **No new tab.** It calls functions that exist only
on DEV (`admin_cancel_order`, `admin_delete_order`, `admin_wallet_adjust`,
`admin_wallet_summary`, `admin_delete_customer`) and reads DEV-only columns
(`payment_choice`, `wallet_short`, `delivery_address`, `customers.deleted_at`,
`products.kind/unit`, `delivery_areas.delivery_days`), so it must not reach
`main` until those are copied to live.

- **Plan → ⋯ on an order row**: Edit, Cancel (keeps the order, refunds
  UPI/wallet to the wallet, releases a hold), Restore (cancelled, before the
  cutoff, never if refunded), and a smaller **Delete for good** for unpaid
  orders that never touched the wallet (`canDelete`: not paid, not a wallet
  choice, not wallet-paid, not wallet_short). Find an order now lists cancelled
  orders too, so they can be restored. Rows carry App / Weekly, "Chose …" and
  "Wallet short — collect on delivery" tags. The old Dashboard card has the
  same actions.
- **Deliver**: a wallet order the wallet covers (`isWalletHeld`) shows "Paid
  from wallet" and only **Delivered**; the database trigger takes the money.
  It is not counted in "₹ to collect". A wallet-short order gets the normal
  Scan & pay / Cash / Pay later. Undo after Delivered on a wallet order puts
  the status back only — the order stays paid from the wallet and is not
  debited again if delivered later (the trigger only debits a pending order).
- **"Other" addresses** (`deliver-round.js`: `isOtherOrder`, `addressLine`):
  an order is "Other" when its community is named Other or it carries
  `orders.delivery_address` (filled by the `_orders_fill_address` trigger).
  The address shows under the name on Deliver and Plan, under the community in
  All Orders, in the CSV (own column), and under the name in Customers. Deliver
  and Plan list Other orders as their own group, last, with no blocks. An Other
  order with no address says "Address on WhatsApp".
- **All Orders**: wallet-paid and wallet-held orders have no payment drop-down
  ("Paid (Wallet)" / "Wallet — taken when delivered"); a cancelled refunded
  order reads "Refunded ₹X to wallet". **Bulk payment actions skip wallet
  orders** (`planBulk`). Source column shows App / Weekly chips.
- **Reminders**: a "Pay later" reminder for an order that is already paid or
  covered by the wallet says so ("Paid from your Navera wallet." / "Already
  paid.") instead of "₹X still pending".
- **Customers → tap a name** for a detail pop-up: phone, community, address,
  orders, not-delivered orders and money due (from the loaded rows), wallet
  balance (`admin_wallet_summary`), and a small **Delete customer** with a
  second confirm calling `admin_delete_customer`. Its refusals are shown as
  written. **They are worded for the customer app** ("You have an order…",
  "Message us on WhatsApp…") because the app shares `_delete_customer`.
  Deleted customers read "Deleted customer", greyed, and drop out of Due to
  reorder.
- **More → Wallet → Add credit** has quick notes "UPI top-up received" and
  "Goodwill credit"; both set the type to Adjustment.
- **DEV has no `reminders`, `batches`, `expenses`, `cost_rates` or
  `suppliers` tables** (checked 2026-12-16), so on a Preview link the
  reminders list is empty and P&L / Suppliers show an error. That is the DEV
  database being behind live, not this branch.

#### Payment tracking and samples (`app/admin/payments.js`)

Added 2026-08-21. Two independent facts about an order that were previously
tracked in a spreadsheet: whether it was a **sale or a sample**, and whether the
**money has arrived**.

- **Four columns on `orders`**: `order_type` (`sale` | `sample`, default
  `sale`), `payment_status` (`pending` | `paid` | `not_applicable`, default
  `pending`), `payment_method` (`cash` | `upi`, null unless paid) and
  `paid_at`. Check constraints on all three enums.
- **A sample is free, and the database is what makes that true — not the UI.**
  Two mechanisms on purpose:
  - `orders_payment_normalise`, a BEFORE INSERT OR UPDATE trigger, **coerces**:
    an `order_type` of `sample` forces `payment_status = 'not_applicable'`,
    `delivery_charge = 0` and `total = 0`. It also stamps `paid_at` when a row
    becomes `paid` and clears both `paid_at` and `payment_method` when that is
    undone, so the age of an unpaid order is measured against a clock nobody
    can set from a browser.
  - `orders_sample_is_free_check` **guarantees**. Verified as a real backstop
    by disabling the trigger and trying to charge for a sample: `23514`.
  - Together they mean no client can create a chargeable sample by accident
    (the trigger) or on purpose (the constraint). Nothing in the JS has to
    defend against one.
- **`subtotal` is deliberately NOT zeroed on a sample.** It holds what the
  paneer would have sold for, which is the acquisition cost the dashboard
  reports. Only `total` and `delivery_charge` go to zero. A sample therefore
  breaks `total = subtotal + delivery_charge`, and that is the point: goods
  worth ₹90, charged ₹0.
- **The 100g pack is a real `products` row with `is_active = false`, and it
  must stay that way.** 100g was dropped from the customer-facing range and
  that decision is locked. It is safe to have in the table because **all three
  public product paths filter on `is_active`** — checked before it was added,
  and re-checked as `anon` afterwards:
  - `get_ordering_info` — `from public.products p where p.is_active`; as `anon`
    it returns 200g and 500g only.
  - `place_order`'s per-item lookup — `where id = ... and is_active`; as `anon`,
    ordering the 100g by its literal uuid is refused with "That pack is not
    available."
  - the `active products readable by anyone` RLS policy — `qual: is_active`; as
    `anon`, `select * from products` returns two rows.
  - **Flipping `is_active` to true would put 100g back on the public site.**
    That is the one thing not to do here. Admin manual entry reads the products
    table unfiltered and writes `order_items` directly, which is the only
    reason a sample can use the pack at all.
- **`computeMoney(orders, todayISO)` is the maths**, taking rows RAW —
  cancelled included — exactly as `computeForecast` does. Filters live in the
  module so no call site can disagree.
- **THE EXCEL BUG THIS EXISTS TO FIX.** The spreadsheet divided sales revenue
  by *all* paneer made, samples included, understating the blended price per kg
  by about 30%. Free paneer in the denominator makes every kilo look cheaper
  than it sold for. So:

  ```
  revenue collected = sum(total)  where order_type='sale' and payment_status='paid'
  billed            = sum(total)  where order_type='sale'      -- paid or not
  paneer sold       = grams       where order_type='sale'      -- paid or not
  blended per kg    = billed / (paneer sold / 1000)
  samples given     = count       where order_type='sample'
  sample value      = list value of those grams, reported ALONE
  ```

  **Samples are in neither term of the blended price, and their value is never
  netted into revenue.** It is an acquisition cost. The dashboard puts it in its
  own bordered box outside the revenue rows, because a figure sitting in a grid
  of figures is a figure someone adds up. Pinned by a test that reproduces the
  spreadsheet's arithmetic and asserts the 30% gap.
- **Both terms of the blended price count THE SAME SET OF ORDERS — every sale,
  paid or not.** The numerator is `billed`, not `revenue`. That is what makes
  the figure a property of what was sold rather than of what has been
  collected, so **it does not drift as payments arrive**. Changed 2026-08-21,
  the same day it shipped: it was briefly `revenue / kgSold` (money collected
  over all grams sold), which ran low whenever money was outstanding and crept
  up as it came in. If it is ever changed back, the two terms have to move
  together or the number means nothing.
  - `revenue` (paid only) and `billed` (all sales) are both returned and both
    shown — "revenue collected" is its own figure on the dashboard, beside the
    outstanding total. They are different questions and must not be swapped.
- **`blendedPerKg` is `null` when either term is genuinely zero**, rather than
  rendering "₹0 per kg", which reads as *we sell paneer for nothing*. The guard
  was originally load-bearing for a different reason — under the old paid-only
  numerator, paneer sold but unpaid rendered ₹0, caught in the browser and not
  by the maths tests. That case cannot arise any more, but the guard stays for
  the real zero (a sale billed at nothing).
- **The outstanding total stays directly above the blended price on the
  dashboard**, because the two answer adjacent questions: what the paneer sold
  for, and how much of it has actually been collected.
- **Ages are counted from `delivery_date`, not `created_at`.** An order for next
  Sunday is waiting, not overdue, so `pendingDays` goes negative and the card
  says "not due yet" rather than showing a number. The dashboard's "oldest
  pending" skips future-dated orders entirely.

##### The payment axis on an order card

A **third** axis beside status and messages, and the same rule applies: it
writes exactly one thing.

- **PAYMENT writes `orders.payment_status` (plus `payment_method`) and nothing
  else. It never moves a status, and a status change never touches payment.**
  A delivered order can be unpaid and a paid one can still be in the kitchen —
  which is precisely why these are not one control.
- Marking paid **asks cash or UPI before writing anything**. "Paid" with no
  method is what makes a cash book impossible to reconcile a month later.
  Verified in a browser: opening the choice issues zero requests; picking a
  method issues exactly one `PATCH` with `{payment_status, payment_method}` and
  no `status` and no `paid_at` — the stamp is the database's job.
- Undo sends `payment_status: 'pending'` with a null method; the trigger clears
  `paid_at`.
- A sample card shows "Sample — nothing to collect" and offers no button at
  all, because there is nothing to collect.
- **Samples are distinguished by more than colour**: a mustard left border, a
  "SAMPLE" tag, and a money line reading "Free · worth ₹90".

#### All Orders payment filter — added 2026-11-30

A Payment picker (All payments / Pending / Paid) beside Community, so the
founder can see who still owes and for which delivery date. It narrows the
table, the Money panel, the status counts, the community counts and the CSV
together. It uses `isPending` / `isPaid` from `payments.js`, and **samples and
cancelled orders are in neither choice**, so "Pending (n)" always matches the
panel's "n orders unpaid".

#### All Orders Status picker — added 2026-12-05

Founder request: see what is still undelivered without selecting each status.
A **Status** drop-down between Community and Payment, with a tick-box per
status, replaces the row of status chips on All Orders.

- **Unticking is the model** (`app/admin/status-filter.js` keeps the hidden
  statuses): untick Delivered and everything else stays. "Not delivered" is a
  one-tap shortcut for Confirmed + Preparing + Dispatched.
- It opens on **All statuses**, on purpose: the Money panel follows the
  filters, so opening on "Not delivered" would hide delivered-but-unpaid money.
- "Cancelled" is only listed while a legacy cancelled row exists, and "Not
  delivered" leaves it out.
- The Dashboard tab's order list is unchanged.

#### All Orders inline status and payment — added 2026-12-02

Founder request: change status and payment from the table, replacing the
read-only rule this tab had. The Dashboard card still does both too.

- **Same two axes, same writes.** Status drop-down: `{status}` only. Payment
  drop-down: `{payment_status, payment_method}` only (Pending / Paid (UPI) /
  Paid (Cash), so "paid" always carries a method). Each change saves at once.
- **Paid → Pending asks first**, because it clears `paid_at` and the method.
- **Not in the drop-downs:** Cancel, Restore and Delete for good (all on Plan's ⋯ menu, with their
  two-step confirmation). Samples have no payment drop-down.
- Status can jump to any step, not just the next one. No WhatsApp message is
  offered from this table.
- One save at a time; the result shows in a fixed bar at the bottom, since a
  changed row can leave the filtered list.

#### All Orders quick dates, counts and confirm — added 2026-12-12

Founder request, three changes on All Orders:

- **Quick date chips** (`app/admin/date-presets.js`, pure): All dates / Today /
  Yesterday / Yesterday + today / Tomorrow / Last 7 days / Pick dates. All are
  **delivery-date** ranges, as the From / to inputs always were; "today" comes
  through `settings.timezone`. From / to only show under "Pick dates", seeded
  with whatever was showing. Opens on All dates so the Money panel still opens
  on all time.
- **Count bar** above the table: orders, packs, and packs per size, for the
  same `shown` rows as the table, CSV and Money panel. Sizes come from the data;
  sample orders are counted and named in the line under it.
  Beside them: **delivered** and **to deliver** (everything not yet delivered:
  confirmed, preparing, dispatched; with its pack count). Cancelled orders are
  in neither. Same rows, so picking a community answers "how many delivered,
  how many left there".
- **Every Status / Payment drop-down change asks first** in a native
  `<dialog>` (same look as "Already added"): order, customer, old → new.
  "No, keep it" has the focus and Esc means No; nothing is written until Yes.
  Replaces the old `window.confirm` that only covered Paid → Pending (that
  warning line is kept inside the new pop-up).

#### Deliver tab (`app/admin/Deliver.js`, `deliver-round.js`, `upi.js`) — added 2026-12-12

Founder request: one screen for the evening round, held in one hand at the
apartment. Delivery and payment happen at the same doorstep (about 80% pay
there and then, nearly all by scanning the UPI QR; the rest say "later" and
get a reminder). It is the **first tab**; the Dashboard is unchanged and stays
until the founder has used Deliver on a real round.

- **Round**: Yesterday / Today / Tomorrow, then communities, then **blocks**
  (`blockOf`: leading letter of the flat, "B303" → B; anything else is
  "Other", last), flats in natural order. Progress per community and for the
  day: delivered of total, to deliver, ₹ to collect.
- **Status here is two-valued**: delivered or not. confirmed / preparing /
  dispatched all show as "to deliver". The statuses themselves are untouched,
  and Production's Start button still writes `preparing` in bulk — the milk
  forecast depends on it (preparing = milk already bought).
- **Row actions**: sale still owing → Scan & pay / Cash / Pay later; sample
  or already paid → Delivered. **One tap writes both axes**
  (`{status: delivered, payment_status: paid, payment_method}`) — a deliberate,
  founder-approved exception to the Dashboard card's two-axes rule, because
  here they happen together. Pay later writes `{status}` only.
- **No confirm pop-ups; Undo instead** (10 s bar), which PATCHes back only the
  columns that tap changed. Delivered rows fold into "Delivered (n)"; a pay-later
  row there still offers Scan & pay / Cash.
- **Scanner**: `public/upi-qr.jpg` is the founder's PhonePe **merchant** QR
  (payee NAVERA), cropped to the code; the payload was decoded before and after
  the crop and is identical. It is shown as issued, never regenerated with an
  amount, because editing a merchant QR can break it. The amount is shown big
  above it. The QR was replaced the same day with the founder-confirmed one (ID
  `6385911104-oc5b@axl`). `UPI_ID` (`…-oc5b@ybl`) and `PAY_PHONE` (63859
  11104) in `upi.js` show under the QR and in the reminder; @ybl / @ibl / @axl
  on the same handle are PhonePe bank suffixes for one account. Empty string
  hides either. The site cannot see whether money
  arrived — staff check the customer's screen or their own payment alert.
- **To collect**: delivered sales still pending, grouped by phone, oldest
  first. WhatsApp reminder (plain `wa.me` anchor, nothing written; text in
  `reminderText`, no tokens or links), plus UPI received / Cash received, which
  mark all that person's listed orders paid, with Undo.
- Tabs on a phone: one row, `nowrap`, scrolls sideways if needed (five no
  longer fit at 360px without wrapping "All Orders").
- **Each row shows the customer's phone number** as a tap-to-call `tel:+91…`
  link ("Call / 98765 43210"), on the round and in To collect — founder
  request 2026-12-12, for when nobody answers the door.

#### Plan tab (`app/admin/Plan.js`) — added 2026-12-12

Founder decision: the Dashboard and Production tabs are merged into **Plan**,
the screen for everything before the round. Tabs are now **Deliver · Plan ·
All Orders · Settings** (four fit a 360px phone again), and Plan opens first.
**Tab order is Plan · Deliver · All Orders · Settings** (founder, 2026-12-12:
plan first, then deliver — the order the day runs in).
The old Dashboard and Production screens still open from links at the bottom
of Plan (with "← Back to Plan"), until the team is happy to remove them.

- **+ Add WhatsApp order** at the top: the existing `ManualEntry` (phone-first
  auto-fill, name/apartment search, "Already added" warning), unchanged. Three
  people enter orders (Vinoth, Nalini, Rajasekar), not only Gowri.
- **Day cards** from `buildProductionSummary` — so the milk rule is untouched
  (still-to-make = confirmed only): milk, lemons, kg, packs by size, and
  **Start batch** (same bulk confirmed → preparing PATCH as Production, same
  undo of exactly the ids that moved). After Start the card says "Batch started
  · milk already bought for N orders" instead of a bare 0. The next delivery
  day always has a card; later days with no orders fold into one line.
- **Orders** for the chosen day (tap a day card, or "Other day"), grouped
  community → block → flat like Deliver. Each row shows status and payment as
  tags only; **status and payment are not changed here** (Deliver / All
  Orders). "⋯" holds Edit (the existing `EditOrder`, opened via `openEdit`,
  which re-reads the row with `ORDER_SELECT` because search rows come from the
  all-orders read) and Cancel (the same delete and two-step wording as the old
  card).
- **Find an order**: name, phone, flat or NAV number across orders from 7
  days ago onward, for "change my order" messages.
- The WhatsApp message menu is not on Plan (never used); it survives only on
  the old Dashboard card.

#### All Orders bulk update and Due to reorder — added 2026-12-12

Founder request: change status and payment "all in one go", and a list of
regulars who have gone quiet.

- **Bulk update** (`app/admin/bulk.js`, pure): a tick-box on each row's order
  number and "Select all N shown" in a bar that sticks to the top while
  scrolling. Ticks follow the filters — an order that drops out of view drops
  out of the batch. Actions: **Mark delivered · Paid (UPI) · Paid (Cash) ·
  Mark unpaid**. Same writes as the single-row drop-downs (`{status}` only, or
  `{payment_status, payment_method}` only). `planBulk` skips cancelled orders,
  samples for payment actions, and orders already in that state, and the ONE
  confirmation says how many will change and what is left alone and why.
  Writes go as `id=in.(…)` in chunks of 80 with `return=representation`, and a
  short count is reported rather than called success. **Undo** (15 s) puts back
  each order's own previous values, grouped by value (`undoWrites`), so a batch
  of mixed Confirmed / Preparing orders returns to exactly that mix.
- The phone number on each row is a tap-to-call `tel:` link.
- **Due to reorder** (`app/admin/reorder.js`, top of the Customers view):
  customers with at least two sales, last sale N+ days ago, nothing booked
  (an upcoming order makes days-since 0, so they drop off by themselves).
  Gap chips 7 / 14 / 21 / 30, **default 14** (founder: a weekly customer who
  has skipped two weeks). Built from `buildCustomerModel` rows, so it counts
  exactly as the Customers table does, and it ignores that view's filters.
  Each row: Call link and a **WhatsApp nudge** (plain `wa.me` anchor, nothing
  written; text in `nudgeText`, no day or time promised).

#### P&L (`app/admin/Pnl.js`, `pnl-maths.js`) — added 2026-12-12

Founder request: monthly profit and loss inside the admin. It is the third
switch on All Orders (Orders | Customers | P&L). The production science
(lactometer, pH, yield experiments) stays in the founder's Excel tracker on
purpose; only cost goes here.

- **Three admin-only tables**: `batches` (kind `bought` = vendor made it, only
  kg + total price; `made` = we made it, milk L × rate + lemons × rate),
  `expenses` (category transport / wages / packaging / other) and `cost_rates`
  (single row, `label_per_pack`, `pouch_per_pack`). RLS on, `is_admin()`
  policies, **nothing granted to anon or public** (verified). Cost data is
  deliberately not in `settings`, which anon can read.
- **A batch counts in the month of `for_delivery_date`**, falling back to
  `batch_date`. Paneer made on 30 Nov for a 1 Dec round is December's cost.
- **Sales side** = sale orders (not cancelled) by `delivery_date`, billed
  whether paid or not; collected and outstanding shown beside it. Samples are
  free, so they add packs and kg packed but no revenue, and are not subtracted
  a second time: their paneer is already in the batch cost.
- **Transport and labour are per batch, stored on the batch** (`batches.transport_cost`,
  `labour_cost`; founder, 2026-12-12: "for each batch, not monthly"). A new
  batch is pre-filled from `cost_rates.transport_per_batch` (₹335: ₹300
  Viluppuram → Chennai → home + 10 km local delivery × ₹3.5) and
  `labour_per_batch` (₹500), editable per batch. Stored rather than computed
  from a count because early made-ourselves batches ran several on one day (one
  trip). The 9 bought batches (3 Oct – 11 Dec) were backfilled at 335 / 500; the
  17 made batches (Jul–Sep) were left at 0 pending the founder. The Transport /
  Labour lines = per-batch sum + any extra expenses in that category.
- **Supplier is required and picked, never typed** (founder, 2026-12-12).
  `suppliers` table (name unique case-insensitively, `is_active`, sort_order;
  RLS `is_admin()`, no anon grant, **no DELETE grant even to authenticated** —
  turn off, never delete, same as Communities). Managed under Settings →
  Suppliers (`app/admin/Suppliers.js`, cloned from `Areas.js`).
  `batches.supplier_id` is NOT NULL with an `on delete restrict` FK, so a rename
  shows on every past batch. Suppliers are where the **milk** (or ready-made
  paneer) is bought: Koli Society, Raga Society, Valavanur Society, Other —
  the founder's Excel "Lists" sheet, same order. Each imported batch carries its
  tracker column F supplier (Koli 1-3,5-9,11; Raga 4; Valavanur 10,12-17;
  Other 18-24 and the 1 Dec / 11 Dec batches). The old free-text `batches.supplier` column is no longer written.
- **Bought batches are entered as kg × rate per kg**; the form shows the
  worked-out total and saves it as `total_cost` (there is no rate column — the
  row shows total and ₹/kg). Made batches show the total and ₹/kg from milk and
  lemons as they are typed.
- **Batch No. links the admin to the Excel production tracker** (founder,
  2026-12-12). The Add batch form has an optional "Tracker batch no.",
  pre-filled with one past the highest used; a unique partial index
  (`batches_tracker_no_uniq`) and a positive check back it up, and the form
  refuses a number already used. **Cost lives only in the admin**: the
  tracker was simplified the same day (milk/lemon rate and cost, cost/kg, the
  Packaging and 200g Pack Cost sheets removed) and keeps the research —
  milk litres, lemons, lactometer, pH, yield, texture. Yield there now skips
  rows with no milk (bought-in paneer).
- **Pouches are a per-pack rate, not an expense** (so they are not counted
  twice). The Packaging expense category is for boxes, ice, etc.
- **Wastage** = kg bought − kg packed (sales + samples), only when positive.
  When packed > bought the screen says a batch is probably missing instead.
- 24 batches were imported from the Excel tracker on 2026-12-12 (17 made, 7
  bought from "Other", ₹36,568 in all), note "Imported from the Excel
  production tracker", `tracker_batch_no` set. No transport or wage amounts
  were given, so none were entered.

#### Reminders (`app/admin/Reminders.js`, `reminder-rules.js`) — added 2026-12-13

Founder request: nudges the team sets for itself on the round ("not home, try
again at 8", "left with B-block security", "pay later, follow up"). Step 1 of
two; step 2 (agreed, not built) is a web-push notification at the due time
to all three Android phones via a scheduled job.

- **`reminders` table**: `order_id` (FK, `on delete cascade` — a deleted order
  takes its reminders), `kind` (retry / collect / payment / other), `place`
  (where a collect order was left), `note`, `due_at`, `created_by`,
  `done_at` / `done_by`. RLS `is_admin()`, nothing granted to anon/public.
- **Remind us…** on every Deliver row opens the form: kind chips, quick times
  (In 30 min / In 1 hour / Today 7–9 PM if still ahead / Tomorrow 9 AM / Pick a
  time), team note. "Left for collection" requires "Left with". Times are built
  in `settings.timezone` (`zonedDate`), never the browser's zone.
- **The list sits at the top of Plan and Deliver**, re-read every 60 s; due
  ones first, "coming up" folded. The Deliver tab shows a red count of due
  reminders. Each item: WhatsApp (plain `wa.me` anchor, nothing written;
  wording in `reminderMessage`, no time promised, no link), Call, +30 min,
  Done — the last two with Undo.
- **The pure modules are `pnl-maths.js` and `reminder-rules.js`**, renamed
  2026-12-13 from `pnl.js` / `reminders.js`: names differing only in case from
  `Pnl.js` / `Reminders.js` made webpack warn and would break on a
  case-insensitive checkout.

#### Review fixes — 2026-12-14

From an outside UX review the founder had run; the founder chose to keep the
admin simple (no per-person logins or assignment, no layout change, a month's
trial first). Five small fixes only:

- **Deliver → "Needs attention"**: orders dated before yesterday that are not
  delivered or cancelled, oldest first, folded by default, each row showing
  "For Fri 4 Dec · NAV-xxx" and the normal one-tap actions. The day chips only
  reach yesterday, so these used to vanish from the round. 19 such orders were
  live (Sep–Dec, mostly already paid); the founder is reconciling them by hand.
- **P&L draws nothing until batches, expenses and rates have all loaded**
  (gate on `rates`). Before, profit briefly read as the whole of sales (100%).
- **Money panel splits pending** into "Delivered, still to collect" and "Not
  delivered yet", and the unpaid count carries a customer count
  (`pendingDelivered`, `pendingDeliveredCount`, `pendingCustomers` from
  `computeMoney`).
- **WhatsApp entry refuses a number not starting 6–9** before any lookup —
  the same `^[6-9][0-9]{9}$` rule `place_order` uses (all 63 saved customers
  already match).
- All Orders note no longer points at the retired Dashboard tab.

#### All Orders column sorting — added 2026-11-30

Every heading sorts its column; a second tap reverses it. The logic is in
`app/admin/orders-sort.js` (pure). Default is delivery date, newest first. Ties
keep that order, so sorting by Customer lists each customer's orders together,
newest first, and same-name customers stay apart by phone. Blank values stay at
the bottom. The CSV follows the table's order; the Money panel is computed from
the unsorted rows so sorting can never change it.

#### Production tab (`app/admin/Production.js`)

- **The "Start" batch action lives in each table row**, as a small button in a
  final unlabelled column, and only on rows where `notStarted > 0` (orders
  still `confirmed` — see the counting rule above; `toMake` now includes
  `preparing`, which Start cannot move). Rows with
  nothing left to make show a dash — a Start button that would do nothing is
  worse than no button.
  - It replaced six stacked full-width blocks below the table (2026-08-16).
    Those had to spell out their own date so you could match each one back to a
    row; in the row, the date *is* the row. The visible label is just "Start",
    so the accessible name carries the date and the count.
  - The row action still marks the **whole evening's batch**, not one order —
    that was never the problem with the old buttons, only where they sat.
  - `.ad-table` had its `min-width` raised 420 → 480 px for the extra column.
    The table scrolls inside `.ad-tablewrap`, so this widens that scroll and
    never the page.
  - **A Customers column sits right after Orders** (2026-10-25), and the
    dashboard's summary line reads "N orders · N customers · …". Raised
    `min-width` again, 480 → 560 px. Checked in Chromium at 375 / 768 / 1280
    with the real rows: every row has the same cell count as the header, no
    sideways scroll of the page, and Customers stays beside Orders on the first
    screen of a phone. A second `.ad-note` explains the column; the
    `.ad-prod-side .ad-note + .ad-note` rule keeps the two paragraphs apart at
    lg, where the first note's `margin-top: 0` would otherwise zero the second.

#### Customers view (`app/admin/Customers.js`, `customers-stats.js`) — added 2026-10-28

One row per **phone number**, built live from the order rows All Orders already
holds, so a new order, a cancellation or a new pack size shows on the next
Refresh with no rebuild. Read-only. It lives under **All Orders as an
Orders | Customers switch**, not as a fifth tab: four tabs already barely fit a
360px handset, and a switch left Dashboard / Production / Settings
**pixel-identical** at 375 / 768 / 1280 (diffed against a build of the previous
commit).

- **The counting lives in `customers-stats.js`** (pure, no clock — "today" is
  passed in, resolved through `settings.timezone`). Do not count in the
  component. Checked against an independent Python calculation and against
  `count(distinct phone)` in the database.
- **Samples and sales are never blended.** Every pack count, order count and
  date is held as a separate sample / sale value. "Sale" means `order_type =
  'sale'`, **not** `payment_status = 'paid'`: a delivered sale still marked
  pending is a sale. Payment is tracked on the All Orders tab, not here.
  Cancelled orders are excluded from every figure.
- **Data notes sit at the very bottom of the view, below the table** (moved
  2026-10-30 at the founder's request: they are for checking the data, not for
  reading before the figures). The box is rendered after both the table and the
  "no customers match" message, so it is last in either state; `.ad-cu-notes`
  carries `margin-top: 22px` for that position. Measured at 375 / 768 / 1280:
  it is the section's last child, no sideways scroll, summary row 44px. The
  trade-off is deliberate: a warning that fires is now below the fold, so the
  header's "N to look at" is only seen by scrolling down.
- **Data notes only say what is WRONG, and are empty on a
  healthy day.** Rebuilt 2026-10-30 after the founder reviewed them. Gone, on
  purpose: "N sale orders not yet marked paid", "N orders dated before today
  still open", "N orders dated after today", "same name, different phones" and
  the two all-clear lines ("one phone, one name", "no sale before a sample").
  The first three are true of any working week — an upcoming delivery is just
  a customer who ordered ahead — so as permanent notes they would never clear
  and would teach the reader to ignore the box. **What is left:** three
  warnings that appear only when they fire (a phone under two names, a sale
  dated before its sample, an unreadable date) and three explainer lines
  (cancelled orders left out, pack sizes found, how filters behave). The header
  reads "nothing to flag" unless one of the three warnings is showing. Do not
  put a count of ordinary business state back in here without asking.
- **The conversion rate, its chart and three table columns were removed on
  2026-10-29** at the founder's call: they were not giving the insight wanted.
  Gone: the "Sample-to-sale conversion" hero figure and chart card, and the
  **Last activity**, **Conversion flag** and **Data flags** columns (Last
  activity always equalled Last purchase for nearly everyone). Last purchase,
  Days since last purchase and the recency buckets stay. The "Sample only"
  filter stays — it is the list of who has had a sample and not bought. The
  four remaining charts sit as a 2×2
  grid; the top-customers card is no longer full-width for that reason. Do not
  bring the rate back without asking.
- **Identity.** A customer is name + flat + phone together, never a name alone.
  Rows are grouped by **phone**, which is the same thing for every saved
  customer because `customers.phone` is unique. Two people called Aishwarya
  (F304, 8056812372 and F301, 8637698827) are two rows and must stay two. A
  stale duplicate (7010080911, also F304) was merged into the F304 record and
  deleted on 2026-10-29 — its three orders were moved, none were lost.
- **Pack sizes come from the data.** Nothing lists 100 / 200 / 500; a 300g order
  adds its own column group, filter chip and chart group. Tested with a
  synthetic 300g.
- **Blank last purchase sorts last in both directions** and is shown as its own
  group under a separator row — never mixed in as "new".
- **A phone under two names is flagged, never merged.** A sale dated before the
  first sample is flagged as a data anomaly.
- **`dbAll()` in `lib/admin.js` exists because PostgREST caps one response at
  1000 rows and does not say it stopped.** A plain read of "all orders" quietly
  becomes "the newest 1000" the day the business passes that number. `dbAll`
  advances the offset by the rows actually received (so a lower server cap
  cannot skip rows) and needs a unique column last in `order=`. `loadAllOrders`
  uses it, which also fixes the Money panel's totals past 1000 orders.
  Verified with a 2,654-order mock behind a 1000-row cap.
- **`ALL_ORDERS_SELECT` gained `total, subtotal, delivery_name,
  delivery_area_id`.** The last two are what let a customer's community follow
  the order they actually placed rather than the saved record.
- **Sticky first column: `left: calc(-1 * var(--ad-pad))`, not `0`.** A sticky
  offset is measured from the scroll box's *padded* inner edge, and
  `.ad-tablewrap` pads itself by the gutter, so `left: 0` parked the name 18px
  (375) / 40px (1280) short of the screen edge with scrolled-away columns
  showing in the gap.
- Every control measured ≥ 44px at 360 / 375 / 768 / 1280 (with the notes open),
  all text pairs ≥ 4.5:1, and the sample / sale distinction never rests on
  colour alone (dot + word; the sample dot and bar carry a dark ring).

### Customer page — decisions that are load-bearing, not taste

- **The four text fields in "Where should we deliver?" carry floating labels**
  (`.field.float`, added on the `claude/floating-labels-delivery-7l69cn`
  branch). Three things about them are load-bearing rather than cosmetic:
  - **The box is padded for the floated state from the start** (21px top / 6px
    bottom, never changing). That is the whole reason nothing jumps when a label
    travels — only the label moves, and the box is 53px in every state.
  - **Every one of those inputs carries a `placeholder`, including "Your name",
    which has no hint to give — its placeholder is a single space.**
    `:placeholder-shown` is what tells the label the field is empty, and it
    matches nothing at all when the attribute is absent, which would leave that
    label floated for ever. Do not "tidy away" the space.
  - **The input comes before the label in the DOM**, because CSS has no
    previous-sibling combinator and the label is reached as `input + label`.
    `htmlFor` still does the associating, so the accessible name, autofill and
    tapping the label are all unchanged — verified, along with tab order.
  - A resting label may wrap but may not be truncated. Nothing needs to today —
    the longest is "Anything else? (optional)" at 200px against 257px on a 320px
    phone — and the wrap is the fallback behind that, not the expected result.
  - **`.field` on its own is untouched, and /admin still uses it.** This is not
    a site-wide change to what a form field looks like.
  - **The Community `<select>` is `.field.float.raised`: its label is floated
    and stays floated**, at the same 12px, the same 6px from the top edge and
    the same left inset as the four that move, so all five line up. A select is
    never empty — "Choose your community" is in the box from the start — and
    `:placeholder-shown` says nothing about one, so there is no resting state
    for it to return to. Its `<label>` is real and associated, not hidden.
  - **`min-height: 53px` on both the inputs and the select is doing real work.**
    The shared padding gives an `<input>` 53px but a `<select>` only 50px, since
    a select's content box does not take the `line-height`. Three pixels reads
    as one misaligned box in a column of five.
- **One selected look for every choice.** Packs, delivery days and time bands
  all share `[aria-pressed="true"]` → filled `--green`, white text, plus a
  tick (`.chosen` badge on packs and dates, a `::before` tick on the pills).
  The tick is not decoration: it is what keeps the selected state from being
  carried by colour alone. The earlier white-background-plus-inset-border
  treatment was too weak to read on a cream page — do not go back to it.
- **`--muted` and `--mustard-dk` were darkened for contrast, not for looks.**
  `#6A7266` → `#5F6659` (4.53:1 → 5.4:1 on cream) and `#C9971A` → `#8A6410`
  (2.41:1 → 4.88:1). The old gold failed AA badly at the 11.5–12 px sizes it
  is used at, and it is also the focus-ring colour, where 2.41:1 fell under
  the 3:1 non-text minimum. A prettier, lighter gold will fail again.
- **The date row bleeds past `.wrap` on purpose** (`margin-inline` of
  `-1 * --pad`) and cards are sized `clamp(84px, (100% + var(--pad) - 30px) /
  3.5, 108px)` so roughly three and a half fit at any width. The half-card
  cut off by the screen edge is the only cue that the row scrolls. A fixed
  card width landed at 98% of a card on a 414 px phone, which reads as a
  rendering glitch rather than an invitation to swipe.
- **The timeline marker and its connector both derive from `--dot` / `--gut` /
  `--lw` / `--top` on `.moments`.** The connector is per-step (`.moment::after`,
  suppressed on the last), running marker-bottom to next-marker-top, rather
  than one line down the whole column — that older version overshot the first
  and last dots and drifted whenever a step's text wrapped. Because everything
  is expressed in those four variables, growing the empty 15px dot into the
  24px numbered circle (2026-08-20) was a change of variables, not of geometry.
- **The step numbers are real digits in a CSS-drawn circle (`.mnum`), and that
  is the point — never the Unicode circled digits ① ② ③.** U+2460 is absent
  from the default font stack on a good number of Android builds, where it
  renders as tofu; a step marker is the one element that cannot degrade to a
  box. `--top` centres the circle on the first line of the title, so it is
  derived from the title's size and line-height (17px × 1.3 → `-1px`) and has
  to be re-derived if either changes.
- **Step titles are sentence case, display font at weight 500, in `--green`.**
  They used to be 11.5px gold capitals, which made a label of something that
  is really a title and sat at 4.88:1 — the page's tightest pair. They are now
  11.07:1. The title is also a shade larger than the description under it
  (17px vs 15px); at 16px the body-font description out-weighed its own title
  and the pair read upside down.
- **The confirmation is `/my/<token>`, and it must stay a URL.** It is a server
  component, which is the only thing that makes "refresh it, bookmark it, come
  back next week" structurally true rather than a promise the client has to
  keep. Do not move it back into React state, and do not make it depend on
  localStorage.
  - **One client component hangs off it, `AccountLink.js`, and the distinction
    is the word *depend*.** Every fact the page states — the order, the packs,
    the amount, the delivery day, the status, the reorder action — is rendered
    on the server and is complete with JavaScript disabled. AccountLink only
    finishes one sentence in the footer, and it has to run on the client
    because what it needs (does *this device* hold an account link?) exists
    nowhere else by design. A server that could answer that from an order
    token would be the two-token rule undone. If anything else under this route
    ever wants to be a client component, that is the test it has to pass.
  - The route sets `robots: noindex` and `referrer: no-referrer` in its
    metadata, and every outbound link carries `rel="noopener noreferrer"`.
    **Both are load-bearing, not boilerplate.** The token is a credential
    sitting in the URL: indexing it would publish it, and a Referer header
    would hand it to WhatsApp on the first tap of "Message us".
  - `?placed=NAV-00X` names which order the visit is about, so a refresh keeps
    showing that confirmation rather than a generic list. The token already
    grants everything the reference could reveal, so it adds no exposure.
  - **It resolves both kinds of token** — see the two-token rule in the
    Supabase section. Neither function may be dropped from that pair without
    locking out half the customers.
  - **It leads with the order, then the reorder action, then any history.**
    Reference, delivery day, packs, amount and status in one card at the top,
    for whichever kind of link opened the page: an order-scoped link must never
    render a thinner page than an account one. Below the action, an account
    link lists the rest and an order link says plainly that it opens that one
    order — never an empty history, which reads as though something went
    missing. The wording there claims nothing about whether other orders exist,
    because the page genuinely cannot know and a guess would be its own leak.
  - **The token never goes into a WhatsApp message.** Same rule as before —
    those get forwarded. The page says "don't forward the link" for the same
    reason.
  - "Keep this page — you can reorder from it next time" stays, and the
    "Order again" button is what makes it true: it lands on the order form,
    which the device-local details then fill in. §14's one-tap same-again
    replaces that button; until it does, the sentence must not outrun what the
    page actually does.
- **The customer's details are remembered in `localStorage` under
  `navera.you.v1`, and that is the only place they may ever come from.**
  Name, phone, community and flat, written after a successful order — plus,
  since 2026-08-19, `accountToken`.
  **Never add a server-side lookup by phone number to the customer page.**
  Typing ten digits must never return someone's stored address — that would
  hand a neighbour's name and flat to anyone willing to guess, which is the
  exact exposure the whole anon-deny-by-default posture exists to prevent.
  The admin's phone-first lookup is a different thing and stays: it is behind
  Supabase Auth.
  - Read in an effect after mount, never during render — localStorage does not
    exist on the server and seeding state from it desyncs the HTML.
  - Every access is wrapped in try/catch: Safari private mode throws rather
    than returning null, and not being able to remember must never break the
    order form.
  - The community is only restored if it is **still in `info.areas`**, or a
    retired area sits in the select as a stale id that fails at the very last
    step with nothing on screen explaining why.
  - **`accountToken` is a credential living in that same record, and it is the
    device's answer to the two-token rule.** `place_order` issues an
    account-wide link once, to whoever places the first order on a phone
    number, and deliberately never re-issues it; every repeat order gets an
    order-scoped token. Without somewhere to keep the first one, a customer who
    reorders four times ends up holding four isolated single-order pages and no
    history at all, which guts Order Again (§14) — the highest-value feature on
    the list. So the browser keeps it. **Nothing on the server changed, and
    nothing may: a phone number still buys nobody an account link.**
    - **It is stored only after the server has confirmed what it is.**
      `place_order` returns `access_token` without saying which kind, and the
      two are indistinguishable on sight — both 48 hex characters. Only an
      account token resolves through `get_my_orders`, so the order page asks
      exactly that, once, on the order that first earns a device a link. **If a
      token is already stored, that call is skipped entirely and the stored one
      is kept** — a returning customer's order-scoped token must never
      overwrite an account link. Storing it unverified would mislabel an order
      token as a history link, which is worse than not offering one.
    - **Where it may appear: as the href of an internal link to `/my/<token>`,
      and nowhere else.** Never in a WhatsApp message, never in an outbound
      href, never in a query parameter — all three get forwarded, pasted and
      logged. The route's `referrer: no-referrer` covers the rest.
    - A device that has only ever placed repeat orders (storage cleared, or a
      second phone) simply never stores one, and its confirmation says so
      honestly rather than pretending. That is correct, not a gap: the account
      link is not recoverable from a form, by design.
    - The footer on an order-scoped page used to tell the customer to find the
      link from their first order. Most will not have kept it, so that sentence
      is gone; when the device holds the account link the page links straight
      to it, and when it does not it offers WhatsApp instead of a scavenger
      hunt.
  - **"Not you?" is required, not a nicety.** Families share a phone and a
    laptop. It clears the four fields, the stored record and the account token
    with it — a shared laptop must not leave one person's whole order history
    one tap away from the next person to use it.
- **The summary is also the review step.** Packs, delivery day and address each
  carry a Change control that scrolls to its step and focuses it (the sections
  are `tabIndex={-1}` for exactly this). That is what "move back a step before
  confirming" means here — the page stayed one screen rather than becoming a
  wizard, because every step is editable in place and always was.
- **Packs are written "1 × 500g, 2 × 200g", biggest first, everywhere**:
  the live order summary, the confirmation card, the customer's WhatsApp
  message and every admin template. `packLine()` in **`app/format.js`** is the
  one implementation — moved there from `OrderFlow.js` on 2026-08-16 when the
  confirmation became its own route and two pages needed it. It takes rows that
  already carry `weight_grams`, which is what `order_items` and `get_my_orders`
  both return; the order form resolves product ids to weights first. The admin
  still has its own equivalent because it reads from `order_items`.
  - `app/format.js` and `app/Masthead.js` were both extracted in the same
    change, so the order page and the private page cannot drift on how they
    write a date, a price or a pack. `Masthead` takes `lede` — the order page
    passes it (that lede is the page's `<h1>`), the private page does not,
    because its own heading is the `<h1>` there.
- **A customer-side "message us" link carries exactly one order** — the one
  on screen. Worth knowing before hunting for a bug here: the founder saw a
  WhatsApp draft reading "…NAV-001 … NAV-002" and reported it as
  concatenation, but nothing in this repo has ever joined references. Each
  link is built from a single `reference`. WhatsApp itself **appends** a
  `wa.me?text=` payload to whatever unsent draft is already sitting in that
  chat, and the two test orders had been opened one after the other without
  sending. The site cannot clear WhatsApp's composer. What it can do — and now
  does — is make each message self-contained (reference + packs + delivery date
  + amount), so even an appended draft stays readable.
  - **It was reported a second time on 2026-08-14**, as a "duplicate greeting"
    ("Hi Navera, I have a question about your paneer.Hi Navera, about my order
    NAV-004 …"). Same root cause: that string is the *general enquiry* template
    followed by the *confirmation* template, i.e. two different links opened
    into one composer without sending. No single link in this repo has ever
    emitted two greetings — measured in the browser, every `wa.me` href on the
    page contains exactly one "Hi Navera". **Before changing any code for this,
    clear the WhatsApp composer and re-test.** A third report is still not a
    code bug.
- **Every WhatsApp link on the customer page opens in a new tab.** Not just
  "Not listed?" — leaving the site mid-order throws away a half-filled form
  from any of them.
- `clock()` trims the leading zero off `cutoff_time`, because
  `get_ordering_info` formats it with `to_char(...'HH12:MI AM')` and renders
  "06:00 PM". Done in the page so no function signature has to change.
- The masthead lede is the page's `<h1>` and the confirmation's "Thank you"
  is an `<h2>`. Before this there was no `h1` at all. The lede also no longer
  says "Fresh paneer" — the logo image directly above it already does.

## Business rules currently in effect

- Cutoff: 6:00 PM the day before delivery — governs ordering, and will
  govern change/skip once those exist. One rule, no exceptions without
  updating `settings`.
- Delivery days: Tue/Fri/Sun seeded as a **placeholder** — confirmed
  changeable, expected to be revised once real order patterns are known.
- **Delivery time: no fixed window is promised to customers any more.**
  This replaced the earlier rule ("6:30–8:30 AM, single window, deliberately
  not offering a choice of slots"). Changed on 2026-08-12 as a deliberate
  founder decision, not a regression — if you find the old window missing
  from the customer page, that is correct and must not be "restored".
  - The customer optionally states a rough preference — *Morning* / *Evening* /
    *No preference* — and the real time is agreed human-to-human on WhatsApp.
    (Renamed 2026-08-14 from *Earlier morning* / *Later morning*, which only
    ever offered two halves of the same morning. Evening is now a real choice.)
  - These are **preferences, not bookable slots.** Never show clock times
    against them and never word them as a guarantee. The helper line is
    "We'll try to match it and confirm on WhatsApp."
  - `settings.delivery_window` still exists in the database and is still
    admin-editable, but nothing customer-facing may present it as a promise.
    That includes the admin WhatsApp templates: Confirm/Dispatch used to
    quote it, and no longer do, because a pre-filled "between 6:30 and 8:30"
    puts the retired promise straight back — just over WhatsApp instead of
    the site. Confirm now echoes the customer's own stated preference and
    says the time will be confirmed closer to the day.
  - Stored on `orders.time_preference` (`'morning'` / `'evening'` / null, with
    a check constraint) and `orders.address_note` (free text). Both nullable
    and both genuinely optional — an order with neither must always place
    exactly as before.
  - **`place_order` coerces an unrecognised preference to null — it does not
    raise, and that is deliberate.** Verified again on 2026-08-14 by calling
    the function with `'afternoon'`: the order was accepted and the column
    stored **null**, never `'afternoon'`. This reads like a validation gap and
    has already been reported as one once. It is not. The rule is *never refuse
    an order over a cosmetic field* — the preference is re-agreed on WhatsApp
    anyway, so dropping it costs nothing while refusing costs a sale. The
    morning/evening rename is the exact scenario it protects: had the database
    migration lagged the frontend by a minute, hard rejection would have
    refused **every** website order instead of quietly dropping a soft
    preference. The table's `CHECK (time_preference = ANY (ARRAY['morning',
    'evening']))` is the real guard on what can be stored. Do not "fix" the
    coercion into a `raise` without a fresh founder decision.
  - **Extended 2026-08-13: the word "morning" is gone from the customer page
    and from the admin WhatsApp templates too.** It used to appear in the
    cutoff bar, the date step, the timeline and the confirmation ("delivered
    Friday morning"), which is still a time promise even without clock times.
    The page now commits to a *day* and nothing more. The only surviving
    "morning" is the *Morning* preference button — the customer's own word for
    what they'd prefer, not ours for what we'll do. That one stays.
- **The cutoff bar carries the date, not just the weekday** (2026-08-14):
  "Order before 6:00 PM for Sunday, 16 Aug". "for Sunday" alone was ambiguous
  between weeks. The date is derived from `info.delivery_dates[0]` — the same
  backend-computed value the date picker uses — so there is one source of
  truth and no second date calculation to drift.
- **Sourcing claim (founder-confirmed, 2026-08-13).** The customer-facing
  wording is exactly: **"From free-roaming cared cows, around 100 km away from
  Chennai."** It replaced "Country cow milk and fresh lemon. Nothing else." in
  the masthead, and "Country cow milk, brought in for your order." in the
  timeline (now "Milk from free-roaming cared cows, brought in for your
  order."), and the `<meta name="description">` in `app/layout.js`. "Nothing
  else goes in" survives on the timeline's paneer-making step, so the
  no-additives promise is not lost. Do not reintroduce "country cow".
- **The footer line "Made in Koliyanur, Viluppuram. Delivered in Chennai." was
  removed outright on 2026-08-14** and is not pending replacement any more. The
  founder decided against footer wording entirely. The footer is now the
  WhatsApp button and the FSSAI licence line, nothing else. Do not reinstate a
  location line or invent a substitute.
  - 2026-12-30, founder request: Facebook and Instagram were added to the footer
    (`FooterLinks.js`) and to the app's Home and Help & support, as icons only
    (the real brand colours, no words).
- Areas: Casagrand, Castle, Airview, Navins Jayram. "Casagrand" is known to
  possibly need a more specific name (e.g. "Casagrand Irena") later — left
  as-is for now, flagged, not yet changed.
- **Samples are 100g, always free, and only Gowri can create one.** They are
  recorded as real orders so they count toward the milk — a sample is made from
  milk exactly like a sale — but their value is tracked as an acquisition cost
  and never as revenue. The 100g product row exists but is `is_active = false`
  and must stay so; see the payment-and-samples section for why that is safe
  and what would break it.
- Packs: **200g and 500g only** (live prices are in the `products` table, not
  here — at 2026-10-11 they were 200g ₹170 / 500g ₹410; the ₹390 this line used
  to quote was stale). A 100g ₹90 pack appears on the
  existing print banner but was confirmed dropped — do not add it back
  without an explicit new instruction. **A 100g row now exists in `products`
  for samples, deliberately inactive.** That is not the pack coming back: it is
  invisible to every public path. Making it active is what would bring it back.
- No delivery charge, no minimum order (both editable in `settings` if that
  changes).
- **Lemons: 1 per litre of milk, always rounded UP to a whole lemon**
  (founder decision, 2026-08-14). Stored as `settings.lemons_per_litre` and
  editable from the Settings screen, because a forecast figure is exactly the
  kind of number that must not be hardcoded. The rounding direction is the
  point, not an accident: from a real batch, 5 lemons did **not** set 8.5 L and
  7–8 did, so one-per-litre rounded up puts 8.5 L at 9 — deliberately a little
  over. Running short fails the batch; a spare lemon costs a few rupees.
  **Do not "improve" `Math.ceil` to `Math.round`.** Tune the ratio in settings
  if real batches disagree, never the rounding.
- **No "A2 protein" claim anywhere on the site.** It appears on the existing
  banner but was deliberately excluded here — A2 is a breed-specific,
  substantiation-requiring claim and the decision was to drop it, not to
  reintroduce it from old marketing material.

## Subscriber pricing (added 2026-10-11, founder decision)

Customers on a weekly subscription pay a lower price, set per pack:
`products.price` is what everyone pays, `products.subscriber_price` is what
flagged customers pay (null = no special price for that pack). At the time of
writing: 200g ₹170 / ₹165 and 500g ₹410 / ₹400. `customers.is_subscriber` is the
flag, and **only the admin sets it.**

- **The public order page never shows or applies the subscriber price, and that
  is a security decision, not a missing feature.** A phone number typed into the
  public form is not proof of who is typing, so "show the lower price when the
  number is a subscriber's" would let anyone find out who is a subscriber and
  claim the discount. `place_order` applies `subscriber_price` only when
  `auth.role()` is `authenticated` or `service_role` (a signed-in admin) **and**
  the customer is flagged. `p_source` is never consulted for this — any caller
  can type `'manual'`. Tested: public + flagged phone + `source = 'manual'` is
  charged the standard price.
- **Admin entry does not go through `place_order`.** ManualEntry and EditOrder
  write `order_items` directly, so they price through `app/admin/pricing.js`
  (`unitPrice(product, isSubscriber)`). Any new admin path that writes a
  `unit_price` has to use it, or it will silently charge a subscriber the
  standard price.
  - ManualEntry has a "Subscriber" tick-box, seeded from the customer's flag and
    written back with the order, like name and flat. EditOrder has none: it
    follows the saved flag, so re-saving a quantity cannot flip what a customer
    pays.
  - The Products screen edits both prices. Empty subscriber price clears it. A
    subscriber price above the standard price is refused (almost certainly a
    typo). The inactive 100g sample pack has no subscriber price.
- **`anon` cannot read `products.subscriber_price`.** Table-level `SELECT` on
  `products` was replaced by a column-level grant that leaves it out, because a
  direct `GET /rest/v1/products?select=*` with the public key would otherwise
  have returned the subscriber prices. Consequences: `select=*` on `products`
  as `anon` now fails with `42501` (the site never does this — it reads through
  `get_ordering_info`), and **a column added to `products` later is not readable
  by `anon` until it is granted.** If the order page ever breaks reading
  products, check that grant first.
- **Not built:** a flagged customer's "Order again" from `/my/<token>` still
  pays the standard price, because that path is the public `place_order`. Do not
  "fix" it by trusting the token alone to unlock the lower price without a
  founder decision. Weekly Delivery (§41) should price its generated orders from
  the subscriber price server-side.
- Brand voice: the customer-facing word is "Fresh Paneer, Every Week", never
  "Subscription". "Subscriber" appears only in the admin.

## Admin login

One admin user exists (`jesinth.nalini@gmail.com`, confirmed), created by hand
in the Supabase dashboard. Creating admin users stays a manual dashboard step —
no service-role key is stored in this repo and none should be. There is no
signup route and no password reset UI on the site; both are done from the
dashboard.

## Next steps (see docs/NAVERA_WEBSITE_MASTER_SPEC.md §41)

Next: **Order Again** (highest-value single feature). The groundwork is now in
place — `/my/<token>` exists, `get_my_orders` already returns each order's
items, and the page already has an "Order again" button that only navigates to
a blank form. §14 replaces that button with the real thing: the last order's
packs, one tap, action-first rather than a history page. Follow it with Change
Tomorrow's Order (§16, same cutoff as ordering), then Weekly Delivery with
skip/pause. Full sequence in the spec §41.

Open, not decided:

- **Customer login / OTP** — under active founder consideration, deliberately
  not built. The private link is the whole auth story today.
- **The inline "Message us" link in the date step's paragraph is 16 px tall**,
  under the 44 px tap target every other control on the site holds to. It is
  inline in a sentence, so the fix is the `.notlisted` / `.notyou` treatment
  (`display: inline-flex; min-height: 44px`). Pre-existing, left alone as out
  of scope.

## Deploy

```
npm install
npm run dev      # local preview
npm run build    # verify before shipping
npx vercel --prod
```

No environment variables required — see the Supabase section above.

## Scan button and shared pay-later reminder — 2026-12-17

(Renamed the same day: the tab is **Deliver & Remind** and its "To collect"
view is **Payment reminders (N)**. Older notes below say "To collect".)

- **Scan** (`app/admin/PayScan.js`): round button bottom-right on every signed-in
  admin view, not on the login screen. Opens "Pay NAVERA" with QR_IMAGE,
  UPI_ID and PAY_PHONE from `upi.js` (the only source; `payShareText()` there
  builds the share text). No amount, no Paid button, writes nothing. Share =
  Web Share with the QR as a file, else text only, else `wa.me/?text=`. Back
  button and Esc close it (opening pushes one history entry). `.ad.has-scanfab`
  adds bottom padding to `.ad-wrap` and lifts toasts above it. Deliver's
  per-row "Scan & pay" is separate and unchanged.
- **Reminder message** (`app/admin/reminder-template.js`, Deliver → To collect):
  one team message in `settings.payment_reminder_template` (null = the
  default in code, max 1000 chars by a check constraint). Fill-ins {name}
  {items} {dates} {amount} {upi} {phone}. A missing value never shows as
  "undefined" or a raw {token}: {name} just drops the word, any other drops its
  clause (and a "Label:" clause before it). Saving the default text stores
  null. Pinned by `tests/reminder-template.test.mjs`.
- **Send to selected**: ticks on each card (all ticked by default). Opens
  WhatsApp for one person at a time; when the admin comes back a bar offers
  "Next" / "Stop". Nothing is ever sent automatically. People with no phone
  number are skipped and named.

## Send notification and Start delivery — 2026-12-18 (branch `feat/admin-app-features`)

Both call things that exist only on DEV, so like the rest of this branch they
must not reach `main` before live has them.

- **More → Send notification** (`More.js` `Notify`, rules in
  `notify-rules.js`, pinned by `tests/notify-rules.test.mjs`). Title (max 60)
  and message (max 300) with live counts and a phone-style preview; Send to
  Everyone or one apartment (`delivery_areas`, active). Review counts the
  recipients straight from `customers` with the function's own filter (app
  customers: `auth_user_id` set, not deleted, not blocked, in the apartment),
  then "Send to N customers?". Yes calls
  `admin_send_notification(p_title, p_body, p_area_id)`, a DEV definer function
  that checks `is_admin()` (it writes to `notifications`, which the admin can
  only read). Its answer reads "Queued for X customers (Y have the app with
  notifications)"; its errors are shown as written. Below: the last 20 sends,
  rebuilt from `notifications` (kind 'admin') by title + body + minute, with
  how many rows and how many have a `push_result` starting "sent".
- **Deliver → Start delivery** (`Deliver.js` `StartDeliverySheet`, rules in
  `start-delivery.js`, pinned by `tests/start-delivery.test.mjs`). **One action
  for the round, never one per customer.** The sheet lists the chosen date's
  apartments in round order (Other last), each with a tick and what it has
  to start, all ticked by default. One confirm ("Start delivery for N orders in
  X apartments?") reads the chosen orders, then ONE PATCH sets
  `status = 'dispatched', dispatched_at = now` on those still confirmed or
  preparing (status filter in the URL, so anything that moved on meanwhile is
  left alone). The DEV trigger `orders_z_notify` then sends each app customer
  "On the way 🚚", keyed per order (`dedupe_key`), so a second start after an
  Undo sends nothing new — and Undo cannot recall a push already sent.
  - An apartment already started shows "On the way ✓ 6:42 pm" (latest
    `dispatched_at` of its dispatched or delivered orders, in
    `settings.timezone`). Orders added after can still be started: it is then
    ticked by default again with "N new orders to start".
  - Undo (10 s, the same bar as the row actions) puts each order back to its
    own previous status and `dispatched_at`, only where it is still
    `dispatched` — one already marked Delivered stays delivered.
  - Delivered / paid at the door are unchanged: dispatched orders stay "to
    deliver" in the round. `dispatched_at` is now in `ALL_ORDERS_SELECT`.

## Notification type and customers on "Other" — 2026-12-19 (branch `feat/admin-app-features`)

DEV-only, like the rest of this branch. All three are DEV definer functions
that check `is_admin()` (called through `adminRpc`); none was added here.

- **Send notification › Type** (`notify-rules.js` `TYPES`): News / offer
  (default) sends `p_important = false` — only customers with `notify_offers`
  not false (the function reads `coalesce(notify_offers, true)`, and the
  review count uses the same filter); Important sends `true` — everyone. The
  confirm names the type; the answer reads "Sent to N customers" from `queued`.
- **Customers on Other** (`OtherArea.js`, rules in `other-area-rules.js`,
  pinned by `tests/other-area-rules.test.mjs`).
  `admin_other_area_customers(p_search)` lists them (empty = all; otherwise a
  case-insensitive contains on other_area_name + address_line);
  `admin_move_customer_area(p_customer_id, p_area_id, p_flat)` moves one,
  clears the Other text, keeps the flat when `p_flat` is null, and moves only
  confirmed / preparing orders (delivered and cancelled stay as they were).
  - Customers › Apartment: Other — the list, read from the function, not from
    orders, so someone on Other with no orders still shows.
  - A customer's detail shows Move to apartment only when they are in that list.
  - Settings › Communities: after Add, "Customers on Other who may live here",
    searched by the first word of the new name ("Abhinav" for "Abhinav Garden"),
    all unticked. "See everyone on Other" opens Customers with the filter on
    (the dashboard holds that choice).

## P&L batch line — 2026-12-19 (branch `feat/pnl-batch-delivered`, PR #31)

Each paneer batch card on P&L shows "N packs delivered (a × 500g, b × 200g) ·
X kg of Y kg sold", plus "· + S samples" only when there are any.
`batchSales` in `pnl-maths.js`, pinned by `tests/pnl-batch-sales.test.mjs`.

- Only `delivered` sale orders count; samples are a count of sample orders.
- Window: the batch's day (`for_delivery_date`, else `batch_date`) up to the
  day before the next batch's day; the newest batch has no end. The line's
  `title` shows the range.
- Batches on the same day share one window and their kg are added together
  ("of 2.5 kg (2 batches that day)"), so no order is counted twice.
- Ghee lines are left out: `ALL_ORDERS_SELECT` items now carry
  `product:products(kind)`. Sizes are biggest first, like every pack line.
- Checked on the Preview against DEV orders with four temporary batches
  (deleted afterwards; DEV `batches` is empty again).

## Payment choice at checkout — 2026-12-23 (branch `feat/simple-payment-choice`)

App side lives in navera-app (`test-checkout.js`, README "Paying at checkout").

- One-time orders: **Pay now** (listed first, only while `settings.pay_online_enabled`
  and the amount is over 0) and **Pay after delivery** (the default). Weekly
  plans: only Pay after delivery.
- **Pay now still places the order as `cod`**, then opens the Pay panel for that
  order and starts Cashfree. So an order's "Chose Pay on delivery" in the admin
  does not mean the customer skipped Pay now; `order_payments` shows the tries.
  Closed or failed, the order stays placed.
- Customer wording is "Pay after delivery" (app, Terms, `/my/<token>`). Admin
  wording, WhatsApp templates and stored values still say pay on delivery / `cod`.

## Regular customers on Plan — 2027-01-01 (branch `feat/regulars-list`)

Founder request: stop filling one form per person for weekly regulars.

- **Plan → + Regular customers** (`app/admin/Regulars.js`, rules in
  `regulars-rules.js`, pinned by `tests/regulars.test.mjs`): pick the day, tick
  who confirmed on WhatsApp, Save once. Packs are filled in from each person's
  last sale. **Nobody is ticked by default**, so nothing is made unasked.
- A regular has two or more sales, as in Due to reorder. Those quiet for over
  30 days are folded behind a link. Blocked and deleted customers are left out.
- Someone with any live order that day reads "Already added" and can't be
  ticked; a real second order goes through + Add WhatsApp order. The day is read
  again on Save, and a clash writes nothing.
- **The save is all or nothing**: one insert for orders, one for items, with
  ids made in the browser so a failed save can be removed by id.
- **+ Add WhatsApp order also fills in the last packs** once the customer is
  recognised. They are cleared if the number changes.

## Order notices on the website — 2027-01-01 (branch `feat/order-notices`)

- The bell's messages come from the `orders_z_notify` trigger
  (`_notify_order_event`), only for customers who have signed in. Setting an
  order from Confirmed to **Preparing** anywhere (All Orders included) now sends
  "Fresh milk is in 🥛"; before, only Start batch did. It goes once per order.
  SQL: navera-app `db/notify-preparing.sql`. **On DEV; not on live until jn
  approves.**
- The bell's count is re-read every 30 seconds while the page is in view.

## Individual houses — 2027-01-01 (branch `feat/individual-houses`)

Founder request: some customers live in houses, not apartments, and were mixed
into "Other" with the address squeezed into the flat box.

- **A house is a customer on "Other" with `customers.home_type = 'house'`**:
  area in `other_area_name`, the rest of the address in `address_line`, no flat.
  Not a new community, so delivery days and the customer app are unchanged.
- **SQL: `db/individual-houses.sql`. It must be run on a database BEFORE this
  code reaches it**: the admin's order reads ask for `home_type`, and every list
  fails without the column. A trigger clears the mark when the customer moves to
  a listed apartment or is deleted.
- Area is a plain `<select>` like Community (jn, 2027-01-01; a `<datalist>` opened
  as a black browser pop-up). "+ New area" shows a box to type one.
- All naming and grouping goes through `app/admin/place.js` (`placeOf`,
  `inPlace`, `whereText`), pinned by `tests/place.test.mjs`. Plan, Deliver, Start
  delivery and Regular customers list houses by area ("Houses · Nungambakkam")
  after the apartments; people not sorted yet stay under Other, last.
- + Add WhatsApp order has Apartment / Individual house. Customers › Other › tap
  a name has "Save as individual house"; Customers › Individual houses lists them.
  The Community pickers have "All apartments" and "All individual houses"; Other
  is in neither.
- A house's address is read from the customer, not the order's copy, so a
  correction shows on every order at once.
- A house customer can edit their own address in the app (Account › Edit
  address) and stays a house. The app's "Flat / house no." box saves to `flat`,
  so `houseAddress` puts it in front of `address_line`.
- **Villupuram is a community of houses** (founder, 2027-01-01): `isHouseArea` in
  `place.js` counts everyone on it as an individual house, shown as "Houses ·
  Villupuram". Their data was not moved: they stay on that community (so customers
  can still pick it, and its delivery days work) with the address in `flat`.
  Typing Villupuram as a house's area saves to it too.
- **Settings › Communities** lists apartments only; Other (shown as "Other
  areas") and Villupuram sit under "Individual houses" with house counts
  (`areaTally`, `housesLine`), without Rename, and Other without Turn off:
  houses are saved on it and the code finds both by name. Deleted customers
  are not counted.
