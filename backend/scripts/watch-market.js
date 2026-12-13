// Usage:   npm run watch-market -- <instrumentId>
// Private events too:   TOKEN=<your jwt> npm run watch-market -- <instrumentId>
import { io } from 'socket.io-client';

const [instrumentId] = process.argv.slice(2);
if (!instrumentId) {
  console.error('Usage: npm run watch-market -- <instrumentId>   (optional: TOKEN=<jwt> for private events)');
  process.exit(1);
}

const url = process.env.API_URL ?? 'http://localhost:4000';
const socket = io(url, {
  auth: process.env.TOKEN ? { token: process.env.TOKEN } : {},
  transports: ['websocket'],
});

const show = (event, payload) =>
  console.log(`\n[${new Date().toLocaleTimeString()}] ${event}\n${JSON.stringify(payload, null, 2)}`);

socket.on('connect', () => {
  console.log(`connected (${process.env.TOKEN ? 'authenticated' : 'anonymous'})`);
  socket.emit('market:join', { instrumentId }, (reply) => show('join reply', reply));
});
socket.on('connect_error', (err) => console.error('connect_error:', err.message, err.data ?? ''));
socket.on('disconnect', (reason) => console.log('disconnected:', reason));

for (const event of ['book:update', 'trade:executed', 'ticker:update', 'market:status', 'order:update', 'notification']) {
  socket.on(event, (payload) => show(event, payload));
}