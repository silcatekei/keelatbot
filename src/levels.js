// Level curve: XP needed to go from level n to n+1 is 5n² + 50n + 100.
// There is no level cap — the level is computed from total XP.

const MAX_XP = Number.MAX_SAFE_INTEGER;

const xpToNext = (level) => 5 * level * level + 50 * level + 100;

// Total XP needed to reach `level` starting from 0.
function totalXpForLevel(level) {
  const L = level;
  return (5 * (L - 1) * L * (2 * L - 1)) / 6 + 25 * (L - 1) * L + 100 * L;
}

function levelFromXp(xp) {
  let lo = 0;
  let hi = 1;
  while (totalXpForLevel(hi) <= xp) hi *= 2;
  // largest level whose total requirement is <= xp
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (totalXpForLevel(mid) <= xp) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function progress(xp) {
  const level = levelFromXp(xp);
  const into = xp - totalXpForLevel(level);
  const needed = xpToNext(level);
  return { level, into, needed };
}

module.exports = { MAX_XP, xpToNext, totalXpForLevel, levelFromXp, progress };
