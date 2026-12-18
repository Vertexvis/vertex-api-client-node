import vertexvis from '@vertexvis/eslint-config-vertexvis-typescript';
import prettier from 'eslint-plugin-prettier';
import promise from 'eslint-plugin-promise';
import tsdoc from 'eslint-plugin-tsdoc';

export default [
  { ignores: ['coverage/**', 'dist/**', 'docs/**'] },
  ...vertexvis,
  promise.configs['flat/recommended'],
  {
    files: ['**/*.ts'],
    languageOptions: {
      ecmaVersion: 2020,
      parserOptions: { project: './tsconfig.json' },
    },
    plugins: { tsdoc },
    rules: {
      '@typescript-eslint/no-floating-promises': 'warn',
      'no-await-in-loop': 'warn',
      'no-return-await': 'warn',
      'require-await': 'warn',
      'simple-import-sort/imports': 'warn',
      'tsdoc/syntax': 'error',
    },
  },
  { plugins: { prettier }, rules: { 'prettier/prettier': 'error' } },
];
