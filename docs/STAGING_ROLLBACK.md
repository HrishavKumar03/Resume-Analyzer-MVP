# Staging and rollback

## Staging setup
1. Create a separate Supabase project for staging. Never share it with live data.
2. Run the SQL files in `supabase/migrations/` in order.
3. Set the variables from `.env.example` on the host, with staging keys and a new `APP_SECRET`.
4. Use Node 24. Run `npm ci && npm run build && npm start`.
5. Pick a host that runs a long-lived Node process, because OCR and the worker can be slow. Serverless hosting is untested.

## Before each release
- CI is green.
- Database backup taken.
- Current release tagged: `git tag release-YYYY-MM-DD && git push --tags`.

## Smoke test (fictional resumes only)
Sign in, create a job, upload, wait for processing, open evidence, export CSV, delete.
Check that a second workspace cannot see the first one's data.

## Rollback
1. Redeploy the last good tag: `git checkout <tag>`, then `npm ci && npm run build && npm start`.
2. Code rollback does not undo database changes. Fix those with a new migration, or restore the backup (data written after the backup is lost).
3. If a key leaked, rotate it first.
4. Re-run the smoke test and note what went wrong.
