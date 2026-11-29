# Artiste V22

V22 adds the photography collector presentation, live frame visualizer, artist signature/profile crop tools, discipline-aware Sell Art page, application-state locking, creative-call media attachments, account deactivation, collector reviews, and password visibility controls.

## Database migration

Before deploying the V22 application, run `database/schema-v22-migration.sql` against the existing Supabase database using the SQL editor or your normal migration runner. The migration is additive and idempotent: it adds `creative_entries.media_urls` if absent, creates the atomic Founding Application lock, review and account-deletion-feedback tables if absent, their indexes/RLS policies, and the private `creative-entries` storage bucket only if it does not already exist. The original `database/schema.sql` is intentionally unchanged.

## Deployment notes

- Keep the existing V21 environment variables and Supabase service-role configuration.
- The Creative Call media upload limit is four files, 20 MB per file; private media is shown to authenticated owner sessions through signed URLs.
- Customer and creator account deletion uses Supabase Auth soft deletion so historical order, COA and ledger records remain auditable.
- Razorpay, Shiprocket, COA generation, the existing artist ledger, and existing admin dashboard workflows remain in place.

## Preserved COA template geometry

`lib/coaGenerator.js` is deliberately byte-for-byte unchanged. Its existing signature placement remains 30 × 10 mm at X = 22 mm and topY = 158 mm. V22 adds the square crop, background removal, ink normalization and transparent-padding trim, but does not change the PDF signature box to 34 × 12 mm at X = 20 mm / topY = 156 mm because that would require modifying the protected COA generator.
