import { describe, it, expect } from 'vitest';
import { auctionTermsFor, pickParticipants, summarizeRace, expiryLag } from '../../benchmarks/lib/auctionWorkload.js';
import { renderAuctions, replaceBetween } from '../../benchmarks/lib/auctionReport.js';
import { validateAuctionTerms } from '../../src/modules/auctions/auctionPricing.js';
import { mulberry32 } from '../../benchmarks/lib/workload.js';

const instruments = [
  { id: 'i1', faceValuePaise: 200_000, tickSizePaise: 100, minPricePaise: 100, maxResalePricePaise: 240_000 },
  { id: 'i2', faceValuePaise: 100_000, tickSizePaise: 100, minPricePaise: 100, maxResalePricePaise: 120_000 },
  { id: 'i3', faceValuePaise: 350_000, tickSizePaise: 100, minPricePaise: 100, maxResalePricePaise: 420_000 },
  { id: 'i4', faceValuePaise: 150_000, tickSizePaise: 100, minPricePaise: 100, maxResalePricePaise: 180_000 },
];

describe('auction benchmark workload', () => {
  it('builds terms the server accepts, for every market and both kinds', () => {
    for (const instrument of instruments) {
      for (const kind of ['steady', 'quick']) {
        const terms = auctionTermsFor(instrument, kind);
        const problems = validateAuctionTerms(terms, {
          tickSizePaise: instrument.tickSizePaise,
          minPricePaise: instrument.minPricePaise,
          maxPricePaise: instrument.maxResalePricePaise,
        });
        expect(problems, `${instrument.id} ${kind}`).toEqual([]);
      }
    }
  });

  it('makes quick auctions fall straight to the floor in one drop', () => {
    const terms = auctionTermsFor(instruments[0], 'quick');
    expect(terms.decrementPaise).toBe(terms.startPricePaise - terms.minPricePaise);
    expect(terms.intervalSeconds).toBe(5);
  });

  it('picks a seller and different buyers, reproducibly', () => {
    const a = pickParticipants(mulberry32(1), 20, 5);
    const b = pickParticipants(mulberry32(1), 20, 5);
    expect(a).toEqual(b);
    expect(new Set(a.buyers).size).toBe(5);
    expect(a.buyers).not.toContain(a.seller);
    expect(() => pickParticipants(mulberry32(1), 5, 5)).toThrow(/at least 6 traders/);
  });
});

describe('race summary', () => {
  const won = (ms) => ({ status: 201, code: null, ms });
  const lost = (ms) => ({ status: 409, code: 'AUCTION_ALREADY_SOLD', ms });

  it('counts rounds with exactly one winner and flags everything else', () => {
    const summary = summarizeRace([
      { roundMs: 100, outcomes: [won(40), lost(60), lost(90)] },
      { roundMs: 120, outcomes: [won(40), won(50), { status: 500, code: 'INTERNAL_ERROR', ms: 70 }] },
    ]);
    expect(summary.rounds).toBe(2);
    expect(summary.exactlyOneWinner).toBe(1);
    expect(summary.anomalies).toEqual([{ round: 2, winners: 2 }]);
    expect(summary.unexpected).toEqual({ '500 INTERNAL_ERROR': 1 });
    expect(summary.winnerMs.count).toBe(3);
    expect(summary.loserMs.count).toBe(3);
    expect(summary.roundMs.count).toBe(2);
  });

  it('treats "already sold" as the one acceptable way to lose', () => {
    const summary = summarizeRace([{ roundMs: 10, outcomes: [won(5), lost(6), lost(7)] }]);
    expect(summary.unexpected).toEqual({});
    expect(summary.anomalies).toEqual([]);
  });
});

describe('expiry lag', () => {
  const base = Date.parse('2026-12-20T10:00:00.000Z');
  const doc = (status, dueMs, closedMs) => ({ status, endsAt: new Date(base + dueMs), closedAt: closedMs === null ? null : new Date(base + closedMs) });

  it('measures how late each auction was closed and how long the backlog took to clear', () => {
    const result = expiryLag([doc('EXPIRED', 0, 500), doc('EXPIRED', 1000, 1500), doc('EXPIRED', 2000, 4000), doc('ACTIVE', 1000, null)]);
    expect(result).toMatchObject({ total: 4, expired: 3, notClosed: 1, dueSpreadSeconds: 2, drainSeconds: 4 });
    expect(result.lagMs.p50).toBe(500);
    expect(result.lagMs.max).toBe(2000);
  });
});

describe('auction report section', () => {
  const environment = { hardware: { cpuModel: 'Apple M1', platform: 'darwin' } };
  const race = {
    kind: 'auctions', label: 'a1-race-10-buyers-r1', environment, config: { mode: 'race', rounds: 30, buyers: 10 },
    results: {
      race: { rounds: 30, exactlyOneWinner: 30, anomalies: [], unexpected: {}, roundMs: { p50: 80, p95: 140 }, loserMs: { p50: 70, p95: 120 } },
      invariants: { ok: true, problems: [] },
    },
  };

  it('says "not measured yet" without results', () => {
    expect(renderAuctions([])).toContain('Not measured yet');
  });

  it('shows the correctness count, the machine and the numbers measured', () => {
    const text = renderAuctions([race]);
    expect(text).toContain('Apple M1, darwin');
    expect(text).toContain('30 of 30');
    expect(text).toContain('80 / 140');
    expect(text).toContain('healthy');
  });

  it('flags failed invariants loudly', () => {
    const broken = { ...race, results: { ...race.results, invariants: { ok: false, problems: ['x'] } } };
    expect(renderAuctions([broken])).toContain('PROBLEMS FOUND');
  });

  it('replaces only what is between the markers, and complains when they are missing', () => {
    const text = 'before\n<!-- BENCH:AUCTIONS:START -->\nold\n<!-- BENCH:AUCTIONS:END -->\nafter';
    expect(replaceBetween(text, 'AUCTIONS', 'new')).toBe('before\n<!-- BENCH:AUCTIONS:START -->\nnew\n<!-- BENCH:AUCTIONS:END -->\nafter');
    expect(() => replaceBetween('nothing here', 'AUCTIONS', 'new')).toThrow(/Markers for AUCTIONS/);
  });
});