const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');

const admin = PermissionFlagsBits.ManageGuild;
const MAX_AMOUNT = 1_000_000_000_000;

const commands = [
  new SlashCommandBuilder()
    .setName('rank')
    .setDescription('Show your level and XP (or someone else\'s)')
    .addUserOption((o) => o.setName('user').setDescription('Whose rank to show')),

  new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('Show the server leaderboard')
    .addStringOption((o) => o.setName('type').setDescription('What to rank by (default: XP)')
      .addChoices({ name: 'XP / Level', value: 'xp' }, { name: 'Custom Game wins', value: 'wins' }))
    .addIntegerOption((o) => o.setName('page').setDescription('Page to open').setMinValue(1)),

  new SlashCommandBuilder()
    .setName('submit')
    .setDescription('Submit a Custom Game victory screenshot (same day only!)')
    .addAttachmentOption((o) => o.setName('screenshot').setDescription('Screenshot of your victory').setRequired(true))
    .addStringOption((o) => o.setName('note').setDescription('Optional note for the mods').setMaxLength(200)),

  new SlashCommandBuilder()
    .setName('wins')
    .setDescription('Modify a member\'s Custom Game wins')
    .setDefaultMemberPermissions(admin)
    .addSubcommand((s) =>
      s.setName('add').setDescription('Add wins')
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('Wins to add').setRequired(true).setMinValue(1).setMaxValue(10000)))
    .addSubcommand((s) =>
      s.setName('remove').setDescription('Remove wins')
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('Wins to remove').setRequired(true).setMinValue(1).setMaxValue(10000)))
    .addSubcommand((s) =>
      s.setName('set').setDescription('Set wins to an exact number')
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('New win total').setRequired(true).setMinValue(0).setMaxValue(10000)))
    .addSubcommand((s) =>
      s.setName('reset').setDescription('Reset wins to 0')
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true))),

  new SlashCommandBuilder()
    .setName('xp')
    .setDescription('Modify a member\'s XP')
    .setDefaultMemberPermissions(admin)
    .addSubcommand((s) =>
      s.setName('add').setDescription('Give XP')
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('XP to add').setRequired(true).setMinValue(1).setMaxValue(MAX_AMOUNT)))
    .addSubcommand((s) =>
      s.setName('remove').setDescription('Take away XP')
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('XP to remove').setRequired(true).setMinValue(1).setMaxValue(MAX_AMOUNT)))
    .addSubcommand((s) =>
      s.setName('set').setDescription('Set XP to an exact amount')
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true))
        .addIntegerOption((o) => o.setName('amount').setDescription('New XP total').setRequired(true).setMinValue(0).setMaxValue(MAX_AMOUNT)))
    .addSubcommand((s) =>
      s.setName('reset').setDescription('Reset XP to 0')
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true))),

  new SlashCommandBuilder()
    .setName('reset')
    .setDescription('Reset EXP, wins, or settings — for the whole server or one member (asks to confirm)')
    .setDefaultMemberPermissions(admin)
    .addStringOption((o) => o.setName('what').setDescription('What to reset').setRequired(true).addChoices(
      { name: 'Everything (EXP + levels + wins + pending submissions)', value: 'all' },
      { name: 'EXP & levels only', value: 'xp' },
      { name: 'Custom Game wins only', value: 'wins' },
      { name: 'Settings back to default', value: 'settings' },
    ))
    .addUserOption((o) => o.setName('user').setDescription('Only reset this member (leave empty = whole server)'))
    .addBooleanOption((o) => o.setName('remove_roles').setDescription('Also take away level / win-goal roles (default: yes)')),

  new SlashCommandBuilder()
    .setName('boost')
    .setDescription('EXP boosts for specific members')
    .setDefaultMemberPermissions(admin)
    .addSubcommand((s) =>
      s.setName('give').setDescription('Give a member an EXP multiplier')
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true))
        .addNumberOption((o) => o.setName('multiplier').setDescription('e.g. 1.5, 2, 3').setRequired(true).setMinValue(1.1).setMaxValue(10))
        .addStringOption((o) => o.setName('duration').setDescription('e.g. 30m, 12h, 3d, 1w (leave empty = permanent)').setMaxLength(10))
        .addStringOption((o) => o.setName('reason').setDescription('Optional, e.g. "Event winner"').setMaxLength(100)))
    .addSubcommand((s) =>
      s.setName('remove').setDescription('Remove a member\'s EXP boost')
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Show everyone with an active boost')),

  new SlashCommandBuilder()
    .setName('setlevel')
    .setDescription('Set a member to a specific level')
    .setDefaultMemberPermissions(admin)
    .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true))
    .addIntegerOption((o) => o.setName('level').setDescription('Level').setRequired(true).setMinValue(0).setMaxValue(10000)),

  new SlashCommandBuilder()
    .setName('levelrole')
    .setDescription('Roles given automatically at certain levels')
    .setDefaultMemberPermissions(admin)
    .addSubcommand((s) =>
      s.setName('add').setDescription('Give a role when members reach a level')
        .addIntegerOption((o) => o.setName('level').setDescription('Level').setRequired(true).setMinValue(1))
        .addRoleOption((o) => o.setName('role').setDescription('Role to give').setRequired(true)))
    .addSubcommand((s) =>
      s.setName('remove').setDescription('Remove the role reward for a level')
        .addIntegerOption((o) => o.setName('level').setDescription('Level').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('list').setDescription('List level roles'))
    .addSubcommand((s) => s.setName('sync').setDescription('Re-apply level roles to everyone with XP')),

  new SlashCommandBuilder()
    .setName('config')
    .setDescription('Leveling settings')
    .setDefaultMemberPermissions(admin)
    .addSubcommand((s) => s.setName('view').setDescription('Show current settings'))
    .addSubcommand((s) =>
      s.setName('chat').setDescription('XP from chatting')
        .addIntegerOption((o) => o.setName('min').setDescription('Min XP per message').setRequired(true).setMinValue(0))
        .addIntegerOption((o) => o.setName('max').setDescription('Max XP per message').setRequired(true).setMinValue(0))
        .addIntegerOption((o) => o.setName('cooldown').setDescription('Seconds between XP-earning messages').setMinValue(0)))
    .addSubcommand((s) =>
      s.setName('voice').setDescription('XP from voice channels')
        .addIntegerOption((o) => o.setName('xp_per_minute').setDescription('XP per minute (0 = off)').setRequired(true).setMinValue(0)))
    .addSubcommand((s) =>
      s.setName('react').setDescription('XP from adding reactions')
        .addIntegerOption((o) => o.setName('xp').setDescription('XP per reaction (0 = off)').setRequired(true).setMinValue(0))
        .addIntegerOption((o) => o.setName('cooldown').setDescription('Seconds between XP-earning reactions').setMinValue(0)))
    .addSubcommand((s) =>
      s.setName('levelup').setDescription('Level-up announcements')
        .addBooleanOption((o) => o.setName('enabled').setDescription('Send level-up messages').setRequired(true))
        .addChannelOption((o) => o.setName('channel').setDescription('Fixed channel (leave empty = where XP was earned)')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand((s) =>
      s.setName('stackroles').setDescription('Keep all level roles, or only the highest one')
        .addBooleanOption((o) => o.setName('enabled').setDescription('true = keep all, false = only highest').setRequired(true)))
    .addSubcommand((s) =>
      s.setName('games').setDescription('Custom Games win settings (leave options empty to keep them)')
        .addChannelOption((o) => o.setName('review_channel').setDescription('Where screenshots go for mods to approve')
          .addChannelTypes(ChannelType.GuildText))
        .addIntegerOption((o) => o.setName('goal').setDescription('Wins needed for the goal (e.g. 20)').setMinValue(1))
        .addRoleOption((o) => o.setName('goal_role').setDescription('Role given when the goal is reached'))
        .addRoleOption((o) => o.setName('mod_role').setDescription('Role allowed to approve/reject wins'))
        .addStringOption((o) => o.setName('timezone').setDescription('For the same-day rule, e.g. Asia/Manila')))
    .addSubcommand((s) =>
      s.setName('noxp').setDescription('Turn XP off/on in a channel (toggle)')
        .addChannelOption((o) => o.setName('channel').setDescription('Channel').setRequired(true))),
];

module.exports = commands.map((c) => c.toJSON());
