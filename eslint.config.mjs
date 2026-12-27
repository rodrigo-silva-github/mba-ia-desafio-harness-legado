// ESLint flat config dos gates do Balcão (G2).
//
// Cobre api/ e web/ com typescript-eslint e acusa, no mínimo, variável/import
// sem uso e `any` explícito. Nenhum arquivo de api/src ou web/src é excluído:
// só ficam de fora pastas que não são código da regra (node_modules, dist,
// kit-gates/, gates/) — nunca src.
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    // Exclusões estruturais: nada de api/src nem web/src entra aqui.
    ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**', 'kit-gates/**', 'gates/**', '**/*.modelo'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parserOptions: { ecmaVersion: 2022, sourceType: 'module', ecmaFeatures: { jsx: true } },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { args: 'after-used', argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': 'off',
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      // testes podem ter helpers "não usados" por natureza
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
)
