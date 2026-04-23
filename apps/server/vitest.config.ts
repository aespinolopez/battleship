import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    testTimeout: 10000,
  },
  resolve: {
    alias: {
      '@battleship/shared': path.resolve(__dirname, '../../packages/shared/src/index.ts'),
    },
  },
});
