import * as authService from './auth.service.js';

export async function register(req, res) {
  const result = await authService.register(req.validated.body);
  res.status(201).json(result);
}

export async function login(req, res) {
  res.json(await authService.login(req.validated.body));
}

export async function logout(req, res) {
  await authService.logout(req.user.id);
  res.status(204).end();
}

export async function me(req, res) {
  res.json({ user: req.user });
}