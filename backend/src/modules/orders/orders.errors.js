import { AppError } from '../../utils/AppError.js';

// "The database and the engine disagree": a bug or corruption. Never shown to clients as-is.
export const divergence = (message, details) => new AppError(500, 'STATE_DIVERGENCE', message, details);