// Leaderboard image (PNG) in the same style as the rank card.
const { createCanvas } = require('@napi-rs/canvas');
const { roundRect, fitText, loadAvatar, FONT } = require('./rankcard');

const W = 934;
const HEADER = 128;
const ROW_H = 76;
const FOOTER = 52;
const fmt = (n) => Number(n).toLocaleString('en-US');

const MEDALS = {
  1: { color: '#fbbf24', glow: 'rgba(251,191,36,0.55)', tint: 'rgba(251,191,36,0.10)' },
  2: { color: '#cbd5e1', glow: 'rgba(203,213,225,0.45)', tint: 'rgba(203,213,225,0.08)' },
  3: { color: '#f59e6b', glow: 'rgba(245,158,107,0.45)', tint: 'rgba(245,158,107,0.08)' },
};

function circleImage(ctx, img, cx, cy, r, fallback = '#3b3b4f') {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  if (img) ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  else { ctx.fillStyle = fallback; ctx.fillRect(cx - r, cy - r, r * 2, r * 2); }
  ctx.restore();
}

function miniBar(ctx, x, y, w, h, fraction, colors) {
  ctx.fillStyle = '#2f2f40';
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fill();
  const fw = Math.max(0, Math.min(1, fraction)) * w;
  if (fw <= 0) return;
  const grad = ctx.createLinearGradient(x, 0, x + w, 0);
  grad.addColorStop(0, colors[0]);
  grad.addColorStop(1, colors[1]);
  roundRect(ctx, x, y, Math.max(fw, h), h, h / 2);
  ctx.fillStyle = grad;
  ctx.fill();
}

/**
 * @param {{type:'xp'|'wins', guildName:string, iconURL:string|null, page:number, totalPages:number,
 *          totalMembers:number, winGoal:number,
 *          rows:{pos:number, name:string, username:string, avatarURL:string|null,
 *                level:number, xp:number, into:number, needed:number, wins:number}[]}} d
 * @returns {Promise<Buffer>} PNG bytes
 */
