# Setpoint

Training, food and recovery log with a coach. Runs as a Home Screen web app (Firebase for storage and sign-in, a small Vercel function for Claude), and the same source also builds the single-file page that runs inside Claude.

- `npm run build:web` → `dist-web/` (deployed by Vercel on every push)
- `npm run build` → `dist/index.html` (the Claude-hosted page)
- `api/claude.js` → server endpoint; needs `ANTHROPIC_API_KEY` and `FIREBASE_PROJECT_ID` set in Vercel
- `firestore.rules` → only people on the member list can read or write; each person's log is theirs alone

Food reference data adapted from TempoLife (CC BY 4.0), derived from USDA SR Legacy.
