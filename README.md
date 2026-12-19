# Elvion Automations V2

A Discord-first business automation bot using Discord.js 14, MongoDB and Railway. Default embeds use a monochrome black-and-white identity.

## Roblox account linking (profile bio code)

The bot verifies that a Discord member can edit the Roblox profile description for the account they want to link. It does not ask for Roblox passwords, cookies, API keys or OAuth credentials.

1. An administrator runs `/setup` and selects the `verified_role`.
2. A member runs `/verify username:YourRobloxUsername`.
3. The bot looks up the public Roblox account and gives the member a one-time code.
4. The member temporarily adds that code to the About/description field on their Roblox profile.
5. The member runs `/verify_check`. The bot checks the public Roblox profile description and links the Roblox user ID to their Discord account.
6. The bot assigns the configured verified role. The member can remove the code from their profile afterwards.

Codes expire after 15 minutes and are one-time use. A Roblox account can only be linked to one Discord account. Roblox profile visibility and API availability can affect verification; if the public description cannot be read, retry later.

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
