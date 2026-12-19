import 'dotenv/config';
import express from 'express';
import mongoose from 'mongoose';
import { randomBytes, createHash } from 'node:crypto';
import {
  Client, GatewayIntentBits, Partials, EmbedBuilder, ActionRowBuilder, ButtonBuilder,
  ButtonStyle, ChannelType, PermissionFlagsBits, AttachmentBuilder
} from 'discord.js';

const required = ['DISCORD_TOKEN','MONGODB_URI'];
for (const key of required) if (!process.env[key]) throw new Error(`Missing environment variable: ${key}`);

const client = new Client({
  intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers,GatewayIntentBits.GuildMessages,GatewayIntentBits.DirectMessages,GatewayIntentBits.MessageContent],
  partials:[Partials.Channel,Partials.Message,Partials.User]
});
await mongoose.connect(process.env.MONGODB_URI);
const Schema = mongoose.Schema;
const model = (name,schema)=>mongoose.models[name] || mongoose.model(name,new Schema(schema,{timestamps:true}));
const Config = model('GuildConfig',{guildId:{type:String,unique:true},ticketCategory:String,modmailChannel:String,logChannel:String,suggestionsChannel:String,verifiedRole:String,brandName:String,color:String,footer:String,banner:String});
const OAuthAttempt = model('RobloxOAuthAttempt',{state:{type:String,unique:true},discordId:String,guildId:String,codeVerifier:String,expiresAt:Date});
const RobloxLink = model('RobloxLink',{discordId:{type:String,unique:true},robloxUserId:{type:String,unique:true},robloxUsername:String,verifiedAt:Date});
const Product = model('Product',{guildId:String,name:String,description:String,gamepassId:String,deliveryType:String,delivery:String,price:String,active:{type:Boolean,default:true}});
const Order = model('Order',{guildId:String,discordId:String,robloxUserId:String,productId:String,gamepassId:String,status:String,deliveredAt:Date,deliveryKey:{type:String,unique:true}});
const Ticket = model('Ticket',{guildId:String,channelId:String,userId:String,claimedBy:String,status:String,kind:String});
const Giveaway = model('Giveaway',{guildId:String,channelId:String,messageId:String,hostId:String,prize:String,winnerCount:Number,endsAt:Date,entries:[String],ended:{type:Boolean,default:false},winners:[String]});
const Modmail = model('Modmail',{guildId:String,userId:String,channelId:String,status:String});
const Warning = model('Warning',{guildId:String,userId:String,moderatorId:String,reason:String});
const Review = model('Review',{guildId:String,userId:String,stars:Number,comment:String});
const Audit = model('Audit',{guildId:String,actorId:String,action:String,details:String});

