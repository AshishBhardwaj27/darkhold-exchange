import { AppError } from '../utils/AppError.js';

function formatIssue(location, issue) {
  // Unknown keys are reported on the object itself, so name the keys instead.
  const field =
    issue.code === 'unrecognized_keys' ? issue.keys.join(', ') : issue.path.join('.');
  return { location, field, message: issue.message };
}

/**
 * validate({ body, query, params }) checks each part of the request against a Zod schema.
 * On success the CLEANED values are placed on req.validated (we never trust raw req.body).
 * On failure, one 400 error lists every problem.
 */
export function validate(schemas) {
  return (req, res, next) => {
    const validated = {};
    const problems = [];

    for (const location of ['body', 'query', 'params']) {
      const schema = schemas[location];
      if (!schema) continue;

      // Express 5 leaves req.body undefined when there is no body.
      const input = location === 'body' ? (req.body ?? {}) : req[location];
      const result = schema.safeParse(input);

      if (result.success) validated[location] = result.data;
      else problems.push(...result.error.issues.map((issue) => formatIssue(location, issue)));
    }

    if (problems.length > 0) return next(AppError.validation(problems));

    req.validated = validated;
    next();
  };
}