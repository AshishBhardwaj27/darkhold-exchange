import { client } from './client.js';

export const register = (body) => client.post('/auth/register', body).then((res) => res.data);
export const login = (body) => client.post('/auth/login', body).then((res) => res.data);
export const logout = () => client.post('/auth/logout').then(() => undefined);
export const me = () => client.get('/auth/me').then((res) => res.data);