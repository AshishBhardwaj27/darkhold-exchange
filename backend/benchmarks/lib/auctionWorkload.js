import { summarize } from './stats.js';

/**
 * Auction terms that are valid for a benchmark market (every number is a multiple of the price step).
 * 'steady': the price falls in ten steps but only every hour, so it never moves during a test.
 * 'quick': one drop straight to the floor every 5 seconds, so the whole auction lasts 10 seconds.
 */
export function auctionTermsFor(instrument, kind = 'steady') {
  const tick = instrument.tickSizePaise;
  const start = instrument.maxResalePricePaise;
  const min = Math.min(start - tick, Math.max(instrument.minPricePaise, Math.ceil(instrument.faceValuePaise / tick) * tick));
  const base = { instrumentId: instrument.id, quantity: 1, startPricePaise: start, minPricePaise: min };
  if (kind === 'quick') return { ...base, decrementPaise: start - min, intervalSeconds: 5 };
  return { ...base, decrementPaise: Math.max(tick, Math.floor((start - min) / 10 / tick) * tick), intervalSeconds: 3600 };
}

/** A seller and `buyers` DIFFERENT traders, chosen reproducibly from a seeded random function. Returns indexes. */
export function pickParticipants(random, traderCount, buyers) {
  if (buyers + 1 > traderCount) throw new Error(`Need at least ${buyers + 1} traders for ${buyers} buyers and a seller`);
  const seller = Math.floor(random() * traderCount);
  const taken = new Set([seller]);
  const chosen = [];
  while (chosen.length < buyers) {
    const index = Math.floor(random() * traderCount);
    if (!taken.has(index)) {
      taken.add(index);
      chosen.push(index);
    }
  }
  return { seller, buyers: chosen };
}

/**
 * rounds: [{ roundMs, outcomes: [{ status, code, ms }] }], one entry per auction that many buyers raced for.
 * The only correct outcome is exactly one 201 and every other buyer told "already sold" (409 AUCTION_ALREADY_SOLD).
 */
export function summarizeRace(rounds) {
  let exactlyOneWinner = 0;
  const anomalies = [];
  const unexpected = {};
  const winnerMs = [];
  const loserMs = [];

  rounds.forEach((round, index) => {
    const winners = round.outcomes.filter((o) => o.status === 201).length;
    if (winners === 1) exactlyOneWinner += 1;
    else anomalies.push({ round: index + 1, winners });

    for (const outcome of round.outcomes) {
      if (outcome.status === 201) {
        winnerMs.push(outcome.ms);
        continue;
      }
      loserMs.push(outcome.ms);
      if (!(outcome.status === 409 && outcome.code === 'AUCTION_ALREADY_SOLD')) {
        const key = `${outcome.status} ${outcome.code ?? 'no code'}`;
        unexpected[key] = (unexpected[key] ?? 0) + 1;
      }
    }
  });

  return {
    rounds: rounds.length,
    exactlyOneWinner,
    anomalies,
    unexpected,
    roundMs: summarize(rounds.map((r) => r.roundMs)),
    winnerMs: summarize(winnerMs),
    loserMs: summarize(loserMs),
  };
}

/** How late the server closed auctions that ended. docs: [{ status, endsAt: Date, closedAt: Date | null }]. */
export function expiryLag(docs) {
  const expired = docs.filter((d) => d.status === 'EXPIRED' && d.closedAt);
  const dueTimes = docs.map((d) => d.endsAt.getTime());
  const closedTimes = expired.map((d) => d.closedAt.getTime());
  const earliestDue = dueTimes.length > 0 ? dueTimes.reduce((a, b) => Math.min(a, b)) : null;
  const latestDue = dueTimes.length > 0 ? dueTimes.reduce((a, b) => Math.max(a, b)) : null;
  const latestClosed = closedTimes.length > 0 ? closedTimes.reduce((a, b) => Math.max(a, b)) : null;

  return {
    total: docs.length,
    expired: expired.length,
    notClosed: docs.length - expired.length,
    lagMs: summarize(expired.map((d) => d.closedAt.getTime() - d.endsAt.getTime())),
    dueSpreadSeconds: earliestDue === null ? null : (latestDue - earliestDue) / 1000,
    drainSeconds: latestClosed === null ? null : (latestClosed - earliestDue) / 1000,
  };
}