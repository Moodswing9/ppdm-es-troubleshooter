const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  { ignores: ['node_modules/', 'playwright-report/', 'test-results/', 'screenshot.js'] },
  js.configs.recommended,
  {
    // Browser app: plain <script> files that share globals (data.js is loaded before app.js)
    files: ['js/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: { ...globals.browser },
    },
    rules: {
      // Top-level functions are called from inline onclick handlers in index.html
      'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none' }],
    },
  },
  {
    // app.js uses the data tables declared in data.js
    files: ['js/app.js'],
    languageOptions: { globals: { diagnosticScenarios: 'readonly', errorPatterns: 'readonly' } },
  },
  {
    files: ['tests/**/*.js', 'playwright.config.js', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node } },
  },
  {
    // Code inside page.evaluate() runs in the browser page, next to the app's globals
    files: ['tests/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        state: 'readonly', redactPII: 'readonly', runAiDiagnose: 'readonly',
        escapeHtml: 'readonly', errorPatterns: 'readonly',
      },
    },
  },
];
