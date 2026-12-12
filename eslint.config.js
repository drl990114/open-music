import js from '@eslint/js';
import ts from 'typescript-eslint';
import globals from 'globals';
// Keep process boundaries enforceable without making shared code depend on Electron.
function restrictImports(files, groups) {
  return { files, rules: {
    'no-restricted-imports': ['error', { patterns: groups.map(group => ({ group, message: 'Use shared contracts or a platform-neutral package.' })) }],
  } };
}

export default ts.config(
  { ignores: ['public/**', '**/node_modules/**', 'out/**', 'dist/**', 'release/**', 'coverage/**', 'apps/website/**'] },
  js.configs.recommended,
  restrictImports(['apps/desktop/src/renderer/**/*.{ts,tsx}'], [
    ['**/backend/**', '**/main/**', '**/preload/**', '**/shared/backend-contracts', '**/shared/workspace-paths'],
    ['node:*', 'electron', 'better-sqlite3', '@local-score/music-generation-node', '@local-score/music-generation-node/**'],
  ]),
  restrictImports(['apps/desktop/src/backend/**/*.ts'], [
    ['**/main/**', '**/preload/**', '**/renderer/**', 'electron', '@local-score/player-ui', '@local-score/player-ui/**'],
  ]),
  restrictImports(['apps/desktop/src/main/**/*.ts'], [
    ['**/renderer/**', '**/preload/**', '**/backend/**', '!**/backend/worker?modulePath'],
  ]),
  restrictImports(['apps/desktop/src/{preload,shared}/**/*.ts'], [
    ['**/main/**', '**/backend/**', '**/renderer/**'],
  ]),
  restrictImports(['packages/engine/src/**/*.ts'], [['@local-score/*', '@local-score/**', '@openmusic/*', 'node:*', 'electron']]),
  ...ts.configs.recommended,
  { languageOptions: { globals: { ...globals.browser, ...globals.node, ...globals.worker } }, rules: {
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true }],
    'no-empty': ['error', { allowEmptyCatch: true }],
  } },
);
