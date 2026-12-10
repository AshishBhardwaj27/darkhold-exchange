import { User } from '../../src/modules/users/user.model.js';
import { ROLE } from '../../src/modules/users/user.constants.js';
import { signAccessToken } from '../../src/modules/auth/token.js';

let counter = 0;

// Creates a user straight in the database (skips the API and the slow password hash).
export async function createUserDirect(overrides = {}) {
  counter += 1;
  return User.create({
    email: `user${counter}@example.com`,
    username: `user_${counter}`,
    passwordHash: 'not-a-real-hash',
    fullName: 'Test User',
    role: ROLE.USER,
    ...overrides,
  });
}

export const tokenFor = (user) => signAccessToken(user);
export const bearer = (token) => ({ Authorization: `Bearer ${token}` });