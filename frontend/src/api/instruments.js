import { client } from './client.js';

export const listCategories = () => client.get('/categories').then((res) => res.data.items);
export const listInstruments = (params) => client.get('/instruments', { params }).then((res) => res.data);
export const getInstrument = (id) => client.get(`/instruments/${id}`).then((res) => res.data.instrument);