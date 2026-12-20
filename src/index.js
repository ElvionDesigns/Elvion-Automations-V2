import 'dotenv/config';
import express from 'express';
import { registerCommands } from './register-commands.js';
import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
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
const VerificationAttempt = model('RobloxBioVerification',{code:{type:String,unique:true},discordId:String,guildId:String,robloxUserId:String,robloxUsername:String,expiresAt:Date});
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
  if(c?.logChannel) client.channels.fetch(c.logChannel).then(ch=>ch?.send({embeds:[new EmbedBuilder().setColor(0xFFFFFF).setTitle(action).setDescription(details || 'No additional details.').setFooter({text:`Actor: ${actorId}`}).setTimestamp()]})).catch(()=>{});
};
const cfgValueBrand = c => c.brandName || 'Elvion Designs';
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
    if(cmd==='ticket_panel' || cmd==='services_panel') {
      const row=new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ticket_open').setLabel('Start a commission').setEmoji('🎨').setStyle(ButtonStyle.Primary)
      );
      const panel=await embed(interaction.guildId,'Services & Commissions',
        'Turn your ideas into something worth showing off. Browse our services, then open a private ticket to discuss your project with the Elvion team.\n\n' +
        '**What happens next?**\n' +
        '1. Open a commission ticket.\n' +
        '2. Tell us what you need and attach references.\n' +
        '3. Our team will discuss the details, pricing and turnaround with you.\n\n' +
        '*Please avoid opening duplicate tickets.*'
      );
      panel.setThumbnail(client.user.displayAvatarURL());
      return interaction.reply({embeds:[panel],components:[row]});
    }
    if(cmd==='store_panel') {
      const products=await Product.find({guildId:interaction.guildId,active:true}).sort({createdAt:-1}).limit(10);
      const panel=await embed(interaction.guildId,'Elvion Main Store',
        'Welcome to the **Elvion Main Store**. Browse our digital products below.\n\n' +
        'Choose a product to begin. Purchases are checked against the Game Pass on your linked Roblox account before delivery.\n\n' +
        (products.length ? '**Available products**' : 'Our store is being prepared. Please check back soon.')
      );
      panel.setThumbnail(client.user.displayAvatarURL());
      if(products.length) {
        for(const p of products) {
          const detail=(p.description || 'Digital product').slice(0,400);
          panel.addFields({name:`${p.name} — ${p.price} Robux`.slice(0,256),value:detail});
        }
        panel.setFooter({text:`${cfgValueBrand(await cfg(interaction.guildId))} • Select a product below to verify your purchase`});
      }
      const rows=[];
      for(let i=0;i<products.length;i+=5) {
        rows.push(new ActionRowBuilder().addComponents(...products.slice(i,i+5).map(p=>
          new ButtonBuilder().setCustomId(`product_buy:${p._id}`).setLabel(p.name.slice(0,80)).setStyle(ButtonStyle.Primary)
        )));
      }
      return interaction.reply({embeds:[panel],components:rows});
    }
    if(cmd==='verify') {
      if(!interaction.guildId) return interaction.reply({content:'Run /verify inside the server you want verified in.',ephemeral:true});
      const username=interaction.options.getString('username').trim();
      await interaction.deferReply({ephemeral:true});
      const lookup=await fetch('https://users.roblox.com/v1/usernames/users',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usernames:[username],excludeBannedUsers:false})});
      if(!lookup.ok) return interaction.editReply('Roblox username lookup is unavailable right now. Please try again shortly.');
      const result=await lookup.json();
      const account=result.data?.[0];
      if(!account) return interaction.editReply('I could not find that Roblox username. Check the spelling and try again.');
      const existing=await RobloxLink.findOne({robloxUserId:String(account.id)});
      if(existing && existing.discordId!==interaction.user.id) return interaction.editReply('That Roblox account is already linked to another Discord account.');
      const code=randomBytes(5).toString('hex').toUpperCase();
      await VerificationAttempt.deleteMany({discordId:interaction.user.id,guildId:interaction.guildId});
      await VerificationAttempt.create({code,discordId:interaction.user.id,guildId:interaction.guildId,robloxUserId:String(account.id),robloxUsername:account.name,expiresAt:new Date(Date.now()+15*60*1000)});
      const instructions = [
        `1. Open your Roblox profile for **${account.name}**.`,
        '2. Edit your profile description (About).',
        '3. Add this code anywhere in the description:',
        '',
        `\`${code}\``,
        '',
        '4. Save your profile, wait a short moment for Roblox to update, then run **/verify_check**.',
        '',
        'The code expires in 15 minutes. Remove it after verification.'
      ].join('\\n');
      return interaction.editReply({embeds:[new EmbedBuilder().setColor(0xFFFFFF).setTitle('Roblox profile verification').setDescription(instructions)]});
    }
    if(cmd==='verify_check') {
      const attempt=await VerificationAttempt.findOne({discordId:interaction.user.id,guildId:interaction.guildId,expiresAt:{$gt:new Date()}});
      if(!attempt) return interaction.reply({content:'No active verification found. Run /verify again to get a new code.',ephemeral:true});
      await interaction.deferReply({ephemeral:true});
      const profile=await fetch(`https://users.roblox.com/v1/users/${encodeURIComponent(attempt.robloxUserId)}`,{
        headers:{'Cache-Control':'no-cache','Pragma':'no-cache'},
        cache:'no-store'
      });
      if(!profile.ok) return interaction.editReply('Roblox profile lookup failed. Please try again in a moment.');
      const data=await profile.json();
      // Compare case-insensitively and ignore whitespace/zero-width characters that can be
      // introduced when a code is copied into a Roblox profile description.
      const cleanDescription=String(data.description||'').normalize('NFKC').replace(/[\\s\\u200B-\\u200D\\uFEFF]/g,'').toUpperCase();
      const cleanCode=String(attempt.code).normalize('NFKC').replace(/[\\s\\u200B-\\u200D\\uFEFF]/g,'').toUpperCase();
      if(!cleanDescription.includes(cleanCode)) return interaction.editReply(
        'I still cannot find the verification code in the public Roblox profile description. Make sure you edited the **About** field on the exact account shown above, saved the change, and wait 30–60 seconds before trying again. If it still fails, run **/verify** again to generate a fresh code.'
      );
      const already=await RobloxLink.findOne({robloxUserId:attempt.robloxUserId});
      if(already && already.discordId!==interaction.user.id) return interaction.editReply('That Roblox account is already linked to another Discord account.');
      await RobloxLink.findOneAndUpdate({discordId:interaction.user.id},{$set:{discordId:interaction.user.id,robloxUserId:attempt.robloxUserId,robloxUsername:attempt.robloxUsername,verifiedAt:new Date()}},{upsert:true,new:true});
      await VerificationAttempt.deleteMany({discordId:interaction.user.id,guildId:interaction.guildId});
      const settings=await Config.findOne({guildId:interaction.guildId});
      if(settings?.verifiedRole) {
        const member=await interaction.guild.members.fetch(interaction.user.id).catch(()=>null);
        if(member) await member.roles.add(settings.verifiedRole,'Roblox profile bio code verified').catch(err=>console.error('Verified role assignment failed:',err.message));
      }
      await log(interaction.guildId,interaction.user.id,'Roblox account verified',`${attempt.robloxUsername} (${attempt.robloxUserId})`);
      return interaction.editReply(`Successfully verified **${attempt.robloxUsername}**! Your Roblox account is now linked.${settings?.verifiedRole?' Your verified role has been assigned.':''}`);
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
app.listen(Number(process.env.PORT)||3000,()=>console.log(`HTTP service listening on ${process.env.PORT||3000}`));

registerCommands().catch(e=>console.error('Command registration failed:',e.message));
client.login(process.env.DISCORD_TOKEN);
