import { AppError } from '../utils/AppError.js';

/** Use AFTER authenticate: authorize(ROLE.ADMIN) or authorize(ROLE.USER, ROLE.ADMIN). */
export function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return next(AppError.unauthorized());
    if (!allowedRoles.includes(req.user.role)) return next(AppError.forbidden());
    next();
  };
}