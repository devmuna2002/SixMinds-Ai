# 6Minds Flier Style Guide

Automatically applied inside `src/ai.js` (`applyFlyerStyleGuide` + `pickFlyerDimensions` + `pickFlyerPalette`) whenever a prompt asks for a flier, flyer, poster, church/Sunday graphic, speaker announcement, TGIF greeting, business promo, or event design.

## Standard Sizes
- **Square Social Post:** `1080 × 1080 px` (`1:1`) — default for all fliers & social graphics.
- **A6 Print / Vertical Flier:** `1050 × 1480 px` (exact ISO A6 `105:148` ratio) — triggered automatically by `A6`, `portrait`, `vertical`, or `print` in the prompt.

## Photo vs No-Photo (auto-detected)
- **PHOTO MODE** — triggered by words like *photo, portrait, cutout, headshot, featuring, guest speaker*, or a named person (`Pst. Funmi`, `Mr. Felix`, `Dr. Anaba`…). One studio-cutout hero subject, clean sharp edges, rim glow, overlapping the headline for depth. Never distorted faces/hands/limbs.
- **NO-PHOTO MODE** — the default (and triggered explicitly by *without photos, no images, text-only*). **Absolutely no people or photos.** The design must still look full and premium: layered gradients, oversized typography, ghost letters, geometric blocks, ribbons, icon rows and structured info cards. Formatting and spacing carry the design — never a plain text-on-color rectangle, never big empty dead zones.

## Zone Grid (formatting is critical)
Every flier is planned on an invisible grid with consistent outer margins (~6–8%) and aligned edges, stacked in strict zones:
1. **Top brand zone** — logo/emblem badge (top-left or top-centre) + small letter-spaced category pill top-right (`BLESSED SUNDAY`, `SPEAKER`).
2. **Headline zone** — oversized display headline in 2–3 tightly stacked lines.
3. **Subject zone** — photo mode only.
4. **Info zone** — date/time/venue in rounded pills, solid chips or a two-column card; speaker name in a bold bar + role chip.
5. **Footer zone** — full-width or inset rounded bar with contacts, socials and CTA.

## Visual DNA (taught from reference designs)
1. **Cutout Focal Portrait:** sharp studio portrait left/centre/bottom-centre with rim lighting/glow, overlapping headline and background shapes for depth.
2. **Typography Pairing:** modern geometric display sans (Montserrat/Poppins/Archivo/Anton style) uppercase headline **mixing ULTRA-BOLD and THIN weights** for contrast (thin `SUNDAY` over bold `GRACE`) + one expressive brush-script accent word (`Theme`, `Tgif!`, `Grace`, `Partner`) in a contrasting colour + letter-spaced small-caps labels (`t h e m e :`). Crystal-clear, correctly spelled, never distorted.
3. **Colour Systems (one cohesive palette per flier):**
   - Sunday/worship: fiery orange + white + charcoal · royal cobalt + white · emerald + white · deep crimson/maroon gradient
   - Business: deep navy/indigo or charcoal + ONE vivid accent + white
   - Romance: off-white texture + crimson + black + gold
   - Youth/energy: deep indigo + neon lime + cyan
   - Retail/sale: red-orange gradient + white + black + yellow price chip
   - Organic: warm gold/amber + deep brown/green + off-white
4. **Gradients & Layered Depth:** smooth banding-free gradients (single-hue deepening, two-colour blend, or bold diagonal split blocks), oversized low-opacity ghost letters/numbers, circles, ribbons, faint grain/fabric/doodle texture.
5. **Real Icons:** crisp flat vector glyphs of real icons only — WhatsApp, Instagram, TikTok, phone, globe, map pin, calendar, clock, mail — consistent stroke weight, one accent colour, inside pills/footer. **No clipart, no emoji, no fake logos** — sponsor/logo strips only when real logos are supplied.
6. **Structured Info & Footer:** ONE key info pill/card (date/time/venue) instead of cramming everything, speaker name bar + `GUEST SPEAKER` chip only when provided, one clean contact/CTA footer line. **Maximum four information elements total** — headline (~60%) + subject (~25%) + info (~15%), generous breathing room.
7. **Topic Fidelity:** imagery/motifs only from the stated subject. Unless explicitly church/faith, **zero religious elements** (no crosses, churches, praying hands, halos, doves, Bibles) — a business flier must never look like a church poster.
8. **Soft Strokes:** thin hairline strokes only. No heavy black outlines, no thick borders, no loud stroke/shadow effects, no sticker look — shapes separate by colour and spacing.

## Business Fliers (modern cut, Photoshop-grade)
Deep brand palette or bold two-tone gradient · diagonal "modern cut" colour blocks and sharp geometric accents · clean corner logo badge · one strong benefit headline + 2–3 short value lines each with a small real icon (check, tag, chart, rocket, shield) · optional price/offer chip · generous whitespace · clear gradient CTA/footer bar · smooth retouched commercial finish, flat and print-ready.

## Hard Rules
- **Never block generation on missing details:** date/time/venue/contact are optional extras. If not supplied they are omitted — the app never nags "I need a few details" before designing a flier.
- **Accuracy:** only render dates, times, venues, names, prices, links and contacts explicitly given or fetched — never invent them.
- **Quality:** smooth banding-free gradients, razor-sharp text, crisp cut-out edges, perfect alignment, balanced margins, flat head-on view (no paper mockups, no perspective skew), no watermarks, no blur, no gibberish text, no extra limbs, no cluttered overlaps.
- The result must look like a professional designer's modern flier — bold, smooth, clean, catchy at a glance and readable at thumbnail size.
