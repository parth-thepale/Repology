import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    // Cap worker processes so parallel JSDOM initialization and module evaluation do not thrash CPU
    maxWorkers: 4,
  },
});
