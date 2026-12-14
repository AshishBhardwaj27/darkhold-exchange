import { client } from './client.js';

export const getMarketSummaries = () => client.get('/markets/summary').then((res) => res.data);
export const getRecentTrades = (instrumentId, params) =>
  client.get(`/markets/${instrumentId}/trades`, { params }).then((res) => res.data);