import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const config = [
  { ignores: ['.next/**', '.next-sandbox/**', 'node_modules/**', 'public/**', 'next-env.d.ts', '.local/**'] },
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      // Product art is local SVG served as-is; next/image adds nothing for it.
      '@next/next/no-img-element': 'off',
      // Screens here load their data on mount from the server and from localStorage
      // (the cart), both external systems. That is what this rule flags, so it is off.
      'react-hooks/set-state-in-effect': 'off',
    },
  },
];

export default config;
