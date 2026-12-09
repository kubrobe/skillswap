# Security review (December 2026)

A full review of the server and page scripts, with each finding tried against a local copy of the site.
"Fixed" items have automated tests where possible (`npm test`, 82 tests).

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | High | With the default contact setting ("matches"), anyone could see a member's phone and Telegram by adding the right skills to their own lists (a fake "perfect match"). | **Fixed.** "matches" now means a real lesson (booked or finished) or an accepted/finished swap between the two (`src/profiles.js`). |
| 2 | High | The 4-digit lesson check-in code could be guessed in ~15 seconds (no limit on tries), finishing a lesson that never happened. | **Fixed.** 5 wrong codes per lesson, then it is locked (`db/16_security.sql`, `/bookings/:id/complete`). |
| 3 | Medium | Deleting a lesson offer erased its bookings and reviews and kept learners' credits; a teacher could wipe bad ratings. | **Fixed.** An offer with lessons booked or reviewed cannot be removed (409). |
| 4 | Medium | No rate limits: unlimited password guessing, unlimited accounts (5 free credits each), unlimited paid AI calls. | **Fixed.** Login 10 tries / 15 min per address and per account; 5 new accounts / hour per address; Telegram login start 10 / 5 min; AI match 20 / hour (`limit()` in `src/validate.js`). |
| 5 | Medium | Someone could register a person's email first, and keep a password into the account after the real owner signed in with Google. | **Fixed.** Linking Google to an existing email removes the old password and logs out every session. |
| 6 | Medium | Telegram login links can be used for phishing (tapping Start on someone else's link logs them into your account). | **Not changed** (decision: keep one-tap login). |
| 7 | Medium | The demo accounts' password is public and they exist on the live site. | **Partly:** the "Use demo" button is gone from the login page. To lock the accounts on Supabase later: `UPDATE users SET password_hash = NULL WHERE email LIKE '%@demo.uz';` |
| 8 | Low | Registering a Telegram placeholder email (`...@telegram.skillswap`) broke that person's Telegram login. | **Fixed.** Those addresses are refused. |
| 9 | Low | Odd input (huge ids, NUL characters, wrong JSON shapes, big bodies) gave error 500. | **Fixed.** Now 400 / 413. |
| 10 | Low | No HSTS header; `X-Powered-By: Express` was sent. | **Fixed.** |
| 11 | Low | The website's Telegram login status was a GET that logs the browser in (login CSRF). | **Fixed.** Now POST (the Android app's route is unchanged). |
| 12 | Low | A learner could cancel after the lesson took place and get the credit back. | **Fixed.** Learners can cancel until 2 hours before the lesson; the teacher can always cancel (the learner is refunded). |

**Checked and fine:** access control on swaps, chats, workspaces, milestones, bookings, plans, video rooms and notifications
(15 cross-user attempts, all refused); booking races (12 parallel bookings with 5 credits = exactly 5); SQL injection; XSS
(pages build text with `textContent`, strict Content-Security-Policy); `?next=` redirects; CSRF (SameSite cookies + JSON);
session tokens (random, stored hashed, httpOnly); Google token checks; Telegram webhook secret; no secrets in the repository.
