import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import { REST, Routes, SlashCommandBuilder, PermissionFlagsBits, ChannelType } from 'discord.js';

export const commands = [
  new SlashCommandBuilder().setName('setup').setDescription('Configure automation channels').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addChannelOption(o=>o.setName('ticket_category').setDescription('Category for commission tickets').addChannelTypes(ChannelType.GuildCategory))
    .addChannelOption(o=>o.setName('modmail_channel').setDescription('Staff modmail inbox').addChannelTypes(ChannelType.GuildText))
    .addChannelOption(o=>o.setName('log_channel').setDescription('Audit log channel').addChannelTypes(ChannelType.GuildText))
    .addChannelOption(o=>o.setName('suggestions_channel').setDescription('Suggestions channel').addChannelTypes(ChannelType.GuildText))
    .addRoleOption(o=>o.setName('verified_role').setDescription('Role awarded after Roblox profile verification')),
  new SlashCommandBuilder().setName('ticket_panel').setDescription('Post the commission ticket panel').setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  new SlashCommandBuilder().setName('services_panel').setDescription('Post the branded commissions and services panel').setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  new SlashCommandBuilder().setName('store_panel').setDescription('Post the main Elvion product shop panel').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  new SlashCommandBuilder().setName('branding').setDescription('Customise this server branding').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption(o=>o.setName('name').setDescription('Brand name'))
    .addStringOption(o=>o.setName('color').setDescription('Hex colour, e.g. #FFFFFF'))
    .addStringOption(o=>o.setName('footer').setDescription('Embed footer text'))
    .addStringOption(o=>o.setName('banner').setDescription('Image URL for embed banner')),
  new SlashCommandBuilder().setName('verify').setDescription('Start Roblox profile bio verification').addStringOption(o=>o.setName('username').setDescription('Your Roblox username').setRequired(true)),
  new SlashCommandBuilder().setName('verify_check').setDescription('Check your Roblox profile description for your verification code'),
  new SlashCommandBuilder().setName('roblox').setDescription('Show your linked Roblox account'),
  new SlashCommandBuilder().setName('product_add').setDescription('Add a Roblox Game Pass product').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption(o=>o.setName('name').setDescription('Product name').setRequired(true))
    .addStringOption(o=>o.setName('gamepass_id').setDescription('Numeric Roblox Game Pass ID').setRequired(true))
    .addStringOption(o=>o.setName('delivery_type').setDescription('How to deliver').setRequired(true).addChoices({name:'Text',value:'text'},{name:'Image URL',value:'image'},{name:'File URL',value:'file'}))
    .addStringOption(o=>o.setName('delivery').setDescription('Text or direct HTTPS file/image URL').setRequired(true))
    .addStringOption(o=>o.setName('price').setDescription('Display price in Robux').setRequired(true))
    .addStringOption(o=>o.setName('description').setDescription('Product description')),
  new SlashCommandBuilder().setName('product_edit').setDescription('Edit a store product').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption(o=>o.setName('product_id').setDescription('Product ID').setRequired(true))
    .addStringOption(o=>o.setName('name').setDescription('New product name'))
    .addStringOption(o=>o.setName('description').setDescription('New description'))
    .addStringOption(o=>o.setName('price').setDescription('New display price'))
    .addStringOption(o=>o.setName('delivery').setDescription('New delivery text or URL')),
  new SlashCommandBuilder().setName('product_delete').setDescription('Delete a store product').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption(o=>o.setName('product_id').setDescription('Product ID').setRequired(true)),
  new SlashCommandBuilder().setName('product_post').setDescription('Post a product to a channel').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption(o=>o.setName('product_id').setDescription('Product ID from product_add').setRequired(true))
    .addChannelOption(o=>o.setName('channel').setDescription('Destination channel').addChannelTypes(ChannelType.GuildText)),
  new SlashCommandBuilder().setName('order_check').setDescription('Check and deliver an owned Game Pass').addStringOption(o=>o.setName('product_id').setDescription('Product ID').setRequired(true)),
  new SlashCommandBuilder().setName('giveaway_create').setDescription('Create a timed giveaway').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption(o=>o.setName('prize').setDescription('Giveaway prize').setRequired(true))
    .addIntegerOption(o=>o.setName('winners').setDescription('Number of winners').setMinValue(1).setMaxValue(20).setRequired(true))
    .addIntegerOption(o=>o.setName('minutes').setDescription('Duration in minutes').setMinValue(1).setMaxValue(10080).setRequired(true))
    .addChannelOption(o=>o.setName('channel').setDescription('Giveaway channel').addChannelTypes(ChannelType.GuildText)),
  new SlashCommandBuilder().setName('giveaway_reroll').setDescription('Reroll a completed giveaway').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption(o=>o.setName('giveaway_id').setDescription('Giveaway ID').setRequired(true)),
  new SlashCommandBuilder().setName('modmail_close').setDescription('Close the active modmail conversation').setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addStringOption(o=>o.setName('user_id').setDescription('User ID').setRequired(true)),
  new SlashCommandBuilder().setName('warn').setDescription('Warn a member').setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true))
    .addStringOption(o=>o.setName('reason').setDescription('Reason').setRequired(true)),
  new SlashCommandBuilder().setName('timeout').setDescription('Timeout a member').setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true))
    .addIntegerOption(o=>o.setName('minutes').setDescription('Duration in minutes').setMinValue(1).setMaxValue(40320).setRequired(true))
    .addStringOption(o=>o.setName('reason').setDescription('Reason')),
  new SlashCommandBuilder().setName('suggest').setDescription('Submit a suggestion').addStringOption(o=>o.setName('idea').setDescription('Your suggestion').setRequired(true)),
  new SlashCommandBuilder().setName('review').setDescription('Leave a customer review').addIntegerOption(o=>o.setName('stars').setDescription('Rating').setMinValue(1).setMaxValue(5).setRequired(true)).addStringOption(o=>o.setName('comment').setDescription('Your review').setRequired(true)),
  new SlashCommandBuilder().setName('analytics').setDescription('View store and support statistics').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  new SlashCommandBuilder().setName('bot_status').setDescription('Show bot and database status')
].map(c=>c.toJSON());

export async function registerCommands(){
  if (!process.env.DISCORD_TOKEN || !process.env.DISCORD_CLIENT_ID) throw new Error('Set DISCORD_TOKEN and DISCORD_CLIENT_ID first.');
  const rest = new REST({version:'10'}).setToken(process.env.DISCORD_TOKEN);
  const route = process.env.DISCORD_GUILD_ID
    ? Routes.applicationGuildCommands(process.env.DISCORD_CLIENT_ID, process.env.DISCORD_GUILD_ID)
    : Routes.applicationCommands(process.env.DISCORD_CLIENT_ID);
  await rest.put(route,{body:commands});
  console.log(`Registered ${commands.length} slash commands.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await registerCommands();
