import * as usersService from './users.service.js';

export async function getMe(req, res) {
  res.json({ user: await usersService.getProfile(req.user.id) });
}

export async function updateMe(req, res) {
  res.json({ user: await usersService.updateProfile(req.user.id, req.validated.body) });
}