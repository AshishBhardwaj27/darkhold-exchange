import { client } from './client.js';

const body = (response) => response.data;

// Overview
export const getLedgerIntegrity = () => client.get('/admin/ledger/integrity').then(body);
export const getVolume = (params) => client.get('/analytics/volume', { params }).then(body);
export const getRejectionStats = (params) => client.get('/analytics/rejections', { params }).then(body);

// Users
export const listUsers = (params) => client.get('/admin/users', { params }).then(body);
export const setUserStatus = (userId, status) =>
  client.patch(`/admin/users/${userId}/status`, { status }).then((res) => res.data.user);

// Activity
export const listAuditLogs = (params) => client.get('/admin/audit-logs', { params }).then(body);
export const listRejectedOrders = (params) => client.get('/admin/rejected-orders', { params }).then(body);

// Markets and pricing
export const createCategory = (data) => client.post('/admin/categories', data).then((res) => res.data.category);
export const updateCategory = (id, data) => client.patch(`/admin/categories/${id}`, data).then((res) => res.data.category);
export const createInstrument = (data) => client.post('/admin/instruments', data).then((res) => res.data.instrument);
export const updateInstrument = (id, data) => client.patch(`/admin/instruments/${id}`, data).then((res) => res.data.instrument);
export const haltMarket = (id) => client.post(`/admin/markets/${id}/halt`).then((res) => res.data.instrument);
export const resumeMarket = (id) => client.post(`/admin/markets/${id}/resume`).then((res) => res.data.instrument);
export const getMarketInvariants = (id) => client.get(`/admin/markets/${id}/invariants`).then(body);
export const rebuildMarket = (id) => client.post(`/admin/markets/${id}/rebuild`).then(body);
export const grantUnits = (instrumentId, data, idempotencyKey) =>
  client
    .post(`/admin/instruments/${instrumentId}/grant-units`, data, { headers: { 'Idempotency-Key': idempotencyKey } })
    .then((res) => res.data.grant);