import axios from 'axios';
import { tokenStore } from '../utils/tokenStore.js';
import { toApiError } from './errors.js';

// Error codes meaning "your login is no longer valid" (a wrong password is NOT one of them).
const SESSION_ERROR_CODES = new Set(['AUTH_REQUIRED', 'TOKEN_EXPIRED', 'INVALID_TOKEN', 'SESSION_REVOKED']);

let unauthorizedHandler = null;
/** AuthProvider registers what should happen when the server says the session is over. */
export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

export const client = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '/api/v1',
  timeout: 15_000,
});

client.interceptors.request.use((config) => {
  const token = tokenStore.get();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

client.interceptors.response.use(
  (response) => response,
  (error) => {
    const apiError = toApiError(error);
    if (apiError.status === 401 && SESSION_ERROR_CODES.has(apiError.code) && tokenStore.get()) {
      unauthorizedHandler?.();
    }
    return Promise.reject(apiError);
  }
);