# Elvion Automations V2

A Discord-first business automation bot using Discord.js 14, MongoDB and Railway. Default embeds use a monochrome black-and-white identity.

## Roblox account linking (official Roblox OAuth 2.0)

The bot uses Roblox's Authorization Code flow with PKCE and requests only `openid profile`. It does not ask users for Roblox passwords, cookies, or security codes.

### Register the Roblox OAuth app

1. Open the [Roblox Creator Dashboard OAuth 2.0 Apps](https://create.roblox.com/dashboard/credentials).
2. Create an OAuth app and copy its Client ID and Client Secret. Keep the secret private.
3. Add this exact Redirect URL to the app:
   `https://YOUR-RAILWAY-DOMAIN/roblox/oauth/callback`
4. Ensure the app has the `openid` and `profile` identity scopes.
5. Complete Roblox's required app details/review steps before wider public use.

### Configure Railway

Set these variables in Railway:

- `ROBLOX_CLIENT_ID` — OAuth app client ID.
- `ROBLOX_CLIENT_SECRET` — OAuth app secret. Never put this in source code or share it.
- `ROBLOX_REDIRECT_URI` — exact callback URL registered above, including path.
- `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `MONGODB_URI`, and `PORT` as usual.

The web process must be publicly reachable over HTTPS. The callback route is `GET /roblox/oauth/callback`.

### Configure Discord

1. Run `/setup` and select a Verified role in `verified_role`.
2. Put the bot's role above the Verified role in Server Settings > Roles.
3. Ensure the bot has Manage Roles permission.
4. Run `/verify` inside the server. The user opens Roblox's official authorisation page and approves.
5. Roblox redirects to the callback. The bot exchanges the one-time code, requests `/v1/userinfo`, and links the returned Roblox subject ID to that Discord account.
6. Run `/roblox` to view the linked account.

The OAuth state is random, stored server-side, expires after 10 minutes and can be consumed once. PKCE uses S256. The bot does not persist OAuth access or refresh tokens because it only needs the user's identity.

## Other included foundation

- Commission ticket panel with private channels, claim and close controls.
- DM-to-staff modmail bridge.
- Roblox Game Pass product catalogue and purchase ownership checks.
- Text, image and file product delivery by DM.
- Giveaways with entries, timed endings and rerolls.
- Per-server embed branding.
- Moderation commands, suggestions, reviews, analytics and audit logging.

## Install and run

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Configure environment variables in Railway (or a local `.env`).
4. Register slash commands: `npm run register`.
5. Start: `npm start`.

For fast test-server command registration, set `DISCORD_GUILD_ID`. Remove it to register globally.

## Store verification limitations

The current store checks Game Pass ownership through Roblox's inventory endpoint. This can be affected by inventory privacy, endpoint changes and rate limits. Game Pass ownership is not a full payment/refund ledger; do not treat it as a substitute for official transaction records. Test with a low-value pass before taking real orders.

## Security

Never commit bot tokens, OAuth client secrets or database credentials. Do not ask users for Roblox passwords, browser cookies or .ROBLOSECURITY tokens. Restrict staff commands and verify role hierarchy before opening the server to customers.
