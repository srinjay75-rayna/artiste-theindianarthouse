# Artiste V22.1

## Included changes

- Five-grade fine-art photography catalogue and live CSS frame visualizer, with a selected-grade archival, framing, provenance and insured-transit dossier.
- Photographer studio experience selector, Grade I fee validation (₹1,000 minimum; ₹1,500 cap under 15 years / ₹2,000 cap at 15 years or more), and a payout-only preview.
- Server-only photography retail/pricing engine in `lib/pricingEngine.js`. The photographer's saved Grade I fee is account-level and drives every live edition price. Public price responses contain only final collector retail; photographer responses contain only grade-wise artist payout; internal lab and host allocation fields remain in server order records and owner-only accounting/dashboard surfaces.
- Separate Grade V edition counter and Grade V-aware payment-confirmation RPC, leaving the original Grade I–IV reservation function and original schema file unchanged.

## Deployment

1. Back up the current Supabase database.
2. Apply `database/schema-v22.1-migration.sql` once (it is idempotent).
3. Deploy this project and set the existing environment variables as before.
4. Confirm Grade V packed dimensions and weight with the selected framing / fulfilment partner before relying on Shiprocket quotes; the current Grade V crate envelope is a conservative provisional estimate because final packing measurements were not specified.
5. Configure the Grade II–V `FRAMING_RATES_PLACEHOLDER` values in `lib/pricingEngine.js` only after Nature Works India confirms the quotes. Until all framing placeholders are numeric, the engine uses the stated baseline retail prices and the 2× adjustment on incremental artist fee.

`lib/coaGenerator.js`, the original `database/schema.sql`, Razorpay verification/webhook routes and `lib/shiprocket.js` are retained unchanged. `app/api/create-order/route.js` is narrowly integrated with the server-only pricing engine and experience cap; it keeps the existing Razorpay order creation protocol and response contract.
