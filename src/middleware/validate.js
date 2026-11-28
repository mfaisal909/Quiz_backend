import { validationResult } from 'express-validator';
import ApiError from '../utils/ApiError.js';

export function validate(req, _res, next) {
  const errors = validationResult(req);
  if (errors.isEmpty()) return next();

  const details = errors.array().map((error) => ({
    field: error.path,
    message: error.msg
  }));

  return next(new ApiError(422, details[0]?.message || 'Validation failed', details));
}
