// Heltalsdivision med avrundning bort från noll vid exakt halva (d > 0).
export function divRound(n, d) {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || d <= 0) {
    throw new RangeError('divRound kräver säkra heltal och d > 0');
  }
  const abs = Math.abs(n);
  let q = Math.floor(abs / d);
  const r = abs - q * d;
  if (2 * r >= d) q += 1;
  return n < 0 ? -q : q;
}