const cfg = async guildId => (await Config.findOne({guildId})) || new Config({guildId,color:'#FFFFFF',brandName:process.env.DEFAULT_BRAND_NAME || 'Elvion Automations',footer:'ELVION AUTOMATIONS'});
const embed = async (guildId,title,description) => {
  const c=await cfg(guildId);
  const e=new EmbedBuilder().setColor(c.color || '#FFFFFF').setTitle(title).setDescription(description).setFooter({text:c.footer || c.brandName || 'Elvion Automations'}).setTimestamp();
  if(c.banner) e.setImage(c.banner);
  return e;
};
const log = async (guildId,actorId,action,details='') => {
  await Audit.create({guildId,actorId,action,details});
  const c=await Config.findOne({guildId});
  if(c?.logChannel) client.channels.fetch(c.logChannel).then(ch=>ch?.send({embeds:[new EmbedBuilder().setColor(0xFFFFFF).setTitle(action).setDescription(details || 'No additional details.').setFooter({text:`Actor: ${actorId}`}).setTimestamp()})).catch(()=>{});
};
const isStaff = member => member.permissions.has(PermissionFlagsBits.ManageGuild) || member.permissions.has(PermissionFlagsBits.ManageChannels);

async function deliverProduct(interaction,product,robloxUserId) {
  const key=`${interaction.guildId}:${interaction.user.id}:${product._id}`;
  const existing=await Order.findOne({deliveryKey:key,status:'delivered'});
  if(existing) return {ok:false,message:'This product has already been delivered to your DMs.'};
  const url=`https://inventory.roblox.com/v1/users/${encodeURIComponent(robloxUserId)}/items/GamePass/${encodeURIComponent(product.gamepassId)}?limit=10`;
  let data;
  try {
    const response=await fetch(url,{headers:{'User-Agent':'ElvionAutomations/1.0'}});
    if(!response.ok) throw new Error(`Roblox returned HTTP ${response.status}`);
    data=await response.json();
  } catch(err) { return {ok:false,message:`I couldn't verify ownership with Roblox right now: ${err.message}. Try again later.`}; }
  const owns=Array.isArray(data.data) && data.data.some(item=>String(item.id)===String(product.gamepassId));
  if(!owns) return {ok:false,message:'Roblox did not confirm ownership of this Game Pass. Make sure you purchased the correct pass on your linked account and that your inventory is visible.'};
  const order=await Order.findOneAndUpdate({deliveryKey:key},{$setOnInsert:{guildId:interaction.guildId,discordId:interaction.user.id,robloxUserId,productId:String(product._id),gamepassId:product.gamepassId,status:'verified'}},{upsert:true,new:true});
  try {
    if(product.deliveryType==='image') await interaction.user.send({content:`Your product **${product.name}** is ready:`,embeds:[new EmbedBuilder().setColor(0xFFFFFF).setImage(product.delivery)]});
    else if(product.deliveryType==='file') await interaction.user.send({content:`Your product **${product.name}** is ready:`,files:[product.delivery]});
    else await interaction.user.send({embeds:[new EmbedBuilder().setColor(0xFFFFFF).setTitle(`Your product: ${product.name}`).setDescription(product.delivery)]});
    order.status='delivered'; order.deliveredAt=new Date(); await order.save();
    await log(interaction.guildId,interaction.user.id,'Product delivered',product.name);
    return {ok:true,message:`Ownership verified. **${product.name}** has been sent to your DMs.`};
  } catch { order.status='verified_dm_failed'; await order.save(); return {ok:false,message:'Ownership was verified, but I could not DM you. Enable server-member DMs and contact staff; your order was recorded.'}; }
}

async function endGiveaway(g) {
  if(g.ended) return;
  g.ended=true;
  const entrants=[...new Set(g.entries)];
  const winners=[];
  while(entrants.length && winners.length<g.winnerCount) winners.push(entrants.splice(Math.floor(Math.random()*entrants.length),1)[0]);
  g.winners=winners; await g.save();
  const channel=await client.channels.fetch(g.channelId).catch(()=>null);
  if(channel) {
    const description=winners.length ? winners.map(id=>`<@${id}>`).join(', ') : 'No valid entries.';
    await channel.send({embeds:[new EmbedBuilder().setColor(0xFFFFFF).setTitle('Giveaway ended').setDescription(`**Prize:** ${g.prize}\n**Winner(s):** ${description}\n**Giveaway ID:** ${g._id}`)]});
    const old=await channel.messages.fetch(g.messageId).catch(()=>null);
    if(old) await old.edit({components:[]}).catch(()=>{});
  }
}
setInterval(async()=>{const due=await Giveaway.find({ended:false,endsAt:{$lte:new Date()}}).limit(25);for(const g of due) await endGiveaway(g).catch(console.error);},15000).unref();

client.once('ready',()=>console.log(`Logged in as ${client.user.tag}`));

client.on('messageCreate',async message=>{
  if(message.author.bot) return;
  if(message.channel.isDMBased()) {
    let active=await Modmail.findOne({userId:message.author.id,status:'open'});
    if(!active) {
      const configs=await Config.find({modmailChannel:{$exists:true,$ne:''}});
      for(const c of configs) {
        const inbox=await client.channels.fetch(c.modmailChannel).catch(()=>null);
        if(!inbox || !inbox.threads) continue;
        const thread=await inbox.threads.create({name:`modmail-${message.author.username}`.toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,90),autoArchiveDuration:1440,reason:`Modmail opened by ${message.author.tag}`}).catch(()=>null);
        if(thread) {
          active=await Modmail.create({guildId:c.guildId,userId:message.author.id,channelId:thread.id,status:'open'});
          await thread.send({embeds:[new EmbedBuilder().setColor(0xFFFFFF).setTitle('New modmail conversation').setDescription(`User: ${message.author.tag}\nUser ID: ${message.author.id}\nReply in this thread to message the user.\nUse /modmail_close to close the conversation.`)]});
          break;
        }
      }
    }
    if(!active) return message.reply('The support inbox is not configured yet. Please contact a server administrator.').catch(()=>{});
    const ch=await client.channels.fetch(active.channelId).catch(()=>null);
    if(ch) await ch.send({content:`**User message from ${message.author.tag} (${message.author.id}):**`,files:[...message.attachments.values()].map(a=>a.url),embeds:[new EmbedBuilder().setColor(0xFFFFFF).setDescription(message.content || '[Attachment]')]});
    return;
  }
  const session=await Modmail.findOne({channelId:message.channelId,status:'open'});
  if(session && message.guild && !message.author.bot) {
    const user=await client.users.fetch(session.userId).catch(()=>null);
    if(user) await user.send({embeds:[new EmbedBuilder().setColor(0xFFFFFF).setAuthor({name:`Staff reply from ${message.author.tag}`}).setDescription(message.content || '[Attachment]')],files:[...message.attachments.values()].map(a=>a.url)}).catch(()=>{});
  }
});

