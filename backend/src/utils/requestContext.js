/** Who/where a request came from, recorded in audit logs. */
export const requestContext = (req) => ({ ip: req.ip, requestId: req.id });