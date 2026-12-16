import { client } from './client.js';

export const getWallet = () => client.get('/wallet').then((res) => res.data.wallet);
export const listTransactions = (params) => client.get('/wallet/transactions', { params }).then((res) => res.data);

const moveMoney = (path) => (amountPaise, idempotencyKey) =>
  client.post(path, { amountPaise }, { headers: { 'Idempotency-Key': idempotencyKey } }).then((res) => res.data);

export const deposit = moveMoney('/wallet/deposits');
export const withdraw = moveMoney('/wallet/withdrawals');