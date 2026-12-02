# Artiste Version 23

Version 23 retains the existing V22.2-413-fix codebase and adds the V23 Honeycomb portfolio, secure COA archive and 72-hour dispatch/payout updates.

## Database migration

Apply migrations in order after backing up the Supabase project:

1. `database/schema-v22-migration.sql` (if not previously applied)
2. `database/schema-v22.1-migration.sql` (if not previously applied)
3. `database/schema-v22.2-migration.sql` (if not previously applied)
4. `database/schema-v23-migration.sql`

The V23 migration adds the single-edition Grade V counter, release metadata, the private COA path column and the historical 10 MiB profile/application image limits. It replaces only the payout timing functions with 72-hour eligibility and adds a separate Grade V confirmation RPC; the original Grade I-IV reservation RPC remains unchanged.

## Storage / upload behavior

Artwork masters upload directly to the private `artist-masters` bucket via signed direct uploads or resumable TUS chunks. Compressed 1600px previews upload separately to the existing public `artworks` bucket. Profile, achievement and application imagery use signed direct-to-Storage uploads with a 10 MB per-file cap and a 50 MB per-submission cap.

## Honeycomb email configuration

Configure SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, optional `SMTP_FROM`) and set Honeycomb Partner Email / Warehouse Address / Pincode in the Host Command Center. The test button sends a real test-format dispatch email with a generated sample A5 COA PDF. A published photography artwork is needed to include a signed master-file link in the test email.

## Deployment check

Run `npm install` then `npm run build` in the deployment environment. Confirm that the existing `artist-masters` (private originals) and `artworks` (public compressed previews) Storage buckets exist. Artwork master uploads are limited to 50 MiB per file.
