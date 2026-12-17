import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'dev-dist', 'playwright-report', 'test-results'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: { ecmaVersion: 2023, globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.name='parseFloat']", message: 'Use decimal.js for money and quantities.' },
        { selector: "CallExpression[callee.object.name='Number'][callee.property.name='parseFloat']", message: 'Use decimal.js for money and quantities.' },
        { selector: "CallExpression[callee.property.name='toFixed']", message: 'Use money helpers in lib/money.ts.' },
      ],
    },
  },
  {
    // decimal.js helpers: Decimal#toFixed is exact, not the float version.
    files: ['src/lib/money.ts', 'src/lib/format.ts', 'src/pos/totals.ts', 'src/**/*.test.ts', 'e2e/**'],
    rules: { 'no-restricted-syntax': 'off' },
  },
)
