# Reports (`/reports`)

Interactive reports the owner can share by link with people who have no account.

- **Storage:** `public.shared_reports` (migration `20261219022546_add_shared_reports.sql`). One row per report: `slug`, `kind`, `title`, `payload` (jsonb), `share_token`, `share_enabled`. RLS is on with no policies and all grants to `anon`/`authenticated` are revoked: only the service role reads it, because sign-up is open and the repo is public.
- **Figures never go in git.** Report payloads (revenue numbers) are written to the table with SQL; the repo holds only the code that draws them.
- **Routes:**
  - `/reports` and `/reports/[slug]`: admin only (`getRequestAppContext().isAdmin`). The detail page has the share bar: copy link, turn sharing off/on, issue a new link (the old one stops at once).
  - `/share/report/[token]`: public, `noindex`, always dynamic. Shows the report only when the token matches and sharing is on; otherwise 404.
- **Kinds:** `revenue-forecast` (payload v1, parsed by `web/src/lib/reports/revenueForecast.ts`; months carry a phase of `reported`, `estimated` or `forecast`). Add a kind by adding a parser plus a view and a branch in `web/src/components/reports/SharedReportBody.tsx`.
- **Updating a report:** update the row's `payload` (and `updated_at`). The share link stays the same.
