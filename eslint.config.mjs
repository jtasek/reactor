import js from '@eslint/js';
import globals from 'globals';
import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import reactPlugin from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import importPlugin from 'eslint-plugin-import';
import vitestPlugin from '@vitest/eslint-plugin';
import security from 'eslint-plugin-security';
import prettierRecommended from 'eslint-plugin-prettier/recommended';

export default [
    {
        ignores: [
            'dist/**',
            'dist-preview/**',
            'node_modules/**',
            'static/**',
            '**/*.css.d.ts',
            'test-results/**',
            'playwright-report/**'
        ]
    },
    js.configs.recommended,
    {
        files: [
            'src/**/*.{ts,tsx,js,jsx}',
            'tests/**/*.ts',
            'server/**/*.ts',
            'scripts/**/*.ts',
            '*.{ts,mts}'
        ],
        languageOptions: {
            parser: tsParser,
            parserOptions: {
                ecmaVersion: 2022,
                sourceType: 'module',
                ecmaFeatures: { jsx: true }
            },
            globals: {
                ...globals.browser,
                ...globals.node,
                module: 'readonly'
            }
        },
        plugins: {
            '@typescript-eslint': tsPlugin,
            react: reactPlugin,
            'react-hooks': reactHooks,
            'jsx-a11y': jsxA11y,
            import: importPlugin,
            security
        },
        settings: {
            react: { version: 'detect' },
            'import/resolver': {
                node: {
                    extensions: ['.js', '.jsx', '.ts', '.tsx'],
                    paths: ['./src']
                }
            }
        },
        rules: {
            ...tsPlugin.configs.recommended.rules,
            ...reactPlugin.configs.recommended.rules,
            ...jsxA11y.configs.recommended.rules,
            'no-undef': 'off',
            curly: 'warn',
            'import/extensions': [
                'error',
                { ts: 'never', tsx: 'never', ejs: 'always', jsx: 'never', js: 'never' }
            ],
            'import/prefer-default-export': 'off',
            'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
            'no-else-return': 'warn',
            'no-invalid-this': 'off',
            'no-useless-return': 'warn',
            'no-use-before-define': 'off',
            'prefer-const': ['warn', { destructuring: 'all' }],
            'prefer-template': 'warn',
            quotes: ['error', 'single'],
            'react/jsx-filename-extension': ['warn', { extensions: ['.tsx', '.jsx'] }],
            'react/prop-types': 'off',
            'react/react-in-jsx-scope': 'off',
            'react-hooks/rules-of-hooks': 'error',
            'react-hooks/exhaustive-deps': 'warn',
            'security/detect-bidi-characters': 'error',
            'security/detect-buffer-noassert': 'error',
            'security/detect-disable-mustache-escape': 'error',
            'security/detect-eval-with-expression': 'error',
            'security/detect-new-buffer': 'error',
            'security/detect-no-csrf-before-method-override': 'error',
            'security/detect-pseudoRandomBytes': 'error',
            semi: ['error', 'always']
        }
    },
    {
        files: ['src/**/__tests__/**', 'src/**/*.{test,spec}.{ts,tsx}'],
        plugins: { vitest: vitestPlugin },
        languageOptions: {
            globals: { ...vitestPlugin.environments.env.globals }
        },
        rules: {
            ...vitestPlugin.configs.recommended.rules
        }
    },
    {
        files: ['*.mjs', 'scripts/**/*.mjs'],
        languageOptions: { globals: globals.node }
    },
    {
        // The store loads at startup; the editor provides these as it loads (`editorHelpers`).
        files: [
            'src/app/actions/**',
            'src/app/computed/**',
            'src/app/services/**',
            'src/events/actions/**',
            'src/app/{effects,hooks,index,state}.ts'
        ],
        rules: {
            '@typescript-eslint/no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: [
                                '**/snapping',
                                '**/alignment',
                                '**/app/clipboard',
                                '../clipboard',
                                '**/operationBatches',
                                '**/variableAliases',
                                '**/variableDimensionEdits',
                                '**/designTokenInterchange'
                            ],
                            allowTypeImports: true,
                            message: 'Only the editor runs it: reach it through editorHelpers().'
                        }
                    ]
                }
            ]
        }
    },
    {
        // CI runs on Linux; a macOS-only folder fails the test there.
        files: ['tests/**'],
        rules: {
            'no-restricted-syntax': [
                'error',
                {
                    selector: 'Literal[value=/^\\/private\\/tmp\\//]',
                    message:
                        'Write test files under test-results/ or os.tmpdir(), not /private/tmp.'
                }
            ]
        }
    },
    {
        // Node runs the server's and scripts' TypeScript as it is, so their imports name the files.
        // The server also runs src/shared as it is.
        files: ['server/**/*.ts', 'server*.ts', 'scripts/**/*.ts', 'src/shared/**/*.ts'],
        rules: { 'import/extensions': ['error', 'ignorePackages'] }
    },
    prettierRecommended
];
