import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // These replace .env during tests so tests never depend on your local .env
    env: {
      NODE_ENV: 'test',
      MONGODB_URI: 'mongodb://localhost:27017/darkhold_test?directConnection=true',
      LOG_LEVEL: 'silent',
    },
  },
});