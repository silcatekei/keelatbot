const {
  Client, GatewayIntentBits, Partials, Events, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const path = require('node:path');
const db = require('./db');
const { MAX_XP, totalXpForLevel, levelFromXp, progress } = require('./levels');
const commands = require('./commands');
const { renderRankCard } = require('./rankcard');
const { renderLeaderboard } = require('./leaderboardcard');

const PAGE_SIZE = 10;
const COLOR = 0x9b59b6;
const EPHEMERAL = MessageFlags.Ephemeral;
const fmt = (n) => Number(n).toLocaleString('en-US');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMessageReactions,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});

// ---------------------------------------------------------------- XP core

const chatCooldowns = new Map();
const reactCooldowns = new Map();

function onCooldown(map, key, seconds) {
  const now = Date.now();
  if ((map.get(key) ?? 0) > now) return true;
  map.set(key, now + seconds * 1000);
  return false;
}

// ---- EXP boosts

/** The member's active boost ({ multiplier, expiresAt, reason }) or null. Cleans up expired ones. */
function activeBoost(guildId, userId) {
  const user = db.getGuild(guildId).users[userId];
  const boost = user?.boost;
  if (!boost) return null;
  if (boost.expiresAt && boost.expiresAt <= Date.now()) {
    delete user.boost;
    db.save();
    return null;
  }
  return boost;
}

/** Apply the member's boost to EXP they earned (chat, voice, reactions, wins). */
const boosted = (guildId, userId, amount) => Math.round(amount * (activeBoost(guildId, userId)?.multiplier ?? 1));

const DURATION_UNITS = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
/** "30m" / "12h" / "3d" / "1w" → milliseconds, or null if invalid. */
function parseDuration(text) {
  const m = /^(\d+)\s*([mhdw])$/i.exec(text.trim());
  if (!m || Number(m[1]) <= 0) return null;
  return Number(m[1]) * DURATION_UNITS[m[2].toLowerCase()];
}

const fmtMult = (x) => `${Number(x.toFixed(2))}x`;

/** Change a member's XP. `update` receives the old XP and returns the new XP. */
async function changeXp(guild, userId, update, channel) {
  const user = db.getUser(guild.id, userId);
  const oldLevel = levelFromXp(user.xp);
  user.xp = Math.max(0, Math.min(MAX_XP, Math.floor(update(user.xp))));
  db.save();
  const newLevel = levelFromXp(user.xp);
  if (newLevel === oldLevel) return { oldLevel, newLevel };

  const gained = await syncRoles(guild, userId, newLevel);
  const s = db.getGuild(guild.id).settings;
  if (newLevel > oldLevel && s.announce) {
    const target = (s.levelUpChannel && guild.channels.cache.get(s.levelUpChannel)) || channel;
    if (target?.isSendable?.()) {
      let text = `🎉 <@${userId}> reached **Level ${newLevel}**!`;
      if (gained.length) text += ` You got ${gained.map((r) => `<@&${r}>`).join(', ')}!`;
      await target.send({ content: text, allowedMentions: { users: [userId] } }).catch(() => {});
    }
  }
  return { oldLevel, newLevel };
}

/** Give/remove the configured level roles so they match `level`. Returns role IDs that were added. */
async function syncRoles(guild, userId, level) {
  const s = db.getGuild(guild.id).settings;
  const entries = Object.entries(s.levelRoles)
    .map(([lvl, roleId]) => [Number(lvl), roleId])
    .sort((a, b) => a[0] - b[0]);
  if (!entries.length) return [];

  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return [];

  const eligible = entries.filter(([lvl]) => lvl <= level).map(([, roleId]) => roleId);
  const want = new Set(s.stackRoles ? eligible : eligible.slice(-1));
  const toAdd = new Set();
  const toRemove = new Set();
  for (const [, roleId] of entries) {
    const role = guild.roles.cache.get(roleId);
    if (!role || !role.editable) continue;
    const has = member.roles.cache.has(roleId);
    if (want.has(roleId) && !has) toAdd.add(roleId);
    else if (!want.has(roleId) && has) toRemove.add(roleId);
  }
  try {
    if (toAdd.size) await member.roles.add([...toAdd], 'Level reward');
    if (toRemove.size) await member.roles.remove([...toRemove], 'Level reward');
  } catch (err) {
    console.error(`Role sync failed for ${userId} in ${guild.name}:`, err.message);
    return [];
  }
  return [...toAdd];
}

function sortedUsers(guildId, key = 'xp') {
  return Object.entries(db.getGuild(guildId).users)
    .filter(([, u]) => (u[key] ?? 0) > 0)
    .sort((a, b) => (b[1][key] ?? 0) - (a[1][key] ?? 0));
}

// ---------------------------------------------------------------- Custom Games wins

