# IsrafilX Shop / FFGlory Panel

Node.js + Express + Firebase Authentication/Firestore + Cloudflare Turnstile starter.

## Included
- Google sign-in through Firebase Authentication
- Server-side Firebase ID-token verification
- Cloudflare Turnstile server verification (login, admin login, bot launch)
- Firestore user profiles, support IDs, credit ledger and coupon redemption
- Admin password login at `/admin`, user overview, settings and manual credit adjustments
- Bot API adapter with one-credit debit and refund on API failure
- English UI with a basic Bangla toggle; responsive dark red theme

## Required setup
1. In Firebase Console, enable **Authentication → Sign-in method → Google**.
2. Create a Firestore database.
3. In Firebase Console → Project settings → Service accounts, generate a service-account private key. Keep it private.
4. Deploy this repository to Render as a Web Service. Add environment variables from `.env.example` in Render → Environment.
5. Set `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` from the service account JSON. For the private key, paste the complete key; escaped newlines are handled.
6. Set a new Cloudflare Turnstile secret in Render. The site key is public; the secret is server-only.
7. Set a strong `ADMIN_PASSWORD` and random `ADMIN_SESSION_SECRET`.
8. Configure the real bot service `BOT_API_URL` and `BOT_API_KEY` before enabling launches.

## Important limitations before production
- The bot vendor API endpoint, authentication format and request/response schema were not included in the supplied material. The adapter currently sends `{region, clanId, userId, requestId}` as JSON with a Bearer token. Confirm the provider's exact API contract before live operation.
- Credit purchase/payment approval and automated coupon generation are not yet implemented; the current code supports admin credit adjustment and one-use/multi-use Firestore coupon redemption if coupon documents are created securely.
- Configure Firestore security rules to deny direct client access; all sensitive writes must go through this server.
- Add Firebase Storage rules before allowing logo uploads. Current admin setting accepts a hosted logo URL.
- Admin password is an environment secret, never a source-code value.
- Do not commit service-account JSON, API keys, or `.env` files.

## Firestore collections
- `users/{uid}`
- `app/settings`
- `transactions/{id}`
- `coupons/{CODE}` (fields: `active: true`, `credits: number`, `usesLeft: number`)
- `botRuns/{id}`

## Run locally
```bash
npm install
cp .env.example .env
npm start
```
