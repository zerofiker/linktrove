# LINKTROVE — Smart Link Generator

A mobile-friendly smart-link dashboard with click analytics for YouTube, Instagram, Facebook, WhatsApp, Telegram and other destinations.

## Architecture
- Cloudflare Worker serves the website and handles short-link redirects.
- Cloudflare D1 stores links and click events.
- GitHub stores the source code.

## Features in this starter
- Create short links with optional custom slugs.
- Detect common social platforms from destination URLs.
- Open the destination using its normal HTTPS URL (mobile operating systems may hand supported links to the installed app).
- Record total clicks, country, device category and referrer.
- Private link-management token for viewing stats and deleting a link.
- QR code display via a third-party QR image service.

## Deploy (one-time setup)
1. In Cloudflare, open **Workers & Pages** and create a D1 database named `linktrove-db`.
2. Open the D1 database and run the SQL in `schema.sql`.
3. Copy the database ID from its overview.
4. Edit `wrangler.toml`: replace `REPLACE_WITH_D1_DATABASE_ID` with that ID.
5. Connect this GitHub repository to Cloudflare Workers & Pages. Choose **Workers** / deploy with Wrangler configuration, or deploy from a local Wrangler CLI using the steps below.
6. Set the Worker name to `linktrove`.

### Deploy with Wrangler (from a computer)
```bash
npm install
npx wrangler login
npx wrangler deploy
```

The static site is in `public/`; Worker code is in `src/index.js`.

## Important
- Never publish or share a link's management token. It grants access to that link's analytics and deletion.
- Country/device analytics are approximate and depend on request headers provided by Cloudflare.
- App opening is not guaranteed. The destination uses official HTTPS URLs; Android/iOS/browser settings decide whether an installed app opens or the browser stays open.
- This starter does not force subscriptions, bypass platform confirmation, or guarantee that a user is signed in.
- Add authentication and abuse controls before offering public multi-user accounts at scale.
