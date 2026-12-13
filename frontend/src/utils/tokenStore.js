const KEY = 'darkhold.token';
let memoryToken = null; // used if the browser blocks localStorage

export const tokenStore = {
  get() {
    if (memoryToken) return memoryToken;
    try {
      return window.localStorage.getItem(KEY);
    } catch {
      return null;
    }
  },
  set(token) {
    memoryToken = token;
    try {
      window.localStorage.setItem(KEY, token);
    } catch {
      /* storage unavailable: the session lasts until the page is closed */
    }
  },
  clear() {
    memoryToken = null;
    try {
      window.localStorage.removeItem(KEY);
    } catch {
      /* nothing to do */
    }
  },
};