# Artiste — Version 26

Version 26 is a focused continuation of the supplied `artiste-v25.zip` baseline. It keeps the existing Next.js, Supabase, Razorpay, Shiprocket, accounting, COA and Rayna architecture and limits source changes to the photography presentation, photography pricing controls, public announcement placement and the Host commerce-settings save path.

## Version 26 changes

- Places the single-line public announcement immediately below the existing delivery-information strip. The visible message has no Host attribution or heading, cannot be dismissed by customers, and is completely absent when disabled. Host/admin routes and authenticated Host sessions do not display it.
- Constrains the photography detail dialog to the viewport and gives its content panel independent scrolling so grade information, sizes, frame finishes and checkout controls remain reachable on desktop and mobile.
- Retains the artwork/grade edition inventory model for Grades I–IV (30 / 20 / 10 / 5 per artwork and grade). Size selection is not an inventory dimension. Grade V remains on its existing separate 1-of-1 inventory and its 24 × 36 / 36 × 54-inch Host-quoted choices.
- Removes square selections from Grades I–IV. The customer size selector now contains the seven rectangular formats: 8 × 12, 12 × 18, 16 × 24, 20 × 30, 24 × 36, 30 × 40 and 36 × 48 inches. Grade V is unchanged.
- Applies the supplied Grade II palette of 14 named Standard Gallery Frame finishes and Grade IV palette of five named Deep L-Profile Floating Frame finishes. The selection is carried into server-validated order metadata. Grade III remains an unframed stretched gallery-wrap canvas.
- Updates the Grade I–IV presentation viewer to distinguish the unframed archival sheet, conservation-mounted gallery frame, wrapped canvas and deep floating frame. It uses the customer’s original uploaded artwork image and does not call generative image services.
- Replaces the Pricing Scope control inside **Pricing & Host Profit Engine only** with a single-Photographer selector and an all-photographs / selected-photographs choice. Selected mode has title search and checkboxes. Pricing changes are scoped server-side to the selected Photographer’s photographs. Painting pricing controls are not part of this engine.
- Adds a service-role-only database RPC for applying only Grade I–IV Host-profit overrides to validated photographs. Existing payout values and other artwork settings are not modified by this operation. The pricing screen also displays a size-by-size private cost / payout / profit / customer-price schedule.
- Changes global commerce-settings persistence to update an existing settings row rather than performing a partial upsert. This prevents an announcement save from overwriting unrelated saved discount/banner fields. Date-window validation returns a clear error if an end precedes its start.
- After a successful save, the existing Host section-collapse pattern shows the saved summary and an Edit button. Failed saves do not lock or collapse the fields.

## V26 photography rate card and margin matrix

The pricing engine now uses the complete Grade I–IV size matrix supplied by the Host in this conversation. The seven supported rectangular sizes are 8 × 12, 12 × 18, 16 × 24, 20 × 30, 24 × 36, 30 × 40 and 36 × 48 inches. Square sizes are not present. All Grade I–IV lab-cost values supplied in the V26 matrix are used exactly as imported; the application does not append a separate tax charge. Shiprocket insured shipping remains separate at checkout.

At the default Grade I Photographer fee of ₹1,000, the supplied grade payout schedule is ₹1,000 / ₹2,000 / ₹3,500 / ₹6,000 / ₹9,500 for Grades I–V. The Artist may change their Grade I fee within the existing eligibility limits; the existing grade multipliers then update their payouts. A timed discount is capped at available Host profit and never reduces the Artist payout or lab cost. Host grade-level overrides remain supported and, when explicitly saved, apply across the selected grade's sizes.

Grade V defaults are ₹62,000 for Collector Scale (24 × 36 inches) and ₹1,05,000 for Monumental Scale (36 × 54 inches). Its planning costs remain estimates of approximately ₹23,500 and ₹56,000 respectively. Those two sizes continue to share the existing single 1-of-1 inventory. The optional existing Host vendor-cost override applies to both sizes; leaving it blank retains the size-specific estimates.

## Database migration

Apply **`schema-v26-migration.sql`** in the Supabase SQL Editor after the V25-required schema migrations (including `schema-v24-migration.sql`) have already been applied. The same migration is also stored at `database/schema-v26-migration.sql` for repository organisation.

The migration:

- Aligns photography discount percentage checks with the application’s 0–100 range. It removes only existing discount-percentage checks and keeps discount/banner start-end ordering checks intact.
- Adds `artiste_apply_photography_host_profit(...)`, a `SECURITY DEFINER` RPC callable only by `service_role`. It verifies that all selected photographs belong to the single selected Photographer and updates only Grade I–IV Host-profit override fields and their timestamps.
- Does not truncate, delete, reset or reseed artwork, edition, order, payment, payout, accounting or COA data.

Do not replay older historical migrations against a live database if they have already been applied. Take a Supabase backup or point-in-time recovery snapshot before applying any production migration.

## Deployment

1. Back up the production Supabase database.
2. In Supabase SQL Editor, apply `schema-v26-migration.sql` once. Confirm that it completes successfully before deploying the new application code.
3. Push the contents of this ZIP to the existing GitHub repository (preserving the existing branch and project settings).
4. Deploy a Vercel Preview deployment first. Use the same required environment variables as V25; no new secret is introduced by this release. Do not expose `SUPABASE_SERVICE_ROLE_KEY`, Razorpay secrets or admin credentials to the browser.
5. Verify the Preview site with test products and Razorpay Test Mode before promoting it to Production.
6. After verification, promote the Preview deployment or deploy the same commit to Production.

Typical local commands (Node.js 20.9 or later):

```bash
npm install
npm run build
npm start
```

Use the existing `.env.example` as the environment-variable checklist; enter real secrets only in the Vercel/Supabase secret settings, never in source files or GitHub.

## Verification record for this package

- JavaScript/JSX syntax transpilation: **126 source files checked; zero syntax diagnostics**.
- Pricing smoke checks: **all 28 Grade I–IV grade/rectangular-size rows matched the supplied lab-cost, Artist payout, Host profit and retail totals**; Grade V's two estimates/default retail values, grade-specific payout calculation, Host override and discount cap were also checked.
- Static checks confirmed the configured Grade I–IV edition quantities and Grade V’s two fixed sizes.
- `npm run build` could not be executed in this environment because dependencies were not installed (`next: not found`). An npm install attempt was blocked by package-registry DNS/network failure (`EAI_AGAIN`). Therefore this package is **not represented as having passed a Next.js production build**.
- No live Supabase migration, Razorpay payment, webhook, inventory transaction, Shiprocket quote or browser interaction test was available in this environment. Complete those checks in Vercel Preview before production promotion.

## Protected systems

The V26 source diff does not modify Rayna’s chat/avatar, Shiprocket integration, Razorpay verification/webhook handlers, payment confirmation and edition-allocation SQL, COA generator, accounting/ledger modules, payout settlement modules, Supabase auth/RLS modules, artist onboarding, cropper components or the painting pricing engine. `app/api/create-order/route.js` is modified only to validate the newly selectable Grade IV frame finish and avoid a missing optional frame value causing a property-access error; the server continues to calculate the photography price independently of client-submitted price values.
