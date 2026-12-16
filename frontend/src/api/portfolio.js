import { client } from './client.js';

export const getPortfolio = () => client.get('/portfolio').then((res) => res.data);
export const listMyUnits = (params) => client.get('/portfolio/units', { params }).then((res) => res.data);