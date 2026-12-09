# Performance and smoothness pass

Goal: the website should feel smooth on any phone, including cheap Android phones.
Measured with Chrome on a simulated Pixel 5 with the CPU slowed down 6x (`tests` were run before and after).

## Results

| What | Before | After |
|---|---|---|
| Rendering work while scrolling the Home page (3 s) | 198 ms | 48 ms |
| Rendering work while scrolling Community (3 s) | 254 ms | 48 ms |
| Skill Galaxy frame rate (slow phone) | ~43 fps | ~54 fps |
| First paint of a page when its data is slow | blank until scripts ran | top bar + tab bar + placeholders at ~120 ms |
| Database queries per page load (logged in) | 1 per file (CSS, JS, fonts, icons...) | 0 for files |

## What changed and why

**1. Animations only use `transform` and `opacity`.**
The browser can move and fade a layer on the graphics chip without redrawing it. Animating `box-shadow`, `width`,
`height` or `background-position` makes the browser repaint pixels on every frame (60 times a second).
- LIVE dot: the pulsing ring was a growing `box-shadow` → now a small circle that scales and fades.
- Loading placeholders: the shimmer moved `background-position` → now a highlight that slides with `transform`.
- Progress bars (Insights, Community, badges): grew by changing `width` → now slide in with `translateX`.

**2. No frosted-glass blur on phones.** `backdrop-filter: blur()` on the top bar and tab bar forces the phone to blur
everything behind them again on every scrolled frame. That was the main cause of scroll stutter. Phones now get an
almost solid bar (94% opaque). Laptops with a mouse still get the blur.

**3. Page transitions.** Every page is a separate HTML file, so moving between pages used to blink (the tab bar
disappeared and came back). Now:
- `@view-transition { navigation: auto; }` makes Chrome/Safari cross-fade between pages; the top bar and tab bar keep their place.
- The app shell (top bar, menu, tab bar) is drawn as soon as `app.js` runs, *before* the login check answers.
- The page script is loaded with `blocking="render"`, so the first frame of a page already contains the shell.

**4. Touch-friendly feedback.** Hover effects (cards lifting up) are only applied on devices with a mouse
(`@media (hover: hover)`), because on a phone the hover "sticks" after a tap. Buttons and cards shrink slightly
while pressed instead. The grey tap flash on Android is removed.

**5. Skill Galaxy.**
- The frame loop stops when the galaxy is off screen, when the tab is hidden, or (with "reduce motion") when nothing moves.
- The still background stars are on their own canvas behind the moving one, drawn once instead of copied every frame.
- Adaptive quality: if the phone's frames are slow, the canvas draws with fewer pixels (2x → 1.5x → 1x) until it is smooth.
- The canvas is not re-created every time the phone's address bar slides (height uses `svh` and the size is compared first).

**6. Server.**
- Static files (HTML, CSS, JS, fonts) are served *before* the session middleware, so they no longer wait for a database query.
- gzip compression (`compression` package), except for the live event stream (it must not be buffered).
- Cache headers: fonts and icons are cached for a year, CSS/JS for 10 minutes, HTML is always re-checked.

## Bugs found and fixed during the audit

| Where | Bug | Fix |
|---|---|---|
| Lessons | "Lesson plan" and "Cancel" used `e.currentTarget` after `await`; it is `null` by then, so the button crashed and stayed disabled | Keep the button in a variable first |
| Lessons | Typing in the search re-created every card with the entrance animation on each key press (and category chips rebuilt the search box) | Debounced filter, animation only on first show, chips update in place |
| Lessons | A live update scrolled the page back to the top | Scroll position kept |
| Lessons, Swaps | One tap on Cancel / Decline did it at once | Tap twice ("Tap again to cancel") |
| Chat | The same message could appear twice (the 5-second check and "Send" both added it) | Messages are tracked by id |
| Chat | Pressing Enter quickly sent twice; Enter while a phone keyboard was composing a word sent the message | `sending` flag and `isComposing` check |
| Chat | A new message pulled you to the bottom while you were reading older ones; "Load older" jumped | Follow only when near the bottom; keep position |
| Reviews, profile, skills | Double tap sent the form twice | Button disabled while sending |
| Home, Browse, Swaps, Messages, Notifications, Community | A failed request left the grey placeholders forever | Friendly error message |
| Swaps | Every action flashed the whole list into placeholders | List updates in place |
| Workspace | On a 360 px phone the milestone rows were wider than the screen | Status menu moves under the title on narrow screens |
| Toasts | Several toasts stacked on top of each other | A new toast replaces the old one |
| Bell | The unread count updated only every 30 s | Also updates on live notices and after "Mark all as read" |

Known, not changed: `tests/mobile.test.js` "weekly leaderboard" can fail after running `npm test` many times
without `npm run db:reset`, because earlier test teachers fill this week's board.

## Second pass (December 2026): loading order, service worker, motion

Measured with Chrome on a phone-sized screen with **250 ms added to every network round trip** (about Tashkent to a
US server). The server itself answers in about 2 ms, so these times are almost all waiting for the network.

| Page | Before | After |
|---|---|---|
| Messages | 1.6 s | 0.35 s |
| Swaps | 1.1–1.6 s | 0.35 s |
| Lessons | 1.2–1.6 s | 0.4 s |
| My skills | 1.6 s | 0.35 s |
| First paint (top bar, tab bar) | ~600 ms | ~80 ms |

