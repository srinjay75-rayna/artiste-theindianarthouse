# Artiste V21 — A5 Certificate of Authenticity PDF & Dispatch

V21 adds an automated, exact-size A5 (148 × 210 mm) COA PDF generator with the specified coordinate system, shell masking, archival typography, and transparent Artist signature placement. It keeps the existing marketplace, Painter workflow, Photographer grade/edition reservation, print-lab fulfilment, Razorpay, Shiprocket, accounting, Rayna, and owner operations in place.

## Installation and database

1. Install dependencies with `npm install` (V21 adds `pdf-lib` and `@pdf-lib/fontkit` for custom TrueType font embedding).
2. Apply the additive `database/schema.sql` in the Supabase SQL Editor. It adds the private `coa-assets` bucket, `artists.signature_storage_path`, and the private `certificates` registry. It does not truncate or replace existing records.
3. In the private Supabase Storage bucket `coa-assets`, upload the master template as `templates/master_coa_shell.png`.
4. Upload the font files to `fonts/` using these exact filenames:
   - `Montserrat-SemiBold.ttf`
   - `Montserrat-Bold.ttf`
   - `Montserrat-Regular.ttf`
   - `CormorantGaramond-Bold.ttf`
   - `CormorantGaramond-Italic.ttf`

   The generator embeds the requested TrueType fonts when present and uses built-in PDF fonts if any custom font is absent. If the master shell is unavailable, it renders a clean ivory/gold fallback page; exact shell alignment requires the approved master PNG.
5. Keep `SUPABASE_SERVICE_ROLE_KEY` server-only. Artist signature images are uploaded by the authenticated Artist Studio to `signatures/artist_{artist_id}_sign.png` after light paper pixels are converted to transparency in the browser.

## Email and fulfilment configuration

Use the existing SMTP variables (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM`). Set `PRINT_LAB_EMAIL` to Nature Works India's receiving mailbox. The Collector email is taken from the confirmed order record. The Print Lab email includes the generated `COA-{serial_no}.pdf` and, when Shiprocket has returned one, the generated shipping label PDF. The Collector email includes the matching COA PDF and order / edition details.

Keep the existing `PRINT_LAB_PICKUP_PIN`, `PRINT_LAB_PICKUP_LOCATION`, and Shiprocket credentials configured. The existing Print Lab pickup route and 72-hour post-payment pickup buffer are retained. Email delivery status is tracked on `print_lab_dispatches` and `certificates` to make retries idempotent.

## Sample preview

In `/studio-vault-owner`, use **Generate Sample COA Preview (PDF)**. The preview uses the live master shell, custom fonts, and the first approved Artist's saved signature when available. It does not create a paid order or insert a production certificate record.

## Notes

- COA generation runs for confirmed Fine-Art Photography line items that are marked `print_lab_managed` and have a reserved edition serial.
- COA PDFs are stored privately at `issued/COA-{serial_no}.pdf` and logged in `public.certificates`.
- The gold seal area (X 54–94 mm, centred at X 74 mm, Y 165 mm) is intentionally left blank for the physical 30 mm sticker.
- For an order whose Shiprocket label is not yet available, the Print Lab email still contains the AWB / shipment status details and the label can be generated later in Shiprocket.
