/** One list in ASCENDING price order for the depth chart: bids (cumulative) then asks (cumulative). */
export function buildDepthSeries(ladder) {
  if (!ladder) return [];
  const bidPoints = [...ladder.bids].reverse().map((level) => ({ price: level.price, bid: level.cumulative, ask: null }));
  const askPoints = ladder.asks.map((level) => ({ price: level.price, bid: null, ask: level.cumulative }));
  return [...bidPoints, ...askPoints];
}