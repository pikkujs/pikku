---
type: note
title: What the current site relies on
---

# What the current site relies on

- Wix hosts the site and serves the frame, form, assets and fonts through static.wixstatic.com, static.parastorage.com and siteassets.parastorage.com across the site. Wix video is referenced at video.wixstatic.com. Serve authorised media and readable font equivalents locally and replace the Wix course form with a form in the rebuilt site.
- Drop Wix telemetry (frog.wix.com and panorama.wixapps.net) and Sentry reporting (browser.sentry-cdn.com and sentry-next.wixpress.com). Do not carry across Wix/Cloudflare session cookies. The request to remove outside sources means the site itself should not fetch assets, scripts or tracking from these services.
- Replace the owner’s Shapeshifter Google Form at forms.gle/docs.google.com with a local form, without Google sign-in or reCAPTCHA. Keep the separately linked Values Tool document until an authorised local copy is available.
- Stripe, ThriveCart and Eventbrite are linked for ticket sales. ThriveCart presents a PayPal choice on Shadows of Desire. The owner chose to keep the current checkout links as links only. Do not copy checkout or card fields. TidyCal runs discovery-call and Wechselkraft booking; keep the links until a working replacement is confirmed. Ängsbacka runs its own festival ticket sales; that link is a referral, not the owner's checkout.
- Social and community links (Threads, Instagram, Facebook, Telegram, and X/Twitter and LinkedIn on `/about-5`), Google Reviews, Google Maps/share links, joannabauersavage.com and the training, venue and credited sites Animas, ICF, Awakening Women, Soul Sofa and Jaiya stay outbound links, not embeds. `/hedonism` also exposes a malformed external destination; confirm it rather than recreating it as a working link. The bare wildwomanreborn.com link is the original site's own address.
