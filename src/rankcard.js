// Animated rank card: renders a GIF where the XP bar and wins bar fill up, then stop.
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { GIFEncoder, quantize, applyPalette } = require('gifenc');

const W = 934;
const H = 282;
const FRAMES = 22; // animation frames
const FRAME_MS = 45; // delay per frame
const FONT = '"Segoe UI", "Malgun Gothic", Arial, sans-serif';
const fmt = (n) => Number(n).toLocaleString('en-US');

const BAR = { x: 262, y: 148, w: 632, h: 38 };
const WIN_BAR = { x: 262, y: 236, w: 632, h: 14 };

function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, h / 2, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  while (text.length > 1 && ctx.measureText(text + '…').width > maxWidth) text = text.slice(0, -1);
  return text + '…';
}

const avatarCache = new Map(); // url -> Image (small LRU so page flipping is fast)

async function loadAvatar(url) {
  if (!url) return null;
  if (avatarCache.has(url)) {
    const img = avatarCache.get(url);
    avatarCache.delete(url);
    avatarCache.set(url, img);
    return img;
  }
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const img = await loadImage(Buffer.from(await res.arrayBuffer()));
    avatarCache.set(url, img);
    if (avatarCache.size > 500) avatarCache.delete(avatarCache.keys().next().value);
    return img;
  } catch {
    return null; // draw a placeholder instead
  }
}

