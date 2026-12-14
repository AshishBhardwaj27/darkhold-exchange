import { client } from './client.js';

export const placeOrder = (body, idempotencyKey) =>
  client.post('/orders', body, { headers: { 'Idempotency-Key': idempotencyKey } }).then((res) => res.data);
export const cancelOrder = (orderId) => client.delete(`/orders/${orderId}`).then((res) => res.data);
export const listOrders = (params) => client.get('/orders', { params }).then((res) => res.data);