/** Today's date (YYYY-MM-DD) in the given timezone. Throws on an invalid timezone. */
const dayIn = (timeZone, date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

function isMod(i) {
  if (i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return true;
  const modRole = db.getGuild(i.guild.id).settings.modRole;
  if (!modRole) return false;
  const roles = i.member.roles;
  return Array.isArray(roles) ? roles.includes(modRole) : roles.cache.has(modRole);
}

/** Change a member's win count. Handles the goal role + goal announcement. Returns the new count. */
async function changeWins(guild, userId, update, channel) {
  const s = db.getGuild(guild.id).settings;
  const user = db.getUser(guild.id, userId);
  const before = user.wins;
  user.wins = Math.max(0, Math.floor(update(before)));
  db.save();

  let gotRole = false;
  const role = s.winGoalRole && guild.roles.cache.get(s.winGoalRole);
  if (role?.editable) {
    const member = await guild.members.fetch(userId).catch(() => null);
    const has = member?.roles.cache.has(role.id);
    try {
      if (member && user.wins >= s.winGoal && !has) { await member.roles.add(role, 'Win goal reached'); gotRole = true; }
      if (member && user.wins < s.winGoal && has) await member.roles.remove(role, 'Below win goal');
    } catch (err) {
      console.error(`Goal role update failed for ${userId}:`, err.message);
    }
  }

  if (before < s.winGoal && user.wins >= s.winGoal && channel?.isSendable?.()) {
    let text = `🏆🔥 <@${userId}> reached **${s.winGoal} Custom Game wins**!`;
    if (gotRole) text += ` You got <@&${role.id}>!`;
    await channel.send({ content: text, allowedMentions: { users: [userId] } }).catch(() => {});
  }
  return user.wins;
}

// ---- Win submission cards
// Each submission has two cards with the same screenshot:
//   "mod"    → in the review channel, with Approve / Reject / Late buttons
//   "public" → in the channel where the player used /submit, so everyone can see it

const LATE_REASON = 'Late submission — screenshots must be submitted on the same day the game was played.';
const STATUS = {
  pending: { color: 0xf59e0b, title: '⏳  Pending Review' },
  approved: { color: 0x22c55e, title: '✅  Win Approved' },
  rejected: { color: 0xef4444, title: '❌  Win Rejected' },
};

function winsBar(wins, goal) {
  const filled = Math.max(0, Math.min(10, Math.round((wins / goal) * 10)));
  return `${'🟩'.repeat(filled)}${'⬛'.repeat(10 - filled)}`;
}

function submissionEmbed(sub, view, s) {
  const st = STATUS[sub.status];
  const ts = Math.floor(sub.submittedAt / 1000);
  const wins = sub.status === 'approved' ? sub.winsAfter : sub.winsBefore;

  const embed = new EmbedBuilder()
    .setColor(st.color)
    .setAuthor({ name: `${sub.name} · Custom Game Win`, iconURL: sub.avatarURL ?? undefined })
    .setTitle(st.title)
    .setImage(`attachment://${sub.fileName}`)
    .setTimestamp(sub.submittedAt);

  if (sub.status === 'pending') {
    embed.setDescription(view === 'mod'
      ? `**Player:** <@${sub.userId}>\n**Posted in:** <#${sub.channelId}>\n\n> Only approve if this game was played on **${sub.day}**.`
      : `<@${sub.userId}> submitted a victory screenshot.\nWaiting for a mod to review it.`);
  } else if (sub.status === 'approved') {
    embed.setDescription(`<@${sub.userId}>'s win was **approved** by <@${sub.reviewerId}>.` +
      (sub.xpGiven ? `\n🎁 **+${fmt(sub.xpGiven)} XP**` : ''));
  } else {
    embed.setDescription(`<@${sub.userId}>'s win was **rejected** by <@${sub.reviewerId}>.\n**Reason:** ${sub.reason}`);
  }

  embed.addFields(
    { name: '📅 Submitted', value: `<t:${ts}:f>\n<t:${ts}:R>`, inline: true },
    { name: '🗓️ Game day', value: `**${sub.day}**\n${sub.timezone}`, inline: true },
    { name: '🏆 Wins', value: `**${fmt(wins)} / ${fmt(s.winGoal)}**`, inline: true },
    { name: '​', value: winsBar(wins, s.winGoal) },
  );
  if (sub.note) embed.addFields({ name: '📝 Note', value: sub.note });
  if (sub.reviewedAt) embed.addFields({ name: '🛡️ Reviewed', value: `<@${sub.reviewerId}> · <t:${Math.floor(sub.reviewedAt / 1000)}:R>` });
  embed.setFooter({ text: view === 'mod' ? 'Same-day rule: late submissions don\'t count' : 'Submitted' });
  return embed;
}

function reviewButtons(sub) {
  if (sub.status === 'pending') {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('win:approve').setLabel('Approve').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('win:reject').setLabel('Reject').setEmoji('❌').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('win:late').setLabel('Late submission').setEmoji('⏰').setStyle(ButtonStyle.Secondary),
    );
  }
  const approved = sub.status === 'approved';
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('win:done').setDisabled(true)
      .setLabel(`${approved ? 'Approved' : 'Rejected'} by ${sub.reviewerName}`.slice(0, 80))
      .setEmoji(approved ? '✅' : '❌').setStyle(approved ? ButtonStyle.Success : ButtonStyle.Danger),
  );
}

/** Update both cards after a review, and ping the player under their public card. */
async function finishReview(i, sub, s) {
  db.save();
  await i.editReply({ embeds: [submissionEmbed(sub, 'mod', s)], components: [reviewButtons(sub)], allowedMentions: { parse: [] } });

  const channel = i.guild.channels.cache.get(sub.channelId);
  if (!channel?.isTextBased()) return;
  if (sub.publicMsgId) {
    await channel.messages.edit(sub.publicMsgId, { embeds: [submissionEmbed(sub, 'public', s)] }).catch(() => {});
  }
  if (channel.isSendable()) {
    const text = sub.status === 'approved'
      ? `✅ <@${sub.userId}>, your win was approved! You now have **${fmt(sub.winsAfter)} / ${fmt(s.winGoal)}** wins${sub.xpGiven ? ` (+${fmt(sub.xpGiven)} XP)` : ''}.`
      : `❌ <@${sub.userId}>, your win submission was rejected. **Reason:** ${sub.reason}`;
    await channel.send({
      content: text,
      reply: sub.publicMsgId ? { messageReference: sub.publicMsgId, failIfNotExists: false } : undefined,
      allowedMentions: { users: [sub.userId], repliedUser: false },
    }).catch(() => {});
  }
}