/** Everything that doesn't move: background, avatar, name, rank, level. */
function drawBase(ctx, d, avatar) {
  // Card background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#16161f');
  bg.addColorStop(1, '#2a1838');
  roundRect(ctx, 0, 0, W, H, 28);
  ctx.fillStyle = bg;
  ctx.fill();

  // Soft glow behind the avatar
  const glow = ctx.createRadialGradient(130, 141, 20, 130, 141, 200);
  glow.addColorStop(0, 'rgba(190, 90, 255, 0.35)');
  glow.addColorStop(1, 'rgba(190, 90, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 400, H);

  // Avatar with gradient ring
  const cx = 130, cy = 141, r = 92;
  const ring = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  ring.addColorStop(0, '#a855f7');
  ring.addColorStop(1, '#ff6ec7');
  ctx.beginPath();
  ctx.arc(cx, cy, r + 7, 0, Math.PI * 2);
  ctx.fillStyle = ring;
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  if (avatar) ctx.drawImage(avatar, cx - r, cy - r, r * 2, r * 2);
  else { ctx.fillStyle = '#3b3b4f'; ctx.fillRect(cx - r, cy - r, r * 2, r * 2); }
  ctx.restore();

  // Level (right side): small label + big number
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'right';
  ctx.font = `bold 54px ${FONT}`;
  const levelText = fmt(d.level);
  const levelGrad = ctx.createLinearGradient(W - 260, 0, W - 40, 0);
  levelGrad.addColorStop(0, '#c084fc');
  levelGrad.addColorStop(1, '#ff6ec7');
  ctx.fillStyle = levelGrad;
  ctx.fillText(levelText, W - 40, 82);
  const levelW = ctx.measureText(levelText).width;
  ctx.font = `bold 22px ${FONT}`;
  ctx.fillStyle = '#a1a1b5';
  ctx.fillText('LEVEL', W - 50 - levelW, 82);
  const levelLabelW = ctx.measureText('LEVEL').width;

  // Rank, to the left of level
  ctx.font = `bold 54px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  const rankText = d.rank ? `#${fmt(d.rank)}` : '—';
  const rankRight = W - 50 - levelW - levelLabelW - 30;
  ctx.fillText(rankText, rankRight, 82);
  const rankW = ctx.measureText(rankText).width;
  ctx.font = `bold 22px ${FONT}`;
  ctx.fillStyle = '#a1a1b5';
  ctx.fillText('RANK', rankRight - rankW - 10, 82);
  const rankBlockLeft = rankRight - rankW - 10 - ctx.measureText('RANK').width;

  // Name (left, under the stats line), truncated so it never overlaps
  ctx.textAlign = 'left';
  ctx.font = `bold 38px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  const nameMax = Math.max(120, rankBlockLeft - BAR.x - 24);
  ctx.fillText(fitText(ctx, d.name, nameMax), BAR.x, 82);
  ctx.font = `22px ${FONT}`;
  ctx.fillStyle = '#8b8ba0';
  const handle = fitText(ctx, `@${d.username}`, nameMax - (d.boost ? 150 : 0));
  ctx.fillText(handle, BAR.x, 116);

  // "🚀 2x BOOST" pill next to the username
  if (d.boost) {
    const label = `🚀 ${d.boost} BOOST`;
    const px = BAR.x + ctx.measureText(handle).width + 14;
    ctx.font = `bold 16px ${FONT}`;
    const pw = ctx.measureText(label).width + 22;
    const pill = ctx.createLinearGradient(px, 0, px + pw, 0);
    pill.addColorStop(0, '#f59e0b');
    pill.addColorStop(1, '#f97316');
    ctx.save();
    ctx.shadowColor = 'rgba(249,115,22,0.6)';
    ctx.shadowBlur = 12;
    roundRect(ctx, px, 96, pw, 26, 13);
    ctx.fillStyle = pill;
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#1a1a24';
    ctx.fillText(label, px + 11, 115);
  }

  // Empty bar tracks
  ctx.fillStyle = '#2f2f40';
  roundRect(ctx, BAR.x, BAR.y, BAR.w, BAR.h, BAR.h / 2);
  ctx.fill();
  roundRect(ctx, WIN_BAR.x, WIN_BAR.y, WIN_BAR.w, WIN_BAR.h, WIN_BAR.h / 2);
  ctx.fill();

  ctx.font = `bold 18px ${FONT}`;
  ctx.fillStyle = '#a1a1b5';
  ctx.fillText('CUSTOM GAME WINS', WIN_BAR.x, WIN_BAR.y - 10);
}

function drawBar(ctx, bar, fraction, colors, glowColor) {
  const w = Math.max(0, Math.min(1, fraction)) * bar.w;
  if (w <= 0) return;
  const width = Math.max(w, bar.h); // keep rounded ends looking right when tiny
  const grad = ctx.createLinearGradient(bar.x, 0, bar.x + bar.w, 0);
  grad.addColorStop(0, colors[0]);
  grad.addColorStop(1, colors[1]);
  ctx.save();
  ctx.shadowColor = glowColor;
  ctx.shadowBlur = 18;
  roundRect(ctx, bar.x, bar.y, width, bar.h, bar.h / 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.restore();
  // shine on the top half
  ctx.save();
  roundRect(ctx, bar.x, bar.y, width, bar.h, bar.h / 2);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(bar.x, bar.y, width, bar.h * 0.45);
  ctx.restore();
}

/** Moving parts for one frame. `t` goes 0 → 1. */
function drawFrame(ctx, d, t) {
  const ease = 1 - Math.pow(1 - t, 3);

  // XP bar + counting number
  drawBar(ctx, BAR, (d.into / d.needed) * ease, ['#8b5cf6', '#ff6ec7'], 'rgba(255,110,199,0.8)');
  ctx.textAlign = 'right';
  ctx.font = `bold 22px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  const xpNow = fmt(Math.round(d.into * ease));
  const xpLabel = ` / ${fmt(d.needed)} XP`;
  ctx.fillStyle = '#a1a1b5';
  ctx.fillText(xpLabel, W - 40, BAR.y - 12);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(xpNow, W - 40 - ctx.measureText(xpLabel).width, BAR.y - 12);

  // Percentage inside the bar
  ctx.textAlign = 'center';
  ctx.font = `bold 18px ${FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`${Math.floor((d.into / d.needed) * 100 * ease)}%`, BAR.x + BAR.w / 2, BAR.y + BAR.h / 2 + 7);

  // Wins bar
  const winFrac = d.winGoal > 0 ? d.wins / d.winGoal : 0;
  const done = d.wins >= d.winGoal;
  drawBar(ctx, WIN_BAR, winFrac * ease, done ? ['#22c55e', '#86efac'] : ['#f59e0b', '#fde047'], 'rgba(250,204,21,0.7)');
  ctx.textAlign = 'right';
  ctx.font = `bold 18px ${FONT}`;
  ctx.fillStyle = done ? '#86efac' : '#fde047';
  ctx.fillText(`${fmt(Math.round(d.wins * ease))} / ${fmt(d.winGoal)}${done && t === 1 ? '  ✔' : ''}`, W - 40, WIN_BAR.y - 10);
}

/**
 * @param {{name:string, username:string, avatarURL:string, level:number, rank:number,
 *          into:number, needed:number, xp:number, wins:number, winGoal:number}} d
 * @returns {Promise<Buffer>} GIF bytes
 */
async function renderRankCard(d) {
  const avatar = await loadAvatar(d.avatarURL);

  const base = createCanvas(W, H);
  drawBase(base.getContext('2d'), d, avatar);

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const render = (t) => {
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(base, 0, 0);
    drawFrame(ctx, d, t);
    return ctx.getImageData(0, 0, W, H).data;
  };

  // One shared palette (built from the finished card) keeps colors steady between frames.
  // 255 real colors + 1 reserved slot for the transparent rounded corners.
  const palette = quantize(render(1), 255, { format: 'rgb565' });
  const TRANSPARENT = palette.length;
  palette.push([0, 0, 0]);

  const gif = GIFEncoder();
  for (let f = 0; f <= FRAMES; f++) {
    const t = f / FRAMES;
    const rgba = render(t);
    const index = applyPalette(rgba, palette.slice(0, TRANSPARENT), 'rgb565');
    for (let p = 0; p < index.length; p++) if (rgba[p * 4 + 3] < 128) index[p] = TRANSPARENT;
    gif.writeFrame(index, W, H, {
      palette: f === 0 ? palette : undefined,
      delay: f === FRAMES ? 60_000 : FRAME_MS,
      repeat: -1, // play once, then stay on the last frame
      transparent: true,
      transparentIndex: TRANSPARENT,
    });
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}

module.exports = { renderRankCard, roundRect, fitText, loadAvatar, FONT };
