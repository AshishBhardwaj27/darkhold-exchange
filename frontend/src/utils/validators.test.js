import { describe, it, expect } from 'vitest';
import {
  validateEmail,
  validateUsername,
  validateFullName,
  validatePassword,
  passwordChecks,
} from './validators.js';

describe('validators', () => {
  it('email', () => {
    expect(validateEmail('')).toBe('Email is required');
    expect(validateEmail('not-an-email')).toBe('Enter a valid email address');
    expect(validateEmail('a@b')).toBe('Enter a valid email address');
    expect(validateEmail('  alice@example.com  ')).toBeNull();
  });

  it('username', () => {
    expect(validateUsername('')).toBe('Username is required');
    expect(validateUsername('ab')).not.toBeNull();
    expect(validateUsername('has space')).not.toBeNull();
    expect(validateUsername('a'.repeat(21))).not.toBeNull();
    expect(validateUsername('Alice_1')).toBeNull(); // case is normalised to lowercase later
  });

  it('full name', () => {
    expect(validateFullName(' ')).toBe('Full name is required');
    expect(validateFullName('A')).toBe('Full name must be at least 2 characters');
    expect(validateFullName('x'.repeat(81))).toBe('Full name must be at most 80 characters');
    expect(validateFullName('Alice Doe')).toBeNull();
  });

  it('password rules match the backend', () => {
    expect(validatePassword('')).toBe('Password is required');
    expect(validatePassword('Ab1')).not.toBeNull(); // too short
    expect(validatePassword('OnlyLetters')).not.toBeNull(); // no number
    expect(validatePassword('12345678')).not.toBeNull(); // no letter
    expect(validatePassword('a1'.repeat(40))).not.toBeNull(); // over 72 bytes
    expect(validatePassword('Passw0rd!x')).toBeNull();
  });

  it('passwordChecks reports each rule separately', () => {
    const byId = Object.fromEntries(passwordChecks('abc').map((check) => [check.id, check.ok]));
    expect(byId).toEqual({ length: false, letter: true, number: false, bytes: true });
  });
});