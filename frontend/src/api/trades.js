import { client } from './client.js';

export const listMyTrades = (params) => client.get('/trades/mine', { params }).then((res) => res.data);