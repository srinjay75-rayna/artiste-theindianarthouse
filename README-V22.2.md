# Artiste V22.2

## Included changes

- Museum-palette typography updates with Cormorant Garamond / Cinzel display headings, Montserrat action and privilege labels, and consistent 200 ms button color transitions without hover translation on buttons. Async customer, artist, signature/crop, review, creative-entry and owner-commerce actions use disabled/loading states with subtle inline spinners where a request is in flight.
- Existing five-grade inventory counters and atomic confirmation serial assignment are retained. Product pages continue to show live remaining counts; the existing payment-confirmed refresh event updates availability after a verified payment.
- Host-only Pricing & Host Profit Engine panel at `/studio-vault-owner`, backed by `/api/owner/commerce-settings`. It displays fixed production cost and locked artist payout and lets the authenticated Host edit per-grade global or artwork-specific profit overrides.
- Collector Privilege Discount supports global and per-artwork settings, percentage and timed windows, and an ON/OFF switch. Public cards/details show the current retail discount; order creation and shipping quotes recompute the amount on the server. Any discount is capped at available Host profit, preserving fixed production cost and guaranteed artist payout.
- Edition Grade Release Lock supports all grades, Grades IV/V only, or Grade V only. The public price API exposes only allowed grades and the release note; checkout and delivery quote APIs enforce the lock server-side.
- Occasion Privilege Banner is disabled by default and rendered only when enabled, within its optional date window, and supplied with a message. It floats above page content and can be dismissed without reserving layout space.
- Gallery-card photography quick actions resolve to the lowest currently released grade; when price/release metadata is not yet available they open the detail selector instead.
- Signature crop remains at 1.65× initial zoom up to 4×, with strict zero-padding ink trim. The existing COA signature plaque remains at 34 × 12 mm, X=20 mm, topY=156 mm.

## Server-side secrecy

`lib/pricingEngine.js` remains server-only. Lab rates, framing placeholders, cost formulas, artist payout multipliers and host-profit calculations are not imported by client components and are not returned by public or artist APIs. Only the admin-authenticated Host commerce API returns cost and profit breakdowns. Customer order/account projections omit internal line-item cost and host-profit fields.

## Database migration

Apply `database/schema-v22.2-migration.sql` after the V22.1 migration. It creates the private global and per-artwork commerce settings tables, indexes the existing edition counters, seeds the singleton global row only if absent, and enables service-role-only access. It does not create duplicate edition counters: V22.1's Grade I–IV `photography_editions` rows and separate Grade V `photography_grade5_editions` rows remain authoritative and the existing atomic payment-confirmation functions remain in use.

The migration does not update, delete, truncate or drop existing records. Back up Supabase before applying any production migration.

## Validation notes

- Parsed 116 JavaScript / JSX / TypeScript source files with zero syntax errors.
- Checked 208 local imports with zero unresolved local paths.
- Verified `lib/shiprocket.js`, Razorpay verify-payment/webhook routes, `database/schema.sql` and `components/FrameVisualizer.js` remain byte-for-byte unchanged from the attached V22.1 source.
- A complete Next.js production build was not run because this extracted source does not include installed dependencies and dependency installation was not available in the validation environment. Runtime / production build validation remains outstanding.
