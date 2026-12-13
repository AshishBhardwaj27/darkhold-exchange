import { client } from './client.js';

export const getMarketSummaries = () => client.get('/markets/summary').then((res) => res.data);