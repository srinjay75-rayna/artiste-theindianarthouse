# Artiste™ — The Indian Art House (Codex Project Rules)
1. Never alter core parcel dimensions, pricing, or dispatch logic inside `lib/painter-packaging.js`, `lib/shipping-parcel-resolution.js`, `lib/shiprocket.js`, `app/api/shipping-rates/route.js`, `app/api/create-order/route.js`, `app/api/orders/cancel/route.js`, or `components/PhotographyEditionPanel.js`.
2. Neither `public.paintings` nor `public.orders` has an `updated_at` column. NEVER write `updated_at` to `public.paintings` or `public.orders`.
3. NEVER alter, filter, retouch, or generatively edit an artist's painting pixels. Render exact uploaded pixels cleanly inside tactile 3D physical meshes and museum mat stages.
4. Read and modify ONLY the specific files relevant to the task to keep token usage minimal.
5. Use the storefront `house-action` style with an `ArrowUpRight` icon as the last child for labelled action buttons across the site, including new pages. Preserve the gold circle around the arrow.
