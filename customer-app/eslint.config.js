// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    // Test files use probe components that write hook output to module-level
    // refs during render so assertions can read it. This is a deliberate,
    // test-only capture pattern, not production rendering, so the react-hooks
    // purity rules do not apply here.
    files: ['**/__tests__/**/*.{ts,tsx}', '**/*.test.{ts,tsx}'],
    rules: {
      'react-hooks/globals': 'off',
      'react-hooks/immutability': 'off',
    },
  },
]);