client.on('interactionCreate',async interaction=>{
  try {
    if(interaction.isButton()) {
      const [action,id]=interaction.customId.split(':');
      if(action==='ticket_open') {
        const c=await cfg(interaction.guildId);
        const channel=await interaction.guild.channels.create({name:`commission-${interaction.user.username}`.toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,90),type:ChannelType.GuildText,parent:c.ticketCategory || undefined,permissionOverwrites:[{id:interaction.guild.id,deny:[PermissionFlagsBits.ViewChannel]},{id:interaction.user.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ReadMessageHistory]},{id:client.user.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ManageChannels]}]});
        await Ticket.create({guildId:interaction.guildId,channelId:channel.id,userId:interaction.user.id,status:'open',kind:'commission'});
        const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket_claim').setLabel('Claim').setStyle(ButtonStyle.Secondary),new ButtonBuilder().setCustomId('ticket_close').setLabel('Close').setStyle(ButtonStyle.Danger));
        await channel.send({content:`<@${interaction.user.id}> Welcome to your commission ticket. Please describe what you need and attach references. A team member will be with you shortly.`,components:[row]});
        return interaction.reply({content:`Your ticket has been created: ${channel}`,ephemeral:true});
      }
      if(action==='ticket_claim' || action==='ticket_close') {
        const t=await Ticket.findOne({channelId:interaction.channelId,status:'open'});
        if(!t) return interaction.reply({content:'This ticket is no longer open.',ephemeral:true});
        if(!isStaff(interaction.member)) return interaction.reply({content:'You need staff permissions to do that.',ephemeral:true});
        if(action==='ticket_claim') {t.claimedBy=interaction.user.id;await t.save();return interaction.reply({content:`Ticket claimed by ${interaction.user}.`});}
        t.status='closed';await t.save();await interaction.reply({content:'Ticket closed. This channel will be deleted in 10 seconds.'});setTimeout(()=>interaction.channel.delete().catch(()=>{}),10000);return;
      }
      if(action==='giveaway_enter') {
        const g=await Giveaway.findById(id);
        if(!g || g.ended || g.endsAt<=new Date()) return interaction.reply({content:'This giveaway has ended.',ephemeral:true});
        if(g.entries.includes(interaction.user.id)) return interaction.reply({content:'You are already entered.',ephemeral:true});
        g.entries.push(interaction.user.id);await g.save();return interaction.reply({content:'You have entered the giveaway!',ephemeral:true});
      }
      if(action==='suggest_up' || action==='suggest_down') return interaction.reply({content:'Thanks for voting!',ephemeral:true});
      if(action==='product_buy') {
        const p=await Product.findOne({_id:id,guildId:interaction.guildId,active:true});
        if(!p) return interaction.reply({content:'Product not found.',ephemeral:true});
        const link=await RobloxLink.findOne({discordId:interaction.user.id});
        if(!link) return interaction.reply({content:'Link your Roblox account first using /verify.',ephemeral:true});
        await interaction.deferReply({ephemeral:true});
        const result=await deliverProduct(interaction,p,link.robloxUserId);
        return interaction.editReply(result.message);
      }
    }

    if(!interaction.isChatInputCommand()) return;
    const {commandName:cmd}=interaction;
    if(cmd==='setup') {
      const c=await cfg(interaction.guildId);
      for(const [key,opt] of [['ticketCategory','ticket_category'],['modmailChannel','modmail_channel'],['logChannel','log_channel'],['suggestionsChannel','suggestions_channel']]) {const v=interaction.options.getChannel(opt);if(v)c[key]=v.id;}
      const verifiedRole=interaction.options.getRole('verified_role');if(verifiedRole)c.verifiedRole=verifiedRole.id;
      await c.save();return interaction.reply({content:'Configuration saved.',ephemeral:true});
    }
    if(cmd==='branding') {
      const c=await cfg(interaction.guildId);
      const name=interaction.options.getString('name'),color=interaction.options.getString('color'),footer=interaction.options.getString('footer'),banner=interaction.options.getString('banner');
      if(color && !/^#[0-9A-Fa-f]{6}$/.test(color)) return interaction.reply({content:'Colour must be a six-digit hex code, e.g. #FFFFFF.',ephemeral:true});
      if(banner && !/^https:\/\//i.test(banner)) return interaction.reply({content:'Banner must be an HTTPS URL.',ephemeral:true});
      if(name)c.brandName=name;if(color)c.color=color;if(footer)c.footer=footer;if(banner)c.banner=banner;await c.save();
      return interaction.reply({embeds:[await embed(interaction.guildId,'Branding updated',`Name: **${c.brandName}**\nColour: **${c.color}**\nFooter: **${c.footer}**`)],ephemeral:true});
    }
    if(cmd==='ticket_panel') {
      const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket_open').setLabel('Open a commission ticket').setStyle(ButtonStyle.Secondary));
      return interaction.reply({embeds:[await embed(interaction.guildId,'Commission support','Need a design or commission? Open a private ticket and tell our team what you need.')],components:[row]});
    }
    if(cmd==='verify') {
      if(!interaction.guildId) return interaction.reply({content:'Run /verify inside the server you want verified in.',ephemeral:true});
      const {ROBLOX_CLIENT_ID,ROBLOX_REDIRECT_URI}=process.env;
      if(!ROBLOX_CLIENT_ID || !process.env.ROBLOX_CLIENT_SECRET || !ROBLOX_REDIRECT_URI) return interaction.reply({content:'Roblox OAuth is not configured. Add ROBLOX_CLIENT_ID, ROBLOX_CLIENT_SECRET and ROBLOX_REDIRECT_URI in Railway Variables.',ephemeral:true});
      const redirect=new URL(ROBLOX_REDIRECT_URI);
      if(redirect.protocol!=='https:' && redirect.hostname!=='localhost') return interaction.reply({content:'ROBLOX_REDIRECT_URI must use HTTPS.',ephemeral:true});
      const state=randomBytes(32).toString('base64url');
      const verifier=randomBytes(48).toString('base64url');
      const challenge=createHash('sha256').update(verifier).digest('base64url');
      await OAuthAttempt.create({state,discordId:interaction.user.id,guildId:interaction.guildId,codeVerifier:verifier,expiresAt:new Date(Date.now()+10*60*1000)});
      const auth=new URL('https://apis.roblox.com/oauth/v1/authorize');
      auth.searchParams.set('client_id',ROBLOX_CLIENT_ID);
      auth.searchParams.set('redirect_uri',redirect.toString());
      auth.searchParams.set('scope','openid profile');
      auth.searchParams.set('response_type','code');
      auth.searchParams.set('state',state);
      auth.searchParams.set('code_challenge',challenge);
      auth.searchParams.set('code_challenge_method','S256');
      return interaction.reply({content:`**Link your Roblox account**\n[Continue to Roblox authorisation](${auth.toString()})\n\nThe link expires in 10 minutes. Elvion only requests your basic Roblox identity (openid and profile). Only authorise on the official Roblox domain.`,ephemeral:true});
    }
    if(cmd==='roblox') {
      const link=await RobloxLink.findOne({discordId:interaction.user.id});
      return interaction.reply({content:link?`Linked Roblox account: **${link.robloxUsername}** (ID: ${link.robloxUserId})`:'You have not linked a Roblox account yet. Use /verify.',ephemeral:true});
    }
    if(cmd==='product_add') {
      const gamepassId=interaction.options.getString('gamepass_id');
      if(!/^\d+$/.test(gamepassId)) return interaction.reply({content:'Game Pass ID must be numeric.',ephemeral:true});
      const p=await Product.create({guildId:interaction.guildId,name:interaction.options.getString('name'),description:interaction.options.getString('description'),gamepassId,deliveryType:interaction.options.getString('delivery_type'),delivery:interaction.options.getString('delivery'),price:interaction.options.getString('price')});
      return interaction.reply({content:`Product created. ID: \`${p._id}\``,ephemeral:true});
    }
    if(cmd==='product_edit') {
      const p=await Product.findOne({_id:interaction.options.getString('product_id'),guildId:interaction.guildId,active:true});
      if(!p) return interaction.reply({content:'Product not found.',ephemeral:true});
      for(const field of ['name','description','price','delivery']) {
        const value=interaction.options.getString(field);
        if(value!==null) p[field]=value;
      }
      await p.save();
      return interaction.reply({content:`Updated **${p.name}**.`,ephemeral:true});
    }
    if(cmd==='product_delete') {
      const p=await Product.findOneAndUpdate({_id:interaction.options.getString('product_id'),guildId:interaction.guildId},{$set:{active:false}});
      if(!p) return interaction.reply({content:'Product not found.',ephemeral:true});
      return interaction.reply({content:`Archived **${p.name}**. Existing order records have been preserved.`,ephemeral:true});
    }
    if(cmd==='product_post') {
      const p=await Product.findOne({_id:interaction.options.getString('product_id'),guildId:interaction.guildId,active:true});
      if(!p) return interaction.reply({content:'Product not found.',ephemeral:true});
      const channel=interaction.options.getChannel('channel') || interaction.channel;
      const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`product_buy:${p._id}`).setLabel('Verify purchase').setStyle(ButtonStyle.Secondary));
      return channel.send({embeds:[await embed(interaction.guildId,p.name,`${p.description || 'Digital product'}\n**Price:** ${p.price} Robux\n**Game Pass ID:** ${p.gamepassId}\n\nPurchase the linked Game Pass on Roblox, then press Verify purchase. You must link the Roblox account you used to buy it.`)],components:[row]}).then(()=>interaction.reply({content:'Product posted.',ephemeral:true}));
    }
    if(cmd==='order_check') {
      const productId=interaction.options.getString('product_id');
      const p=await Product.findOne({_id:productId,guildId:interaction.guildId,active:true});
      if(!p) return interaction.reply({content:'Product not found.',ephemeral:true});
      const link=await RobloxLink.findOne({discordId:interaction.user.id});
      if(!link) return interaction.reply({content:'Link your Roblox account first using /verify.',ephemeral:true});
      await interaction.deferReply({ephemeral:true});
      const result=await deliverProduct(interaction,p,link.robloxUserId);
      return interaction.editReply(result.message);
    }
    if(cmd==='giveaway_create') {
      const channel=interaction.options.getChannel('channel') || interaction.channel;
      const prize=interaction.options.getString('prize'),winners=interaction.options.getInteger('winners'),minutes=interaction.options.getInteger('minutes');
      const g=await Giveaway.create({guildId:interaction.guildId,channelId:channel.id,hostId:interaction.user.id,prize,winnerCount:winners,endsAt:new Date(Date.now()+minutes*60000)});
      const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`giveaway_enter:${g._id}`).setLabel('Enter giveaway').setStyle(ButtonStyle.Secondary));
      const msg=await channel.send({embeds:[await embed(interaction.guildId,'GIVEAWAY',`**Prize:** ${prize}\n**Winners:** ${winners}\n**Ends:** <t:${Math.floor(g.endsAt.getTime()/1000)}:R>\n**Entries:** 0\n**Hosted by:** ${interaction.user}`)],components:[row]});
      g.messageId=msg.id;await g.save();return interaction.reply({content:`Giveaway created: ${msg.url}`,ephemeral:true});
    }
    if(cmd==='giveaway_reroll') {
      const g=await Giveaway.findOne({_id:interaction.options.getString('giveaway_id'),guildId:interaction.guildId,ended:true});
      if(!g) return interaction.reply({content:'Completed giveaway not found.',ephemeral:true});
      const pool=g.entries.filter(id=>!g.winners.includes(id));
      const winners=[];while(pool.length&&winners.length<g.winnerCount)winners.push(pool.splice(Math.floor(Math.random()*pool.length),1)[0]);
      g.winners=[...g.winners,...winners];await g.save();
      return interaction.reply({content:winners.length?`New winner(s): ${winners.map(x=>`<@${x}>`).join(', ')}`:'No more entrants to reroll.'});
    }
    if(cmd==='modmail_close') {
      if(!isStaff(interaction.member)) return interaction.reply({content:'Staff only.',ephemeral:true});
      const userId=interaction.options.getString('user_id');
      const m=await Modmail.findOne({guildId:interaction.guildId,userId,status:'open'});
      if(!m) return interaction.reply({content:'No open modmail thread found.',ephemeral:true});
      m.status='closed';await m.save();await interaction.reply({content:`Closed modmail for <@${userId}>.`});
      const u=await client.users.fetch(userId).catch(()=>null);if(u)await u.send('Your support conversation has been closed. You can message again to start a new one.').catch(()=>{});
      return;
    }
    if(cmd==='warn') {
      const user=interaction.options.getUser('user'),reason=interaction.options.getString('reason');
      await Warning.create({guildId:interaction.guildId,userId:user.id,moderatorId:interaction.user.id,reason});
      await log(interaction.guildId,interaction.user.id,'Member warned',`${user.tag}: ${reason}`);
      return interaction.reply({content:`Warned ${user.tag}. Reason: ${reason}`,ephemeral:true});
    }
    if(cmd==='timeout') {
      const user=interaction.options.getUser('user'),minutes=interaction.options.getInteger('minutes'),reason=interaction.options.getString('reason') || 'No reason provided';
      const member=await interaction.guild.members.fetch(user.id);
      await member.timeout(minutes*60000,reason);
      await log(interaction.guildId,interaction.user.id,'Member timed out',`${user.tag} for ${minutes} minutes: ${reason}`);
      return interaction.reply({content:`Timed out ${user.tag} for ${minutes} minutes.`,ephemeral:true});
    }
    if(cmd==='suggest') {
      const c=await Config.findOne({guildId:interaction.guildId});
      if(!c?.suggestionsChannel) return interaction.reply({content:'Suggestions channel is not configured. Ask an admin to run /setup.',ephemeral:true});
      const ch=await client.channels.fetch(c.suggestionsChannel);
      const msg=await ch.send({embeds:[new EmbedBuilder().setColor(0xFFFFFF).setTitle('New suggestion').setDescription(interaction.options.getString('idea')).setFooter({text:`Suggested by ${interaction.user.tag}`})],components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('suggest_up').setLabel('👍').setStyle(ButtonStyle.Secondary),new ButtonBuilder().setCustomId('suggest_down').setLabel('👎').setStyle(ButtonStyle.Secondary))]});
      return interaction.reply({content:`Suggestion submitted: ${msg.url}`,ephemeral:true});
    }
    if(cmd==='review') {
      const stars=interaction.options.getInteger('stars'),comment=interaction.options.getString('comment');
      await Review.create({guildId:interaction.guildId,userId:interaction.user.id,stars,comment});
      await log(interaction.guildId,interaction.user.id,'Customer review',`${stars}/5: ${comment}`);
      return interaction.reply({content:'Thank you for your review!',ephemeral:true});
    }
    if(cmd==='analytics') {
      const [products,orders,tickets,giveaways,reviews]=await Promise.all([Product.countDocuments({guildId:interaction.guildId}),Order.countDocuments({guildId:interaction.guildId}),Ticket.countDocuments({guildId:interaction.guildId}),Giveaway.countDocuments({guildId:interaction.guildId}),Review.countDocuments({guildId:interaction.guildId})]);
      return interaction.reply({embeds:[await embed(interaction.guildId,'Server analytics',`Products: **${products}**\nOrders recorded: **${orders}**\nTickets: **${tickets}**\nGiveaways: **${giveaways}**\nReviews: **${reviews}**`)],ephemeral:true});
    }
    if(cmd==='bot_status') return interaction.reply({content:`Online. MongoDB: ${mongoose.connection.readyState===1?'connected':'disconnected'}. Ping: ${client.ws.ping}ms.`,ephemeral:true});
  } catch(error) {
    console.error(error);
    const message='Something went wrong while processing that action. Check the bot logs.';
    if(interaction.deferred || interaction.replied) await interaction.followUp({content:message,ephemeral:true}).catch(()=>{});
    else await interaction.reply({content:message,ephemeral:true}).catch(()=>{});
  }
});

