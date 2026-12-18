import { client } from './client.js';

const withKey = (idempotencyKey) => ({ headers: { 'Idempotency-Key': idempotencyKey } });

export const listAuctions = (params) => client.get('/auctions', { params }).then((res) => res.data);
export const listMyAuctions = (params) => client.get('/auctions/mine', { params }).then((res) => res.data);
export const getAuction = (id) => client.get(`/auctions/${id}`).then((res) => res.data);
export const createAuction = (body, idempotencyKey) => client.post('/auctions', body, withKey(idempotencyKey)).then((res) => res.data);
export const acceptAuction = (id, idempotencyKey) => client.post(`/auctions/${id}/accept`, null, withKey(idempotencyKey)).then((res) => res.data);
export const cancelAuction = (id) => client.delete(`/auctions/${id}`).then((res) => res.data);
