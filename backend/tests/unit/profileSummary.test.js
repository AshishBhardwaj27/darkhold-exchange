import { describe, it, expect } from 'vitest';
import { groupOf, summarizeProfile } from '../../benchmarks/profile-summary.js';

const node = (id, functionName, url = '', lineNumber = 0) => ({ id, callFrame: { functionName, url, lineNumber } });

describe('CPU profile summary', () => {
  it('groups frames by where the code lives', () => {
    expect(groupOf({ url: 'file:///C:/p/backend/node_modules/mongoose/lib/document.js' })).toBe('mongoose');
    expect(groupOf({ url: 'file:///C:/p/backend/node_modules/@scope/pkg/index.js' })).toBe('@scope/pkg');
    expect(groupOf({ url: 'file:///C:/p/backend/src/modules/orders/orders.service.js' })).toBe('our code: orders');
    expect(groupOf({ url: 'node:internal/streams' })).toBe('Node.js internals');
    expect(groupOf({ functionName: '(idle)' })).toBe('idle');
    expect(groupOf({ functionName: '(garbage collector)' })).toBe('garbage collection');
  });

  it('adds up self time per group, separates idle, and ranks by share of busy time', () => {
    const profile = {
      nodes: [
        node(1, '(root)'),
        node(2, '(idle)'),
        node(3, 'placeOrder', 'file:///C:/p/backend/src/modules/orders/orders.service.js', 9),
        node(4, 'hydrate', 'file:///C:/p/backend/node_modules/mongoose/lib/document.js', 4),
        node(5, 'x', 'file:///C:/p/backend/node_modules/@scope/pkg/index.js'),
        node(6, '(garbage collector)'),
      ],
      samples: [3, 4, 4, 2, 6, 5, 5],
      timeDeltas: [0, 1000, 1000, 1000, 1000, 1000, 1000],
    };
    const summary = summarizeProfile(profile);
    expect(summary.idleMs).toBe(1);
    expect(summary.busyMs).toBe(5);
    expect(summary.groups[0]).toEqual({ name: 'mongoose', ms: 2, percentOfBusy: 40 });
    expect(summary.groups.map((g) => g.name)).toEqual(expect.arrayContaining(['our code: orders', 'garbage collection', '@scope/pkg']));
    expect(summary.functions[0].name).toContain('hydrate');
  });
});
