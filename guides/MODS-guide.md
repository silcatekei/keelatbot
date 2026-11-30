## 🛡️ Mod Guide: Leveling & Wins Bot (1/4): First-Time Setup

Only members with **Manage Server** (or the mod role set below) can use mod commands. Do this once:

**1. Role order:** go to **Server Settings → Roles** and drag the bot's role **above** every level role and the 20-win role. If you skip this, the bot can't give roles.

**2. Custom Games setup**
`/config games review_channel:#win-review goal:20 goal_role:@20-Wins mod_role:@Mods`
• `review_channel`: a **mod-only** channel where screenshots arrive
• `mod_role`: lets this role approve and reject wins
• Optional: `timezone:` (default Asia/Manila)

**3. Level-up messages in one channel**
`/config levelup enabled:True channel:#level-ups`

**4. Level roles** *(repeat for each one)*
`/levelrole add level:10 role:@Level 10`
`/levelrole list` shows them all. `/config stackroles` sets whether members keep all their level roles or only the highest one.

**5. Check everything:** `/config view`
The ⚠️ **Setup checklist** at the top tells you if something's missing.

───── ✂️ MESSAGE 2 ─────

## 🛡️ Mod Guide (2/4): Reviewing Win Screenshots

When a player uses `/submit`, a card with their screenshot appears in the **review channel**. Each card has three buttons:

✅ **Approve:** +1 win. The player gets pinged.
❌ **Reject:** type a reason. The player sees it.
⏰ **Late submission:** one-click reject with the same-day rule as the reason.

**Before approving, check:**
☑️ It's clearly a **Victory** screen
☑️ The player was actually **in that game**
☑️ The game was played on the **Game day** shown on the card. The card shows the submission date in Manila time, but the bot **can't read the date inside the screenshot**, so that part is up to you.
☑️ It's **not a duplicate** of a win already submitted

After a review, the buttons change to **"Approved by …"** or **"Rejected by …"**, so everyone can see who handled it. Two mods can't approve the same win twice.

**Made a mistake?** Fix it by hand:
`/wins remove user:@player amount:1`, or `/wins add user:@player amount:1`

───── ✂️ MESSAGE 3 ─────

## 🛡️ Mod Guide (3/4): Managing EXP, Wins & Boosts

**📈 EXP & levels**
`/xp add | remove | set | reset user: amount:`: change someone's EXP
`/setlevel user: level:`: put someone at an exact level
`/levelrole sync`: re-apply level roles to everyone *(use after changing level roles)*

**🏆 Wins**
`/wins add | remove | set | reset user: amount:`

**🚀 EXP boosts**
`/boost give user: multiplier:2 duration:3d reason:Event winner`
• Duration: `30m`, `12h`, `3d` or `1w`. Leave it empty for a **permanent** boost.
• Boosts EXP from chat, voice and reactions. It does **not** boost `/xp add`.
`/boost remove user:` and `/boost list`

**⚙️ EXP rates** *(see them all with `/config view`)*
`/config chat min: max: cooldown:`
`/config voice xp_per_minute:` *(0 = off)*
`/config react xp: cooldown:` *(0 = off)*
`/config noxp channel:`: turns EXP **off or on** in a channel, e.g. spam or bot channels

───── ✂️ MESSAGE 4 ─────

## 🛡️ Mod Guide (4/4): Resets & Troubleshooting

**🗑️ Resetting** *(new season, fresh challenge, etc.)*
`/reset what:Everything`: EXP, levels, wins and pending submissions for the whole server
`/reset what:Custom Game wins`: restart the 20-win challenge only
`/reset what:EXP & levels only user:@someone`: reset one person
`/reset what:Settings back to default`: resets `/config` settings only
• Add `remove_roles:False` to let members **keep** their level and win roles
• You'll get a **confirm button**. Only you can press it, and it expires after 60 seconds.
• A **backup is saved automatically** first, so ask the bot owner if you need it restored

**🔧 Troubleshooting**
❓ **Commands don't show up:** press Ctrl+R in Discord and wait a minute
❓ **Bot is offline:** the bot program has to be running. Tell the bot owner.
❓ **Roles aren't given:** the bot's role must be **above** those roles (Setup step 1)
❓ **Level-ups or win pings aren't posting:** the bot needs **View Channel, Send Messages, Embed Links & Attach Files** in that channel
❓ **"Only mods can review wins":** you need Manage Server or the mod role from `/config games`

Questions? Ping the bot owner 💜
