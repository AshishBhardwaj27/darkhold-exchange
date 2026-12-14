import { client } from './client.js';

export const getPortfolio = () => client.get('/portfolio').then((res) => res.data);