**Why it was slow:** every page asked the server four times *in a row*: the page, then "who is logged in?",
then the skill list, then its own data. Each step waited for the previous one. Every page also downloaded the whole
`/api/mobile/sync` (about 8 database queries) only to show the credits number in the top bar.

**What changed**
1. **All requests at once.** `app.js` knows which addresses each page needs (`startPageData()`) and starts them the moment it runs; when the page's script asks for the same address it gets that answer (`api()` hands each one out once).
2. **Tiny credits request.** `GET /api/mobile/credits` returns only the balance. The last name, avatar and balance are kept in the browser, so the top bar is complete in the first frame.
3. **Service worker** (`src/sw.js` builds `/sw.js`, the browser code is `src/sw-worker.js`). Pages, CSS, JavaScript and fonts are kept on the phone; only `/api/...` data travels. Every deploy that changes a file changes its fingerprint, so phones download the new version once. Emergency switch: `SW_DISABLED=1` makes every phone remove it.
4. **Login check remembered for 30 s** on the server (`loadUser` in `src/auth.js`), cleared at once on log out or a profile change. Before, every API call asked the database first.
5. **Warm database connections:** idle connections are kept 5 minutes instead of 10 seconds (a new encrypted connection to Supabase costs several round trips), and a dropped idle connection is logged instead of crashing the server.
6. **Listen first, update the database after.** After Render wakes the server up, pages are served immediately; API calls wait only until the schema update is done.
7. The live event stream opens after the page's data, so it never takes a connection the page needs.

**Motion** (`public/js/motion.js` + the "Motion" block at the end of `style.css`): page headers slide in, cards rise with
a spring, cards below the screen rise in as you scroll, the tab bar's gold pill glides from the previous tab to the new
one, a ripple spreads from your finger, cards lift and glow on laptops, the welcome banner has a slow light sweep. Only
`transform` and `opacity` are animated, and nothing moves with "reduce motion" switched on.

**Layout fixes:** chat rows and notifications were stacked (a CSS rule for tappable cards overrode their row layout);
search box and category chips touched; sidebar items touched; timeline dots were 4 px off the line; swap titles were cut
("Bobur wants to s..."); the level picker wrapped onto two rows on phones; on 768 px-high laptops Log out was hidden;
the landing page's floating bubbles covered text on phones; Messages and Notifications titles jumped sideways on laptops.

**Not code:** Render's free plan sleeps after 15 idle minutes (30–60 s to wake). A free pinger (UptimeRobot,
cron-job.org) opening `/api/stats/popular-skills` every 10 minutes keeps it awake. Put the Render service in the same
region as the Supabase database.

## Third pass (December 2026): in-depth review

**Lighthouse (phone, slow 4G, 4x slower CPU), before → after:**

| Page | Performance | Accessibility | SEO | Blocking time |
|---|---|---|---|---|
| Landing | 98 → 98 | 95 → 100 | 100 → 100 | 0 → 0 ms |
| Log in | 96 → 97 | 93 → 100 | 90 → 100 | 0 → 0 ms |
| Home | 99 → 99 | 93 → 100 | 90 → 100 | 0 → 20 ms |
| Find a skill | 99 → 99 | 95 → 100 | 90 → 100 | 10 → 30 ms |
| Lessons | 93 → 96 | 94 → 100 | 90 → 100 | 280 → 180 ms |
| Swaps | 100 → 99 | 96 → 100 | 90 → 100 | 10 → 20 ms |
| Profile | 98 → 98 | 95 → 100 | 90 → 100 | 20 → 140 ms |
| Community | 99 → 99 | 96 → 100 | 90 → 100 | 0 → 70 ms |

Best practices: 100 everywhere, before and after.

**A mistake of the second pass, found and fixed here:** the new scroll animation measured every card while the page was
being built, which made the browser lay the page out again and again (Find a skill: 4.2 s of blocked main thread on a
slow phone). Now an IntersectionObserver reports each card by itself and nothing is measured (`public/js/motion.js`).
Also: icons are parsed once and copied (`public/js/icons.js`), only the first 12 cards get the entrance animation, a costly
`:has()` CSS selector was removed, and the service worker waits until the page is idle before downloading its copies.

**Database** (measured on a copy with 20,000 members, 100,000 swaps, 270,000 messages; every API answer compared
before/after for 6 users, 234 answers, all identical):
- `db/17_performance.sql`: 7 indexes. The two that matter most: `exchange_status_log(exchange_id)` (Community weekly chart 182 s → 83 ms) and `credit_ledger(booking_id)` (weekly leaderboard 78 s → 48 ms). Small today, but these grew with the square of the data.
- `/api/mobile/sync` (4 pages + the Android app): 3 database round trips → 1, the user list 254 → 25 ms, the activity feed 85 → 3 ms, only the 10 matches the app shows are fetched.
- `/api/matches`: 1.4 s → 21 ms (both lists built in one grouped pass).
- Member page, reviews, notifications, chat, search statistics: independent queries run at the same time.
- The login check is shared by requests that arrive together; the welcome gift is checked once per person.
- **Supabase setting worth checking:** run `SHOW jit;` in the SQL editor. If it says `on`, `ALTER ROLE postgres SET jit = off;` saves 170–260 ms on three big queries (PostgreSQL's JIT compiler costs more than it saves on queries this size).

**Accessibility and SEO:** stronger contrast for small grey text and coloured tags, headings in order for screen
readers, a description on every page, `robots.txt` and `sitemap.xml` (built from the address in use, so they work on
your own domain too).

**Security:** see `docs/SECURITY_REVIEW.md`.
