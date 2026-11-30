import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({ resolve: { alias: { '@': resolve('apps/desktop/src/renderer') } }, test: { include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'], environment: 'node', testTimeout: 30000 } });
