/**
 * Runs async tasks ONE AT A TIME per key, in the order they were added.
 * Different keys run in parallel. Used so every market processes its orders in a strict line:
 * Node's event loop makes the matching step itself atomic, but every `await` on the database
 * would otherwise let two orders for the same market interleave.
 *
 * NOTE: this serialises work inside ONE Node process. See the scaling milestone for what
 * changes when several processes are involved.
 */
export class KeyedQueue {
  #tails = new Map(); // key -> promise that settles when the last queued task finishes
  #depths = new Map(); // key -> number of tasks queued or running

  depth(key) {
    return this.#depths.get(key) ?? 0;
  }

  run(key, task) {
    const previous = this.#tails.get(key) ?? Promise.resolve();
    this.#depths.set(key, this.depth(key) + 1);

    // `previous` never rejects (see `tail` below), so the task always runs after it.
    const result = previous.then(() => task());
    const tail = result.then(
      () => this.#finish(key, tail),
      () => this.#finish(key, tail)
    );
    this.#tails.set(key, tail);
    return result; // the caller still sees the task's own result or error
  }

  #finish(key, tail) {
    const remaining = this.depth(key) - 1;
    if (remaining <= 0) this.#depths.delete(key);
    else this.#depths.set(key, remaining);
    if (this.#tails.get(key) === tail) this.#tails.delete(key);
  }
}

// One queue for all markets, keyed by instrument id.
export const orderQueue = new KeyedQueue();


// One queue for all auctions, keyed by auction id: two buyers for one auction never run at the same time.
export const auctionQueue = new KeyedQueue();