/** Mark a pending submission as reviewed. Returns null if someone else already reviewed it. */
function claimSubmission(i, status, reason) {
  const sub = db.getGuild(i.guild.id).submissions[i.message.id];
  if (!sub || sub.status !== 'pending') return null;
  sub.status = status;
  sub.reason = reason;
  sub.reviewerId = i.user.id;
  sub.reviewerName = i.member?.displayName ?? i.user.username;
  sub.reviewedAt = Date.now();
  db.save();
  return sub;
}

// ---------------------------------------------------------------- XP sources

// Chat
client.on(Events.MessageCreate, async (msg) => {
  if (!msg.guild || msg.author.bot) return;
  const s = db.getGuild(msg.guild.id).settings;
  if (s.chatXpMax <= 0 || s.noXpChannels.includes(msg.channelId)) return;
  if (onCooldown(chatCooldowns, `${msg.guild.id}:${msg.author.id}`, s.chatCooldown)) return;
  const min = Math.min(s.chatXpMin, s.chatXpMax);
  const max = Math.max(s.chatXpMin, s.chatXpMax);
  const amount = boosted(msg.guild.id, msg.author.id, min + Math.floor(Math.random() * (max - min + 1)));
  await changeXp(msg.guild, msg.author.id, (xp) => xp + amount, msg.channel).catch(console.error);
});

// Reactions (the person who reacts earns XP)
client.on(Events.MessageReactionAdd, async (reaction, user) => {
  if (user.bot) return;
  const guild = client.guilds.cache.get(reaction.message.guildId);
  if (!guild) return;
  const s = db.getGuild(guild.id).settings;
  if (s.reactXp <= 0 || s.noXpChannels.includes(reaction.message.channelId)) return;
  if (onCooldown(reactCooldowns, `${guild.id}:${user.id}`, s.reactCooldown)) return;
  const amount = boosted(guild.id, user.id, s.reactXp);
  await changeXp(guild, user.id, (xp) => xp + amount, reaction.message.channel).catch(console.error);
});

// Voice: every minute, everyone actively in a VC earns XP
setInterval(async () => {
  for (const guild of client.guilds.cache.values()) {
    const s = db.getGuild(guild.id).settings;
    if (s.voiceXp <= 0) continue;
    for (const channel of guild.channels.cache.values()) {
      if (!channel.isVoiceBased() || channel.id === guild.afkChannelId) continue;
      if (s.noXpChannels.includes(channel.id)) continue;
      const humans = channel.members.filter((m) => !m.user.bot);
      for (const member of humans.values()) {
        const amount = boosted(guild.id, member.id, s.voiceXp);
        await changeXp(guild, member.id, (xp) => xp + amount, channel).catch(console.error);
      }
    }
  }
}, 60_000);

// ---------------------------------------------------------------- Leaderboard

/** Name + avatar for a leaderboard row (works for members who left, too). */
async function resolveUser(guild, id) {
  const member = guild.members.cache.get(id) ?? (await guild.members.fetch(id).catch(() => null));
  const opts = { extension: 'png', size: 128, forceStatic: true };
  if (member) return { name: member.displayName, username: member.user.username, avatarURL: member.displayAvatarURL(opts) };
  const user = await client.users.fetch(id).catch(() => null);
  if (user) return { name: user.displayName, username: user.username, avatarURL: user.displayAvatarURL(opts) };
  return { name: 'Unknown user', username: id, avatarURL: null };
}

