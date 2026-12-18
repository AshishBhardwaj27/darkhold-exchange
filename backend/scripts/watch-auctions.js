// Usage: npm run watch-auctions            (public auction events)
//        TOKEN=<jwt> npm run watch-auctions   (also your private notifications)
import { io } from 'socket.io-client';

const url = process.env.API_URL ?? 'http://localhost:4000';
const socket = io(url, { auth: process.env.TOKEN ? { token: process.env.TOKEN } : {}, transports: ['websocket'] });
const stamp = () => new Date().toISOString().slice(11, 23);

socket.on('connect', () => {
  console.log(`${stamp()} connected to ${url}`);
  socket.emit('auctions:join', {}, (reply) => console.log(`${stamp()} joined:`, reply));
});
socket.on('auction:created', ({ auction }) =>
  console.log(`${stamp()} CREATED ${auction.id} ${auction.instrument?.code ?? ''} x${auction.quantity} from ${auction.startPricePaise} paise`)
);
socket.on('auction:closed', ({ auction }) =>
  console.log(`${stamp()} CLOSED  ${auction.id} ${auction.status}${auction.soldPricePaise ? ` at ${auction.soldPricePaise} paise` : ''}`)
);
socket.on('notification', (n) => console.log(`${stamp()} NOTIFICATION ${n.type}: ${n.message}`));
socket.on('connect_error', (err) => console.error(`${stamp()} connection refused:`, err.message, err.data ?? ''));
socket.on('disconnect', (reason) => console.log(`${stamp()} disconnected (${reason})`));