const app=express();
app.use(express.json({limit:'32kb'}));
app.get('/health',(_req,res)=>res.json({ok:true,bot:client.isReady(),database:mongoose.connection.readyState===1}));
app.get('/roblox/oauth/callback',async(req,res)=>{
  try {
    const {code,state,error,error_description}=req.query;
    if(error) return res.status(400).send(`<h2>Roblox authorisation was not completed</h2><p>${String(error_description||error).replace(/[<>&"]/g,'')}</p>Return to Discord and run /verify again.`);
    if(typeof code!=='string' || typeof state!=='string') return res.status(400).send('Missing OAuth code or state. Please restart with /verify.');
    const attempt=await OAuthAttempt.findOneAndDelete({state,expiresAt:{$gt:new Date()}});
    if(!attempt) return res.status(400).send('This verification link is invalid, expired or already used. Please run /verify again.');
    const {ROBLOX_CLIENT_ID,ROBLOX_CLIENT_SECRET,ROBLOX_REDIRECT_URI}=process.env;
    const basic=Buffer.from(`${ROBLOX_CLIENT_ID}:${ROBLOX_CLIENT_SECRET}`).toString('base64');
    const tokenRes=await fetch('https://apis.roblox.com/oauth/v1/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Authorization':`Basic ${basic}`},body:new URLSearchParams({grant_type:'authorization_code',code,client_id:ROBLOX_CLIENT_ID,redirect_uri:ROBLOX_REDIRECT_URI,code_verifier:attempt.codeVerifier})});
    const token=await tokenRes.json();
    if(!tokenRes.ok || !token.access_token) throw new Error('Roblox token exchange failed. Check the OAuth app and exact redirect URI.');
    const userRes=await fetch('https://apis.roblox.com/oauth/v1/userinfo',{headers:{Authorization:`Bearer ${token.access_token}`}});
    const user=await userRes.json();
    if(!userRes.ok || !/^\\d+$/.test(String(user.sub||''))) throw new Error('Roblox did not return a valid account identity.');
    const robloxUserId=String(user.sub),robloxUsername=String(user.preferred_username||user.nickname||user.name||user.sub);
    const already=await RobloxLink.findOne({robloxUserId});
    if(already && already.discordId!==attempt.discordId) throw new Error('This Roblox account is already linked to another Discord account.');
    await RobloxLink.findOneAndUpdate({discordId:attempt.discordId},{$set:{discordId:attempt.discordId,robloxUserId,robloxUsername,verifiedAt:new Date()}},{upsert:true,new:true});
    const settings=await Config.findOne({guildId:attempt.guildId});
    if(settings?.verifiedRole) {
      const guild=await client.guilds.fetch(attempt.guildId).catch(()=>null);
      const member=await guild?.members.fetch(attempt.discordId).catch(()=>null);
      if(member) await member.roles.add(settings.verifiedRole,'Roblox OAuth identity verified').catch(err=>console.error('Verified role assignment failed:',err.message));
    }
    res.send('<main style="font-family:Arial;max-width:560px;margin:12vh auto;padding:24px;background:#111;color:#fff;border:1px solid #444;border-radius:14px"><h1>Roblox account verified</h1><p>Your Roblox identity has been securely linked to Discord.</p><p>Return to Discord. You can close this page.</p></main>');
  } catch(err) {
    console.error('Roblox OAuth callback:',err);
    res.status(400).send(`<main style="font-family:Arial;max-width:560px;margin:12vh auto;padding:24px"><h2>Verification could not be completed</h2><p>${String(err.message||'Unknown error').replace(/[<>&"]/g,'')}</p><p>Return to Discord and run /verify again.</p></main>`);
  }
});
app.listen(Number(process.env.PORT)||3000,()=>console.log(`HTTP service listening on ${process.env.PORT||3000}`));

client.login(process.env.DISCORD_TOKEN);