async function renderLeaderboard(d) {
  const rowCount = Math.max(d.rows.length, 1);
  const H = HEADER + rowCount * ROW_H + FOOTER;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  const [icon, ...avatars] = await Promise.all([loadAvatar(d.iconURL), ...d.rows.map((r) => loadAvatar(r.avatarURL))]);

  // Background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#16161f');
  bg.addColorStop(1, '#2a1838');
  roundRect(ctx, 0, 0, W, H, 28);
  ctx.fillStyle = bg;
  ctx.fill();
  const glow = ctx.createRadialGradient(80, 60, 10, 80, 60, 320);
  glow.addColorStop(0, 'rgba(190, 90, 255, 0.28)');
  glow.addColorStop(1, 'rgba(190, 90, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Header: server icon, title, page
  const ring = ctx.createLinearGradient(40, 30, 108, 98);
  ring.addColorStop(0, '#a855f7');
  ring.addColorStop(1, '#ff6ec7');
  ctx.beginPath();
  ctx.arc(74, 64, 38, 0, Math.PI * 2);
  ctx.fillStyle = ring;
  ctx.fill();
  circleImage(ctx, icon, 74, 64, 34);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `bold 40px ${FONT}`;
  const title = d.type === 'wins' ? 'CUSTOM GAME WINS' : 'LEADERBOARD';
  const titleGrad = ctx.createLinearGradient(130, 0, 130 + ctx.measureText(title).width, 0);
  titleGrad.addColorStop(0, '#c084fc');
  titleGrad.addColorStop(1, '#ff6ec7');
  ctx.fillStyle = titleGrad;
  ctx.fillText(title, 130, 66);
  ctx.font = `22px ${FONT}`;
  ctx.fillStyle = '#a1a1b5';
  ctx.fillText(fitText(ctx, d.guildName, 520), 130, 98);

  ctx.textAlign = 'right';
  ctx.font = `bold 18px ${FONT}`;
  ctx.fillStyle = '#a1a1b5';
  ctx.fillText('PAGE', W - 40, 50);
  ctx.font = `bold 34px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`${fmt(d.page)} / ${fmt(d.totalPages)}`, W - 40, 88);

  // Rows
  if (!d.rows.length) {
    ctx.textAlign = 'center';
    ctx.font = `24px ${FONT}`;
    ctx.fillStyle = '#8b8ba0';
    ctx.fillText(d.type === 'wins' ? 'No approved wins yet.' : 'No one has earned XP yet.', W / 2, HEADER + ROW_H / 2 + 8);
  }

  d.rows.forEach((r, idx) => {
    const y = HEADER + idx * ROW_H;
    const top = y + 5;
    const h = ROW_H - 10;
    const cy = top + h / 2;
    const medal = MEDALS[r.pos];

    // Row background
    roundRect(ctx, 24, top, W - 48, h, 18);
    ctx.fillStyle = medal ? medal.tint : 'rgba(255,255,255,0.04)';
    ctx.fill();
    if (medal) {
      ctx.strokeStyle = medal.color;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Position
    ctx.textAlign = 'center';
    if (medal) {
      ctx.save();
      ctx.shadowColor = medal.glow;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(72, cy, 20, 0, Math.PI * 2);
      ctx.fillStyle = medal.color;
      ctx.fill();
      ctx.restore();
      ctx.font = `bold 22px ${FONT}`;
      ctx.fillStyle = '#1a1a24';
      ctx.fillText(String(r.pos), 72, cy + 8);
    } else {
      const label = `#${fmt(r.pos)}`;
      ctx.font = `bold ${label.length > 5 ? 16 : 22}px ${FONT}`;
      ctx.fillStyle = '#8b8ba0';
      ctx.fillText(label, 72, cy + 8);
    }

    // Avatar
    if (medal) {
      ctx.beginPath();
      ctx.arc(138, cy, 27, 0, Math.PI * 2);
      ctx.fillStyle = medal.color;
      ctx.fill();
    }
    circleImage(ctx, avatars[idx], 138, cy, 24);

    // Name
    ctx.textAlign = 'left';
    ctx.font = `bold 24px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(fitText(ctx, r.name, 360), 180, cy - 2);
    ctx.font = `16px ${FONT}`;
    ctx.fillStyle = '#8b8ba0';
    ctx.fillText(fitText(ctx, `@${r.username}`, 360), 180, cy + 21);

    // Progress bar + value
    ctx.textAlign = 'right';
    if (d.type === 'wins') {
      const done = r.wins >= d.winGoal;
      miniBar(ctx, 560, cy - 4, 170, 10, d.winGoal ? r.wins / d.winGoal : 0, done ? ['#22c55e', '#86efac'] : ['#f59e0b', '#fde047']);
      ctx.font = `bold 28px ${FONT}`;
      ctx.fillStyle = done ? '#86efac' : '#fde047';
      ctx.fillText(fmt(r.wins), W - 48, cy + 4);
      ctx.font = `15px ${FONT}`;
      ctx.fillStyle = '#8b8ba0';
      ctx.fillText(r.wins === 1 ? 'win' : 'wins', W - 48, cy + 24);
    } else {
      miniBar(ctx, 560, cy - 4, 170, 10, r.into / r.needed, ['#8b5cf6', '#ff6ec7']);
      const lvl = fmt(r.level);
      ctx.font = `bold 28px ${FONT}`;
      const lvlW = ctx.measureText(lvl).width;
      ctx.fillStyle = '#ff8ad8';
      ctx.fillText(lvl, W - 48, cy + 4);
      ctx.font = `bold 15px ${FONT}`;
      ctx.fillStyle = '#a1a1b5';
      ctx.fillText('LVL', W - 54 - lvlW, cy + 4);
      ctx.font = `15px ${FONT}`;
      ctx.fillStyle = '#8b8ba0';
      ctx.fillText(`${fmt(r.xp)} XP`, W - 48, cy + 24);
    }
  });

  // Footer
  ctx.textAlign = 'center';
  ctx.font = `16px ${FONT}`;
  ctx.fillStyle = '#6b6b80';
  ctx.fillText(`${fmt(d.totalMembers)} ranked members`, W / 2, H - 20);

  return canvas.encode('png');
}

module.exports = { renderLeaderboard };
