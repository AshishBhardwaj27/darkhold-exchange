/** A stand-in for the real socket: the test decides what the "server" says. */
export class FakeSocket {
  constructor() {
    this.handlers = {};
    this.connected = true;
    this.sent = [];
    this.gate = Promise.resolve(); // replace with a pending promise to hold the join reply back
    this.joinReply = { ok: true, serverTime: new Date().toISOString() };
  }
  on(event, fn) { (this.handlers[event] ??= new Set()).add(fn); }
  off(event, fn) { this.handlers[event]?.delete(fn); }
  receive(event, payload) { this.handlers[event]?.forEach((fn) => fn(payload)); }
  emit(event, payload) { this.sent.push([event, payload]); }
  timeout() {
    return {
      emit: (event, payload, ack) => {
        this.sent.push([event, payload]);
        this.gate.then(() => ack(null, this.joinReply));
      },
    };
  }
  count(event) { return this.sent.filter(([name]) => name === event).length; }
}