/** Builds the leaderboard message: an image when possible, a text embed if drawing fails. */
async function buildLeaderboard(guild, page, type = 'xp') {
  if (type !== 'wins') type = 'xp';
  const users = sortedUsers(guild.id, type);
  const totalPages = Math.max(1, Math.ceil(users.length / PAGE_SIZE));
  page = Math.min(Math.max(1, page || 1), totalPages);
  const start = (page - 1) * PAGE_SIZE;
  const pageUsers = users.slice(start, start + PAGE_SIZE);

  const btn = (id, label, disabled, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
  const row = new ActionRowBuilder().addComponents(
    btn(`lb:${type}:1:first`, '⏮', page === 1),
    btn(`lb:${type}:${page - 1}:prev`, '◀', page === 1),
    btn(`lbjump:${type}:${totalPages}`, `Page ${page}/${totalPages}`, totalPages === 1, ButtonStyle.Primary),
    btn(`lb:${type}:${page + 1}:next`, '▶', page === totalPages),
    btn(`lb:${type}:${totalPages}:last`, '⏭', page === totalPages),
  );

  try {
    const rows = await Promise.all(pageUsers.map(async ([id, u], idx) => ({
      pos: start + idx + 1,
      ...(await resolveUser(guild, id)),
      ...progress(u.xp),
      xp: u.xp,
      wins: u.wins ?? 0,
    })));
    const png = await renderLeaderboard({
      type,
      guildName: guild.name,
      iconURL: guild.iconURL({ extension: 'png', size: 128, forceStatic: true }),
      page,
      totalPages,
      totalMembers: users.length,
      winGoal: db.getGuild(guild.id).settings.winGoal,
      rows,
    });
    return { embeds: [], files: [{ attachment: png, name: 'leaderboard.png' }], attachments: [], components: [row] };
  } catch (err) {
    console.error('Leaderboard image failed, falling back to embed:', err);
  }

  const medals = ['🥇', '🥈', '🥉'];
  const lines = pageUsers.map(([id, u], i) => {
    const pos = start + i + 1;
    const badge = medals[pos - 1] ?? `**#${pos}**`;
    return type === 'wins'
      ? `${badge} <@${id}> — **${fmt(u.wins)}** win${u.wins === 1 ? '' : 's'}`
      : `${badge} <@${id}> — Level **${levelFromXp(u.xp)}** · ${fmt(u.xp)} XP`;
  });

  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(type === 'wins' ? `🎮 ${guild.name} — Custom Game Wins` : `🏆 ${guild.name} Leaderboard`)
    .setDescription(lines.join('\n') || (type === 'wins' ? 'No approved wins yet.' : 'No one has earned XP yet.'))
    .setFooter({ text: `Page ${page}/${totalPages} · ${fmt(users.length)} ranked members` });
  return { embeds: [embed], files: [], attachments: [], components: [row], allowedMentions: { parse: [] } };
}

// ---------------------------------------------------------------- Commands

async function handleCommand(i) {
  const s = db.getGuild(i.guild.id).settings;
  const sub = i.options.getSubcommand(false);

  switch (i.commandName) {
    case 'rank': {
      const user = i.options.getUser('user') ?? i.user;
      const { xp, wins } = db.getUser(i.guild.id, user.id);
      const { level, into, needed } = progress(xp);
      const pos = sortedUsers(i.guild.id).findIndex(([id]) => id === user.id) + 1;

      // Animated rank card (GIF)
      await i.deferReply();
      try {
        const member = i.options.getMember('user') ?? (user.id === i.user.id ? i.member : null);
        const gif = await renderRankCard({
          name: member?.displayName ?? user.displayName,
          username: user.username,
          avatarURL: (member ?? user).displayAvatarURL({ extension: 'png', size: 256, forceStatic: true }),
          level, rank: pos, into, needed, xp, wins, winGoal: s.winGoal,
          boost: (() => { const b = activeBoost(i.guild.id, user.id); return b ? fmtMult(b.multiplier) : null; })(),
        });
        return await i.editReply({ files: [{ attachment: gif, name: 'rank.gif' }] });
      } catch (err) {
        console.error('Rank card failed, falling back to embed:', err);
      }

      const filled = Math.round((into / needed) * 20);
      const embed = new EmbedBuilder()
        .setColor(COLOR)
        .setAuthor({ name: user.username, iconURL: user.displayAvatarURL() })
        .addFields(
          { name: 'Rank', value: pos ? `#${fmt(pos)}` : 'Unranked', inline: true },
          { name: 'Level', value: fmt(level), inline: true },
          { name: 'Total XP', value: fmt(xp), inline: true },
          { name: `Progress to Level ${fmt(level + 1)}`, value: `\`${'█'.repeat(filled)}${'░'.repeat(20 - filled)}\` ${fmt(into)} / ${fmt(needed)}` },
          { name: '🎮 Custom Game wins', value: `${fmt(wins)} / ${fmt(s.winGoal)}${wins >= s.winGoal ? ' ✅' : ''}` },
        );
      return i.editReply({ embeds: [embed] });
    }

    case 'leaderboard':
      await i.deferReply();
      return i.editReply(await buildLeaderboard(i.guild, i.options.getInteger('page') ?? 1, i.options.getString('type') ?? 'xp'));

    case 'submit': {
      const shot = i.options.getAttachment('screenshot');
      if (!shot.contentType?.startsWith('image/')) {
        return i.reply({ content: 'Please upload an **image** of your victory screen.', flags: EPHEMERAL });
      }
      const review = s.winReviewChannel && i.guild.channels.cache.get(s.winReviewChannel);
      if (!review?.isSendable()) {
        return i.reply({ content: 'Win submissions aren\'t set up yet — a mod needs to run `/config games review_channel:`.', flags: EPHEMERAL });
      }
      await i.deferReply({ flags: EPHEMERAL });

      // Download once, upload to both cards
      const res = await fetch(shot.url);
      if (!res.ok) return i.editReply('❌ Couldn\'t read your screenshot. Please try again.');
      const image = Buffer.from(await res.arrayBuffer());
      const ext = (path.extname(shot.name) || '.png').toLowerCase().replace(/[^.a-z0-9]/g, '');

      const sub = {
        userId: i.user.id,
        name: i.member?.displayName ?? i.user.displayName,
        avatarURL: (i.member ?? i.user).displayAvatarURL({ size: 128 }),
        channelId: i.channelId,
        publicMsgId: null,
        submittedAt: Date.now(),
        day: dayIn(s.timezone),
        timezone: s.timezone,
        note: i.options.getString('note'),
        fileName: `screenshot${ext}`,
        winsBefore: db.getUser(i.guild.id, i.user.id).wins,
        status: 'pending',
      };

      // Public copy in this channel
      if (i.channel?.isSendable() && i.channelId !== review.id) {
        const publicMsg = await i.channel.send({
          embeds: [submissionEmbed(sub, 'public', s)],
          files: [{ attachment: image, name: sub.fileName }],
          allowedMentions: { parse: [] },
        }).catch(() => null);
        sub.publicMsgId = publicMsg?.id ?? null;
      }

      // Mod copy with buttons
      const reviewMsg = await review.send({
        embeds: [submissionEmbed(sub, 'mod', s)],
        components: [reviewButtons(sub)],
        files: [{ attachment: image, name: sub.fileName }],
        allowedMentions: { parse: [] },
      });
      db.getGuild(i.guild.id).submissions[reviewMsg.id] = sub;
      db.save();

      return i.editReply(`✅ Submitted for **${sub.day}**! A mod will review it soon.\n-# Only games played **today** count toward your ${s.winGoal} wins.`);
    }

    case 'wins': {
      const user = i.options.getUser('user');
      if (user.bot) return i.reply({ content: 'Bots can\'t have wins.', flags: EPHEMERAL });
      const amount = i.options.getInteger('amount') ?? 0;
      const update = { add: (w) => w + amount, remove: (w) => w - amount, set: () => amount, reset: () => 0 }[sub];
      await i.deferReply();
      const wins = await changeWins(i.guild, user.id, update, i.channel);
      return i.editReply({ content: `✅ ${user} now has **${fmt(wins)} / ${fmt(s.winGoal)}** Custom Game wins.`, allowedMentions: { parse: [] } });
    }

    case 'xp': {
      const user = i.options.getUser('user');
      if (user.bot) return i.reply({ content: 'Bots can\'t have XP.', flags: EPHEMERAL });
      const amount = i.options.getInteger('amount') ?? 0;
      const update = { add: (x) => x + amount, remove: (x) => x - amount, set: () => amount, reset: () => 0 }[sub];
      await i.deferReply();
      await changeXp(i.guild, user.id, update, i.channel);
      const xp = db.getUser(i.guild.id, user.id).xp;
      return i.editReply({ content: `✅ ${user} now has **${fmt(xp)} XP** (Level **${levelFromXp(xp)}**).`, allowedMentions: { parse: [] } });
    }

    case 'reset':
      return handleReset(i);

    case 'boost': {
      if (sub === 'list') {
        const boosts = Object.keys(db.getGuild(i.guild.id).users)
          .map((id) => [id, activeBoost(i.guild.id, id)])
          .filter(([, b]) => b)
          .sort((a, b) => b[1].multiplier - a[1].multiplier);
        const list = boosts.map(([id, b]) =>
          `🚀 <@${id}> — **${fmtMult(b.multiplier)}** · ${b.expiresAt ? `ends <t:${Math.floor(b.expiresAt / 1000)}:R>` : '♾️ permanent'}` +
          (b.reason ? `\n-# ${b.reason}` : '')).join('\n');
        return i.reply({
          embeds: [new EmbedBuilder().setColor(0xf59e0b).setTitle('🚀  Active EXP Boosts')
            .setDescription(list.slice(0, 4000) || '*Nobody has a boost right now.*\nGive one with `/boost give`.')
            .setFooter({ text: 'Boosts apply to EXP from chat, voice and reactions' })],
          allowedMentions: { parse: [] },
        });
      }

      const user = i.options.getUser('user');
      if (user.bot) return i.reply({ content: 'Bots can\'t have EXP.', flags: EPHEMERAL });

      if (sub === 'remove') {
        const u = db.getUser(i.guild.id, user.id);
        if (!activeBoost(i.guild.id, user.id)) return i.reply({ content: `${user} doesn't have a boost.`, flags: EPHEMERAL, allowedMentions: { parse: [] } });
        delete u.boost;
        db.save();
        return i.reply({ content: `🛑 Removed ${user}'s EXP boost.`, allowedMentions: { parse: [] } });
      }

      // give
      const multiplier = i.options.getNumber('multiplier');
      const durationText = i.options.getString('duration');
      let expiresAt = null;
      if (durationText) {
        const ms = parseDuration(durationText);
        if (!ms) return i.reply({ content: 'Invalid duration. Use something like `30m`, `12h`, `3d` or `1w`.', flags: EPHEMERAL });
        expiresAt = Date.now() + ms;
      }
      const reason = i.options.getString('reason');
      db.getUser(i.guild.id, user.id).boost = { multiplier, expiresAt, reason, by: i.user.id };
      db.save();

      const embed = new EmbedBuilder()
        .setColor(0xf59e0b)
        .setAuthor({ name: user.displayName, iconURL: user.displayAvatarURL() })
        .setTitle(`🚀  ${fmtMult(multiplier)} EXP Boost activated!`)
        .setDescription(`${user} now earns **${fmtMult(multiplier)} EXP** from chat, voice and reactions.`)
        .addFields(
          { name: '⏳ Duration', value: expiresAt ? `Ends <t:${Math.floor(expiresAt / 1000)}:R>\n<t:${Math.floor(expiresAt / 1000)}:f>` : '♾️ Permanent', inline: true },
          { name: '🎁 Given by', value: `${i.user}`, inline: true },
        );
      if (reason) embed.addFields({ name: '📝 Reason', value: reason });
      return i.reply({ content: `${user}`, embeds: [embed], allowedMentions: { users: [user.id] } });
    }

    case 'setlevel': {
      const user = i.options.getUser('user');
      if (user.bot) return i.reply({ content: 'Bots can\'t have XP.', flags: EPHEMERAL });
      const level = i.options.getInteger('level');
      await i.deferReply();
      await changeXp(i.guild, user.id, () => totalXpForLevel(level), i.channel);
      return i.editReply({ content: `✅ ${user} is now **Level ${fmt(level)}**.`, allowedMentions: { parse: [] } });
    }

    case 'levelrole': {
      if (sub === 'add') {
        const level = i.options.getInteger('level');
        const role = i.options.getRole('role');
        if (role.managed || role.id === i.guild.id) return i.reply({ content: 'That role can\'t be assigned.', flags: EPHEMERAL });
        if (!role.editable) {
          return i.reply({ content: `I can't give ${role} — move my bot role **above** it in Server Settings → Roles, and make sure I have **Manage Roles**.`, flags: EPHEMERAL });
        }
        s.levelRoles[level] = role.id;
        db.save();
        await i.deferReply();
        const count = await syncAll(i.guild);
        return i.editReply({ content: `✅ Members reaching **Level ${level}** now get ${role}. Synced ${count} members.`, allowedMentions: { parse: [] } });
      }
      if (sub === 'remove') {
        const level = i.options.getInteger('level');
        if (!s.levelRoles[level]) return i.reply({ content: `No role is set for Level ${level}.`, flags: EPHEMERAL });
        delete s.levelRoles[level];
        db.save();
        return i.reply({ content: `✅ Removed the role reward for Level ${level}. (Members who already have it keep it.)` });
      }
      if (sub === 'list') {
        const list = Object.entries(s.levelRoles).sort((a, b) => a[0] - b[0])
          .map(([lvl, id]) => `Level **${lvl}** → <@&${id}>`).join('\n');
        return i.reply({ embeds: [new EmbedBuilder().setColor(COLOR).setTitle('Level roles')
          .setDescription(list || 'None yet. Add one with `/levelrole add`.')
          .setFooter({ text: s.stackRoles ? 'Members keep all earned roles' : 'Members keep only their highest role' })] });
      }
      if (sub === 'sync') {
        await i.deferReply();
        const count = await syncAll(i.guild);
        return i.editReply(`✅ Synced level roles for ${count} members.`);
      }
      break;
    }

    case 'config': {
      if (sub === 'chat') {
        s.chatXpMin = i.options.getInteger('min');
        s.chatXpMax = i.options.getInteger('max');
        s.chatCooldown = i.options.getInteger('cooldown') ?? s.chatCooldown;
      } else if (sub === 'voice') {
        s.voiceXp = i.options.getInteger('xp_per_minute');
      } else if (sub === 'react') {
        s.reactXp = i.options.getInteger('xp');
        s.reactCooldown = i.options.getInteger('cooldown') ?? s.reactCooldown;
      } else if (sub === 'levelup') {
        s.announce = i.options.getBoolean('enabled');
        s.levelUpChannel = i.options.getChannel('channel')?.id ?? null;
      } else if (sub === 'games') {
        const tz = i.options.getString('timezone');
        if (tz) {
          try { dayIn(tz); } catch {
            return i.reply({ content: `\`${tz}\` isn't a valid timezone. Example: \`Asia/Manila\`.`, flags: EPHEMERAL });
          }
        }
        const goalRole = i.options.getRole('goal_role');
        if (goalRole && !goalRole.editable) {
          return i.reply({ content: `I can't give ${goalRole} — move my bot role above it.`, flags: EPHEMERAL });
        }
        s.timezone = tz ?? s.timezone;
        s.winReviewChannel = i.options.getChannel('review_channel')?.id ?? s.winReviewChannel;
        s.winGoal = i.options.getInteger('goal') ?? s.winGoal;
        s.winGoalRole = goalRole?.id ?? s.winGoalRole;
        s.modRole = i.options.getRole('mod_role')?.id ?? s.modRole;
      } else if (sub === 'stackroles') {
        s.stackRoles = i.options.getBoolean('enabled');
      } else if (sub === 'noxp') {
        const id = i.options.getChannel('channel').id;
        const idx = s.noXpChannels.indexOf(id);
        if (idx === -1) s.noXpChannels.push(id);
        else s.noXpChannels.splice(idx, 1);
      }
      if (sub !== 'view') db.save();

      return i.reply({ embeds: [configEmbed(i.guild, s, sub !== 'view')], allowedMentions: { parse: [] } });
    }
  }
}

// ---------------------------------------------------------------- /reset

const RESET_LABELS = {
  all: 'Everything (EXP, levels, wins & pending submissions)',
  xp: 'EXP & levels',
  wins: 'Custom Game wins',
  settings: 'Settings',
};

async function handleReset(i) {
  const what = i.options.getString('what');
  const target = i.options.getUser('user');
  const removeRoles = i.options.getBoolean('remove_roles') ?? true;
  const g = db.getGuild(i.guild.id);

  if (what === 'settings' && target) {
    return i.reply({ content: 'Settings are server-wide — run it without `user:`.', flags: EPHEMERAL });
  }

  // What's about to be wiped
  const users = target ? [[target.id, db.getUser(i.guild.id, target.id)]] : Object.entries(g.users);
  const xpCount = users.filter(([, u]) => u.xp > 0).length;
  const winCount = users.filter(([, u]) => u.wins > 0).length;
  const pendingCount = target ? 0 : Object.values(g.submissions).filter((x) => x.status === 'pending').length;
  const lines = [];
  if (what === 'all' || what === 'xp') lines.push(`📉 EXP & levels of **${fmt(xpCount)}** member${xpCount === 1 ? '' : 's'} → **0**`);
  if (what === 'all' || what === 'wins') lines.push(`🎮 Wins of **${fmt(winCount)}** member${winCount === 1 ? '' : 's'} → **0**`);
  if (what === 'all' && !target) lines.push(`📥 **${fmt(pendingCount)}** pending win submission${pendingCount === 1 ? '' : 's'} cleared`);
  if (what === 'settings') lines.push('⚙️ All `/config` settings and level roles → **defaults**');
  if (what !== 'settings') lines.push(removeRoles ? '🎭 Level / win-goal roles will be **removed**' : '🎭 Roles will be **kept**');

  const warning = new EmbedBuilder()
    .setColor(0xef4444)
    .setTitle(`⚠️  Reset ${RESET_LABELS[what]}?`)
    .setDescription(
      `**Who:** ${target ? `${target}` : 'the **whole server**'}\n\n${lines.join('\n')}\n\n` +
      '💾 A backup is saved automatically first.\n-# This expires in 60 seconds.',
    );
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('reset:yes').setLabel('Yes, reset').setEmoji('🗑️').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('reset:no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
  );
  await i.reply({ embeds: [warning], components: [buttons], allowedMentions: { parse: [] } });
  const msg = await i.fetchReply();

  let click;
  try {
    click = await msg.awaitMessageComponent({
      time: 60_000,
      filter: (b) => {
        if (b.user.id === i.user.id) return true;
        b.reply({ content: 'Only the person who ran `/reset` can confirm it.', flags: EPHEMERAL }).catch(() => {});
        return false;
      },
    });
  } catch {
    return i.editReply({ embeds: [warning.setColor(0x6b7280).setTitle('⌛  Reset expired — nothing was changed')], components: [] });
  }
  if (click.customId === 'reset:no') {
    return click.update({ embeds: [warning.setColor(0x6b7280).setTitle('↩️  Reset cancelled — nothing was changed')], components: [] });
  }

  await click.update({ embeds: [warning.setColor(0xf59e0b).setTitle('⏳  Resetting…')], components: [] });
  const backupName = db.backup(`before-reset-${what}`);

  if (what === 'settings') {
    db.resetSettings(i.guild.id);
  } else {
    for (const [userId, u] of users) {
      if (what === 'all' || what === 'xp') {
        if (removeRoles) await changeXp(i.guild, userId, () => 0, null); // level 0 → level roles removed
        else u.xp = 0;
      }
      if (what === 'all' || what === 'wins') {
        if (removeRoles) await changeWins(i.guild, userId, () => 0, null); // below goal → goal role removed
        else u.wins = 0;
      }
    }
    if (what === 'all' && !target) g.submissions = {};
  }
  db.writeNow();

  const done = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle(`✅  Reset complete — ${RESET_LABELS[what]}`)
    .setDescription(`**Who:** ${target ? `${target}` : 'the whole server'}\n\n${lines.join('\n')}`)
    .setFooter({ text: `Backup: data/backups/${backupName}` })
    .setTimestamp();
  return i.editReply({ embeds: [done], components: [], allowedMentions: { parse: [] } });
}

/** The /config settings panel. */
function configEmbed(guild, s, saved) {
  const on = (v) => (v ? '🟢' : '🔴');
  const section = (title) => ({ name: '​', value: `**${title}**\n${'▬'.repeat(22)}` });
  const cmd = (c) => `\`/config ${c}\``;

  // Things that still need setting up
  const todo = [];
  if (!s.winReviewChannel) todo.push(`• Set a win review channel → ${cmd('games review_channel:')}`);
  if (!s.announce) todo.push(`• Level-up messages are off → ${cmd('levelup enabled:True')}`);
  if (!Object.keys(s.levelRoles).length) todo.push('• No level roles yet → `/levelrole add`');

  const roles = Object.entries(s.levelRoles).sort((a, b) => a[0] - b[0]);
  const roleList = roles.length
    ? roles.slice(0, 6).map(([lvl, id]) => `\`Lv ${lvl}\` <@&${id}>`).join('\n') + (roles.length > 6 ? `\n+${roles.length - 6} more` : '')
    : '*None yet*';

  return new EmbedBuilder()
    .setColor(saved ? 0x22c55e : COLOR)
    .setAuthor({ name: `${guild.client.user.username} · Settings`, iconURL: guild.client.user.displayAvatarURL() })
    .setTitle(saved ? '✅  Settings saved' : '⚙️  Server Settings')
    .setThumbnail(guild.iconURL({ size: 128 }))
    .setDescription(
      (todo.length ? `**⚠️ Setup checklist**\n${todo.join('\n')}` : '✅ Everything is set up!') +
      `\n\n-# Change anything below with ${cmd('<section>')}`,
    )
    .addFields(
      section('✨ EXP SOURCES'),
      { name: '💬 Chat', value: `${on(s.chatXpMax > 0)} \`${s.chatXpMin}–${s.chatXpMax} XP\` / msg\n⏱️ \`${s.chatCooldown}s\` cooldown\n${cmd('chat')}`, inline: true },
      { name: '🎙️ Voice', value: `${on(s.voiceXp > 0)} \`${s.voiceXp} XP\` / min\n👤 Alone & deafened OK\n${cmd('voice')}`, inline: true },
      { name: '⭐ Reactions', value: `${on(s.reactXp > 0)} \`${s.reactXp} XP\` / react\n⏱️ \`${s.reactCooldown}s\` cooldown\n${cmd('react')}`, inline: true },

      section('🏅 LEVELING'),
      {
        name: '📢 Level-ups',
        value: `${on(s.announce)} ${!s.announce ? 'Off' : s.levelUpChannel ? `<#${s.levelUpChannel}>` : 'Where EXP is earned'}\n${cmd('levelup')}`,
        inline: true,
      },
      { name: `🎭 Level roles · ${s.stackRoles ? 'stack' : 'highest only'}`, value: roleList, inline: true },
      { name: '🚫 No-EXP channels', value: s.noXpChannels.map((c) => `<#${c}>`).join('\n') || '*None*', inline: true },

      section('🎮 CUSTOM GAMES'),
      { name: '📥 Review channel', value: s.winReviewChannel ? `<#${s.winReviewChannel}>` : '⚠️ *Not set*', inline: true },
      { name: '🏆 Win goal', value: `\`${s.winGoal} wins\`${s.winGoalRole ? `\n→ <@&${s.winGoalRole}>` : '\n*No reward role*'}`, inline: true },
      { name: '🛡️ Approvers', value: `Manage Server${s.modRole ? `\n+ <@&${s.modRole}>` : ''}`, inline: true },
      { name: '🕒 Same-day timezone', value: `\`${s.timezone}\`\nToday: **${dayIn(s.timezone)}**\n${cmd('games')}` },
    )
    .setFooter({ text: 'Only members with Manage Server can change these' })
    .setTimestamp();
}

async function syncAll(guild) {
  let count = 0;
  for (const [userId, u] of Object.entries(db.getGuild(guild.id).users)) {
    await syncRoles(guild, userId, levelFromXp(u.xp));
    count++;
  }
  return count;
}

// ---------------------------------------------------------------- Buttons & modals

async function handleComponent(i) {
  // Leaderboard page buttons
  if (i.isButton() && i.customId.startsWith('lb:')) {
    const [, type, page] = i.customId.split(':');
    await i.deferUpdate();
    return i.editReply(await buildLeaderboard(i.guild, Number(page), type));
  }

  // "Page X/Y" button → ask which page to jump to
  if (i.isButton() && i.customId.startsWith('lbjump:')) {
    const [, type, total] = i.customId.split(':');
    const modal = new ModalBuilder().setCustomId(`lbmodal:${type}`).setTitle('Go to page').addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('page').setLabel(`Page number (1–${total})`)
          .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(9),
      ),
    );
    return i.showModal(modal);
  }

  if (i.isModalSubmit() && i.customId.startsWith('lbmodal:')) {
    const page = parseInt(i.fields.getTextInputValue('page'), 10);
    if (!Number.isFinite(page)) return i.reply({ content: 'Please enter a number.', flags: EPHEMERAL });
    await i.deferUpdate();
    return i.editReply(await buildLeaderboard(i.guild, page, i.customId.split(':')[1]));
  }

  // Win submission: Approve / Reject buttons
  if (i.isButton() && i.customId.startsWith('win:')) {
    if (!isMod(i)) return i.reply({ content: '🛡️ Only mods can review wins.', flags: EPHEMERAL });
    const s = db.getGuild(i.guild.id).settings;
    const pending = db.getGuild(i.guild.id).submissions[i.message.id];
    if (!pending) {
      return i.reply({ content: 'This submission is no longer active (it was cleared by a reset or is from an older version). Use `/wins add` to count it manually.', flags: EPHEMERAL });
    }
    if (pending.status !== 'pending') return i.reply({ content: 'This submission was already reviewed.', flags: EPHEMERAL });

    if (i.customId === 'win:reject') {
      const modal = new ModalBuilder().setCustomId('winrej').setTitle('Reject win').addComponents(
        new ActionRowBuilder().addComponents(
          new TextInputBuilder().setCustomId('reason').setLabel('Reason (the player will see this)')
            .setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(300)
            .setPlaceholder('e.g. Not a win screen / wrong game mode / can\'t see the result'),
        ),
      );
      return i.showModal(modal);
    }

    if (i.customId === 'win:late') {
      const sub = claimSubmission(i, 'rejected', LATE_REASON);
      if (!sub) return i.reply({ content: 'This submission was already reviewed.', flags: EPHEMERAL });
      await i.deferUpdate();
      return finishReview(i, sub, s);
    }

    if (i.customId === 'win:approve') {
      const sub = claimSubmission(i, 'approved'); // claimed before any await → no double approvals
      if (!sub) return i.reply({ content: 'This submission was already reviewed.', flags: EPHEMERAL });
      await i.deferUpdate();
      const channel = i.guild.channels.cache.get(sub.channelId);
      sub.winsAfter = await changeWins(i.guild, sub.userId, (w) => w + 1, channel);
      return finishReview(i, sub, s);
    }
    return;
  }

  if (i.isModalSubmit() && i.customId === 'winrej') {
    if (!isMod(i)) return i.reply({ content: '🛡️ Only mods can review wins.', flags: EPHEMERAL });
    const reason = i.fields.getTextInputValue('reason').trim() || 'No reason given.';
    const sub = claimSubmission(i, 'rejected', reason);
    if (!sub) return i.reply({ content: 'This submission was already reviewed.', flags: EPHEMERAL });
    await i.deferUpdate();
    return finishReview(i, sub, db.getGuild(i.guild.id).settings);
  }
}

