// These give faster feedback only. The server enforces the real rules and has the last word.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateEmail(value) {
  const email = value.trim();
  if (!email) return 'Email is required';
  if (email.length > 254 || !EMAIL.test(email)) return 'Enter a valid email address';
  return null;
}

export function validateUsername(value) {
  const username = value.trim().toLowerCase();
  if (!username) return 'Username is required';
  if (!/^[a-z0-9_]{3,20}$/.test(username)) return 'Use 3-20 letters, numbers or underscores';
  return null;
}

export function validateFullName(value) {
  const name = value.trim();
  if (!name) return 'Full name is required';
  if (name.length < 2) return 'Full name must be at least 2 characters';
  if (name.length > 80) return 'Full name must be at most 80 characters';
  return null;
}

export function passwordChecks(password) {
  return [
    { id: 'length', label: 'At least 8 characters', ok: password.length >= 8 },
    { id: 'letter', label: 'Contains a letter', ok: /[A-Za-z]/.test(password) },
    { id: 'number', label: 'Contains a number', ok: /[0-9]/.test(password) },
    { id: 'bytes', label: 'At most 72 bytes', ok: new TextEncoder().encode(password).length <= 72 },
  ];
}

export function validatePassword(password) {
  if (!password) return 'Password is required';
  const failed = passwordChecks(password).find((check) => !check.ok);
  return failed ? `Password needs: ${failed.label.toLowerCase()}` : null;
}