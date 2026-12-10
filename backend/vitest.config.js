import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Integration tests share one real test database, so test FILES run one at a time.
    fileParallelism: false,
    // These replace .env during tests so tests never depend on your local .env
    env: {
      NODE_ENV: 'test',
      MONGODB_URI: 'mongodb://localhost:27017/darkhold_test?directConnection=true',
      LOG_LEVEL: 'silent',
      JWT_SECRET: 'test-secret-test-secret-test-secret-123456',
      JWT_EXPIRES_IN: '1h',
      BCRYPT_ROUNDS: '4',
      CORS_ORIGIN: 'http://localhost:5173',
      RATE_LIMIT_MAX: '100000',
      AUTH_RATE_LIMIT_MAX: '100000',
    },
  },
});