client.on(Events.InteractionCreate, async (i) => {
  if (!i.inGuild()) return;
  try {
    if (i.isChatInputCommand()) await handleCommand(i);
    else await handleComponent(i);
  } catch (err) {
    console.error(err);
    const msg = { content: '❌ Something went wrong.', flags: EPHEMERAL };
    if (i.deferred || i.replied) await i.followUp(msg).catch(() => {});
    else if (i.isRepliable()) await i.reply(msg).catch(() => {});
  }
});

// ---------------------------------------------------------------- Startup

async function registerCommands(guild) {
  try {
    await guild.commands.set(commands);
  } catch (err) {
    console.error(`Could not register commands in ${guild.name}:`, err.message);
  }
}

client.once(Events.ClientReady, async (c) => {
  console.log(`Logged in as ${c.user.tag} — in ${c.guilds.cache.size} server(s)`);
  for (const guild of c.guilds.cache.values()) await registerCommands(guild);
});
client.on(Events.GuildCreate, registerCommands);

function shutdown() {
  db.writeNow();
  client.destroy();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

if (!process.env.DISCORD_TOKEN) {
  console.error('Missing DISCORD_TOKEN. Copy .env.example to .env and paste your bot token.');
  process.exit(1);
}
client.login(process.env.DISCORD_TOKEN);
