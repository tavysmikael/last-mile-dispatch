import tseslint from 'typescript-eslint';

export default [
  { ignores: ['**/dist/**', '**/ios/**', '**/android/**', '**/node_modules/**', '**/.expo/**', '.venv*/**'] },
  ...tseslint.configs.recommended,
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] } },
];
