// Simple JSON-file storage. Writes are debounced and atomic (write temp file, then rename).
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'db.json');

const DEFAULT_SETTINGS = {
  chatXpMin: 15,
  chatXpMax: 25,
  chatCooldown: 60, // seconds between XP-earning messages
  voiceXp: 10, // XP per minute in voice
  reactXp: 5, // XP for adding a reaction
  reactCooldown: 30, // seconds between XP-earning reactions
  announce: true, // send level-up messages
  levelUpChannel: null, // null = announce where the XP was earned
  stackRoles: true, // true = keep all earned level roles, false = only the highest
  levelRoles: {}, // { "<level>": "<roleId>" }
  noXpChannels: [], // channel IDs where no XP is earned

  // Custom Games wins
  modRole: null, // role allowed to approve wins (Manage Server always can)
  winReviewChannel: null, // where submitted screenshots go for review
  winGoal: 20, // wins needed for the goal
  winGoalRole: null, // role given when the goal is reached
  timezone: 'Asia/Manila', // decides what counts as "the same day"
};

let data = { guilds: {} };
let saveTimer = null;

function load() {
  try {
    data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err; // don't silently wipe a corrupt file
    data = { guilds: {} };
  }
}

function writeNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, FILE);
}

/** Save a copy of all data to data/backups/ before something destructive. Returns the file name. */
function backup(label) {
  const dir = path.join(DATA_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const name = `db-${new Date().toISOString().replace(/[:.]/g, '-')}-${label}.json`;
  fs.writeFileSync(path.join(dir, name), JSON.stringify(data));
  return name;
}

function resetSettings(guildId) {
  getGuild(guildId).settings = {};
  getGuild(guildId); // refills defaults
  save();
}

function save() {
  if (!saveTimer) saveTimer = setTimeout(writeNow, 2000);
}

function getGuild(guildId) {
  const g = (data.guilds[guildId] ??= { settings: {}, users: {} });
  g.submissions ??= {}; // review message ID -> win submission
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    if (!(key in g.settings)) g.settings[key] = structuredClone(value);
  }
  return g;
}

function getUser(guildId, userId) {
  const user = (getGuild(guildId).users[userId] ??= { xp: 0 });
  user.wins ??= 0;
  return user;
}

load();

module.exports = { getGuild, getUser, save, writeNow, backup, resetSettings };
