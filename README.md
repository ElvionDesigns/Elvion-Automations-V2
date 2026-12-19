# Elvion Automations V2

A Discord-first business automation bot using Discord.js 14, MongoDB and Railway. The default visual identity is monochrome (black, white and grey).

## Included foundation

- Commission/ticket panel with private ticket channels, claim and close controls.
- DM-based modmail bridge (users DM the bot; staff reply in the configured modmail channel).
- Roblox account verification adapter and protected callback endpoint.
- Roblox Game Pass product catalogue, product posting and ownership checks before delivery.
- Giveaway creation, entry buttons, timed endings and rerolls.
- Per-server branding configuration.
- Moderation commands, suggestions, reviews, analytics and audit logging.
- MongoDB persistence for products, orders, tickets, giveaways, verification links and configuration.

## Important Oath integration note

The repository did not contain Oath API documentation when this project was scaffolded. The bot does **not** invent Oath endpoints or claim a Roblox account is verified without a trusted callback. Configure the official Oath start URL and implement/confirm the provider's callback mapping before enabling production verification. The callback currently expects a shared-secret header and a JSON body containing `discordId`, `robloxUserId`, and `robloxUsername`. Change this adapter to match Oath's documented signature and payload before launch.

## Setup

1. Create a Discord application and bot in the Discord Developer Portal.
2. Enable **Server Members Intent** and **Message Content Intent** (needed for DM modmail relay).
3. Invite the bot with `bot` and `applications.commands` scopes and permissions to manage channels, send messages, embed links, attach files, moderate members and manage roles.
4. Copy `.env.example` to `.env` and fill in:
   - `DISCORD_TOKEN`
   - `DISCORD_CLIENT_ID`
   - `MONGODB_URI`
   - optional `DISCORD_GUILD_ID` for fast test-server command registration
5. Install dependencies with `npm install`.
6. Register commands with `npm run register`.
7. Start with `npm start`.

## First-run Discord configuration

- Run `/setup` to set ticket, modmail, log and suggestion channels.
- Run `/ticket_panel` to post the commission panel.
- Run `/branding` to customise the server's bot embeds.
- Use `/product_add` and `/product_post` to create and publish products.
- Use `/giveaway_create` to start a giveaway.

## Store and Roblox purchase checks

Customers must first link a Roblox account through the configured verification provider. A product stores its own Game Pass ID. The bot checks ownership for that exact pass against Roblox's public inventory endpoint; Roblox privacy, endpoint changes or rate limits can prevent a definitive result. The bot never treats a purchase link click as payment. Delivery is recorded with an idempotency key to prevent repeat DMs.

Roblox Game Pass ownership is not a complete payment/refund ledger. Do not use this as a substitute for Roblox's official transaction records. Keep inventories public where required and test with a low-value product.

## Railway

- Add all required environment variables in Railway.
- Deploy from this GitHub repository.
- Use the start command `npm start`.
- Add a MongoDB service or external MongoDB Atlas URI.
- Keep secrets in Railway Variables, never commit `.env`.

## Security

Never commit bot tokens, MongoDB credentials, Oath API keys or callback secrets. Restrict bot commands by Discord permissions and configure staff roles/channels before inviting customers.
