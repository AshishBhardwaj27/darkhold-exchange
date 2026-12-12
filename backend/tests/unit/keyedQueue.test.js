import { describe, it, expect } from 'vitest';
import { KeyedQueue } from '../../src/utils/keyedQueue.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('KeyedQueue', () => {
  it('runs tasks for the same key one at a time, in the order added', async () => {
    const queue = new KeyedQueue();
    const log = [];
    const task = (name, ms) => async () => {
      log.push(`start ${name}`);
      await sleep(ms);
      log.push(`end ${name}`);
      return name;
    };

    const results = await Promise.all([
      queue.run('market', task('a', 30)),
      queue.run('market', task('b', 5)),
      queue.run('market', task('c', 1)),
    ]);

    expect(results).toEqual(['a', 'b', 'c']);
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });

  it('runs different keys in parallel', async () => {
    const queue = new KeyedQueue();
    const log = [];
    const task = (name) => async () => {
      log.push(`start ${name}`);
      await sleep(20);
      log.push(`end ${name}`);
    };

    await Promise.all([queue.run('x', task('x')), queue.run('y', task('y'))]);
    expect(log.slice(0, 2).sort()).toEqual(['start x', 'start y']);
  });

  it('a failing task rejects only its own caller and does not block the next one', async () => {
    const queue = new KeyedQueue();
    const failing = queue.run('k', async () => {
      throw new Error('boom');
    });
    const next = queue.run('k', async () => 'still runs');

    await expect(failing).rejects.toThrow('boom');
    await expect(next).resolves.toBe('still runs');
  });

  it('tracks how many tasks are waiting and cleans up afterwards', async () => {
    const queue = new KeyedQueue();
    const done = [1, 2, 3].map(() => queue.run('k', () => sleep(5)));

    expect(queue.depth('k')).toBe(3);
    expect(queue.depth('other')).toBe(0);

    await Promise.all(done);
    await sleep(0);
    expect(queue.depth('k')).toBe(0);
  });
});