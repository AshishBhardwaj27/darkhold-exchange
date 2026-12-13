import { client } from './client.js';

export const getWallet = () => client.get('/wallet').then((res) => res.data.wallet);