export const BENCHMARK_DB_NAME = 'darkhold_bench';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function extractHostname(hostPort) {
  const trimmed = hostPort.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx === -1) return '';
    return trimmed.slice(0, closeIdx + 1);
  }
  const colonIdx = trimmed.indexOf(':');
  return colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx);
}

/**
 * Parses a standard mongodb:// URI and extracts hosts and database name.
 * Rejects mongodb+srv:// and malformed URIs.
 */
export function parseMongoUri(uri) {
  if (typeof uri !== 'string' || uri.trim().length === 0) {
    throw new Error('Refusing benchmark DB operation: MONGODB_URI is empty.');
  }
  const trimmed = uri.trim();
  if (!trimmed.startsWith('mongodb://')) {
    throw new Error(`Refusing benchmark DB operation: URI must use local mongodb:// scheme (got "${trimmed}").`);
  }

  const withoutScheme = trimmed.slice('mongodb://'.length);
  const queryIdx = withoutScheme.indexOf('?');
  const beforeQuery = queryIdx === -1 ? withoutScheme : withoutScheme.slice(0, queryIdx);
  const slashIdx = beforeQuery.indexOf('/');
  const authority = slashIdx === -1 ? beforeQuery : beforeQuery.slice(0, slashIdx);
  const rawDbPath = slashIdx === -1 ? '' : beforeQuery.slice(slashIdx + 1);
  const dbName = rawDbPath.split('/')[0].trim();

  const atIdx = authority.lastIndexOf('@');
  const hostsPart = atIdx === -1 ? authority : authority.slice(atIdx + 1);
  const hosts = hostsPart
    .split(',')
    .map(extractHostname)
    .filter(Boolean);

  if (hosts.length === 0) {
    throw new Error('Refusing benchmark DB operation: could not resolve MongoDB host from MONGODB_URI.');
  }

  return { hosts, dbName };
}

/**
 * Ensures the configured MONGODB_URI points strictly to a local host and the dedicated `darkhold_bench` database.
 */
export function assertSafeBenchmarkUri(uri) {
  const { hosts, dbName } = parseMongoUri(uri);
  const nonLocal = hosts.filter((host) => !LOCAL_HOSTS.has(host));
  if (nonLocal.length > 0) {
    throw new Error(
      `Refusing benchmark DB operation: non-local host(s) not allowed (${nonLocal.join(', ')}).`
    );
  }
  if (dbName !== BENCHMARK_DB_NAME) {
    throw new Error(
      `Refusing benchmark DB operation on "${dbName || '(none)'}": database must be exactly "${BENCHMARK_DB_NAME}".`
    );
  }
  return { hosts, dbName };
}

/**
 * Validates both the resolved URI (when provided) and the live Mongoose connection database name
 * before any destructive benchmark setup or scratch writes run.
 */
export function assertSafeBenchmarkConnection(connectionName, uri) {
  if (uri !== undefined) {
    assertSafeBenchmarkUri(uri);
  }
  if (connectionName !== BENCHMARK_DB_NAME) {
    throw new Error(
      `Refusing to modify database "${connectionName || '(unknown)'}": benchmark operations require "${BENCHMARK_DB_NAME}".`
    );
  }
}
