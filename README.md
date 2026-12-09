# Setpoint

Training, food and recovery log with a coach. Runs as a Home Screen web app (Firebase for storage and sign-in, a small Vercel function for Claude), and the same source also builds the single-file page that runs inside Claude.

- `npm run build:web` → `dist-web/` (deployed by Vercel on every push)
- `npm run build` → `dist/index.html` (the Claude-hosted page)
- `npm run check` → types; `npm test` → unit tests for the goal engine and barcode parsing (both run on every push via GitHub Actions)
- `api/claude.js` → server endpoint; needs `ANTHROPIC_API_KEY` and `FIREBASE_PROJECT_ID` set in Vercel; `COACH_DAILY_LIMIT` (default 40) caps coach calls per person per day
- `api/push.js` → reminders by web push. Needs `FIREBASE_SERVICE_ACCOUNT` in Vercel: the whole JSON key from Firebase console → Project settings → Service accounts → Generate new private key. The push keys are made on first use and kept in Firestore (`config/push`, which no browser can read). `.github/workflows/reminders.yml` calls it every 15 minutes; it only sends reminders that are due and not yet sent that day.
- `firestore.rules` → anyone with a verified email can sign up; each person's log is theirs alone, and shares are readable only by people they've connected with through an invite. Publish changes in the Firebase console.

Food reference data adapted from TempoLife (CC BY 4.0), derived from USDA SR Legacy. Barcode lookups use Open Food Facts (ODbL).
