# Artiste V24 — deployment notes

## Supabase

1. Back up the production database before applying any schema changes.
2. Review `schema-v24-migration.sql` and apply it only after confirming that the existing V23 migration history is already applied.
3. The migration is additive and does not create Storage buckets. Keep the existing `artist-masters` (private originals) and `artworks` (public compressed previews) buckets.
4. Set the `artist-masters` bucket object limit to 50 MiB and keep it private. Public previews are browser-compressed to a maximum dimension of 1600 px before upload to `artworks`.
5. Confirm the `paintings.high_res_storage_path` and `paintings.master_storage_paths` columns exist after migration.

## GitHub and Vercel

1. Extract the complete V24 archive and commit its contents to the intended GitHub branch.
2. Keep the existing production environment variables and Supabase configuration.
3. Deploy to a Vercel Preview environment first and verify the build, Host API access, artwork uploads, public price display, grade availability and checkout pricing.
4. Test Razorpay and Shiprocket in the appropriate test/sandbox environments before promoting the deployment.
5. Promote to production only after the deployment build and revenue-critical regression checks pass.

## Known source-spec boundary

The supplied Version 24 request ends partway through the Grade II frame-finish list, after item 12. This build includes exactly the 12 visible Grade II finishes. It does not invent the missing finish options or any requirements from the omitted remainder of the specification.

## Additional implementation boundaries

- The public request supplied for this build stops after Grade II finish 12 (`Antique Gold Fillet Wood`). Grade II finish 13/14 and the remaining grade-specific palettes were not present, so no unknown finishes are fabricated. Grade II exposes the 12 finishes explicitly supplied; Grade V finishes are Host-configured.
- The grade matrix distinguishes a Primary Partner for Grades I–IV and a Bespoke Partner for Grade V, but the supplied portion does not include a separate bespoke-partner contact/dispatch configuration. The repository's existing private production-partner dispatch configuration is retained; separate Grade V partner routing must be specified before it can be claimed as implemented.
- The historical `schema-v23-migration.sql` file is preserved unchanged. It contains legacy Storage settings for the older `painting-masters` bucket; do not re-run historical migrations on a live database. V24 itself does not create or modify Storage buckets. Set the existing `artist-masters` bucket limit to 50 MiB in Supabase Storage settings.
- The V24 migration assumes the V22.2 and V23 baseline tables already exist. It is not a replacement for earlier migration files.
