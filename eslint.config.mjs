import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/coverage/**',
      '**/next-env.d.ts',
      '**/generated/**',
      '**/playwright-report/**',
      '.github/modernize/**',
      '**/test-results/**',
      '.claude/**',
      '.agents/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: { module: 'writable' } },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly' } },
  },
  {
    files: ['apps/**/*.{ts,tsx}'],
    rules: {
      'no-console': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // ENGINEERING_STANDARDS §2: the environment is read only in core/config.
    files: ['apps/api/**/*.ts'],
    ignores: ['apps/api/src/core/config/**'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'process', property: 'env', message: 'Read config from core/config.' },
      ],
    },
  },
  {
    // Feature006 §5.2: raw colours live only in styles/tokens.css. Use var(--token) or a Tailwind name.
    files: ['apps/web/**/*.{ts,tsx,mts}'],
    ignores: ['apps/web/tests/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'Literal[value=/#[0-9a-fA-F]{3,8}\\b|\\b(rgba?|hsla?|oklch|oklab|lab|lch|color-mix|color)\\(/]',
          message: 'No raw colours outside styles/tokens.css; use a design token.',
        },
        {
          selector:
            'TemplateElement[value.raw=/#[0-9a-fA-F]{3,8}\\b|\\b(rgba?|hsla?|oklch|oklab|lab|lch|color-mix|color)\\(/]',
          message: 'No raw colours outside styles/tokens.css; use a design token.',
        },
      ],
    },
  },
  {
    // The web app reads the environment only in lib/config.ts (mirrors the API rule above).
    files: ['apps/web/**/*.{ts,tsx,mts}'],
    ignores: ['apps/web/lib/config.ts', 'apps/web/tests/**', 'apps/web/*.config.*'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'process', property: 'env', message: 'Read config from lib/config.ts.' },
      ],
    },
  },
  prettier,
);
