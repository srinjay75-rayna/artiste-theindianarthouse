# Artiste V25 — Version 25

V25 is based on the complete `artiste-v24.zip` source archive and carries forward the existing V24 features and deployment assumptions.

## V25 changes

- Replaced the dismissible floating occasion ribbon with a full-width, in-flow Host announcement line. The Host's message is independent of discount campaigns, refreshes periodically, cannot be dismissed by customers, and is hidden on Host/admin routes and during authenticated Host sessions.
- Added an individual photograph selector directly inside the Edition Grade Release Lock so grade toggles are visibly scoped to one selected photograph. The selected grades continue to use the existing per-artwork release settings.
- Clarified Host photography pricing scope labels and the distinction between global defaults and a single-artwork override. Painting pricing remains outside this photography control.
- Added customer-selectable width and height for Grades I–IV. Each grade retains its own edition inventory pool (30 / 20 / 10 / 5); size selection does not create separate stock pools, so all copies may use the same size or different sizes. The checkout API independently validates dimensions and recalculates the price from the grade's reference-size price and selected print area. Package dimensions and weight are adjusted for the selected size.
- Grade V remains a fixed-size, shared single 1-of-1 edition with its existing Host-configured two-size pricing and finish configuration.
- Improved Grade II woodgrain/bevel presentation and Grade III stretched-canvas side-depth presentation in the live visualizer, preserving the source photograph without cropping or regenerating it.
- Changed the product details dialog to use a viewport-height scrolling surface so long edition selectors remain reachable.
- Updated package version to 25.0.0.

## Pricing calculation note

For Grades II–IV, V25 uses the supplied Photostop 2025 rate card's corresponding production-cost columns for the selected dimensions: German Etching framed presentation for Grade II, Daguerre Canvas gallery wrap for Grade III, and Photo Rag Baryta framed presentation for Grade IV. The available sizes are 8×12, 10×10, 12×18, 15×15, 16×24, 20×20, 20×30, 24×24, 24×36, 30×30, 30×40, 35×35, 36×48 and 40×40 inches. Grade I 308 GSM Photo Rag is not listed on the supplied rate card; its production cost is an explicitly provisional area-scaled estimate anchored to the existing 12×18 inch Grade I estimate. Customer retail is calculated server-side as the selected production rate plus the locked grade payout and Host profit; discounts remain capped at Host profit. The server repeats the calculation during checkout; browser-submitted prices are not trusted. Grade I's V24 substrate specification records 308 GSM German Hahnemühle Photo Rag cotton paper.

## Database and deployment

- No new database columns or migrations are required for V25: the selected print dimensions are recorded in the order item's existing JSON snapshot fields, and the existing `photography_editions` rows remain the sole inventory counters for Grades I–IV.
- Grade V continues to use the existing V23 single-edition inventory table and V24 Host pricing configuration.
- Apply the previously required V22.2, V23, V23.1 and V24 migrations only if they have not already been applied. Do not replay historical migrations on a live database.
- Deploy to a Vercel Preview environment first. Verify public announcement visibility and Host exclusion, individual artwork grade releases, customer size selection, server-side price recalculation, inventory limits, Razorpay checkout, print-lab dispatch, Shiprocket rates and order documents before production promotion.

## Preserved systems

The archive retains the existing Rayna AI chat, Razorpay flow, Shiprocket integration, Supabase RLS design, Artist approval and payout controls, ledger/accounting, COA generation, private print-lab dispatch, Host dashboard and painting purchase/pricing behavior from V24.
