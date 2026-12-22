import mainConfig from '@gravity-ui/eslint-config';
import importOrderConfig from '@gravity-ui/eslint-config/import-order';
import prettierConfig from '@gravity-ui/eslint-config/prettier';
import globals from 'globals';

export default [
    {ignores: ['dist/**', 'node_modules/**']},
    ...mainConfig,
    ...prettierConfig,
    ...importOrderConfig,
    {
        files: ['src/**/*.ts'],
        rules: {
            curly: ['error', 'all'],
            'stylistic/padding-line-between-statements': [
                'error',
                {blankLine: 'always', prev: '*', next: ['if', 'for', 'while', 'try', 'switch']},
                {blankLine: 'always', prev: ['if', 'for', 'while', 'try', 'switch'], next: '*'},
                {blankLine: 'always', prev: ['const', 'let'], next: '*'},
                {blankLine: 'any', prev: ['const', 'let'], next: ['const', 'let']},
            ],
        },
    },
    {
        languageOptions: {
            globals: {
                ...globals.node,
            },
        },
    },
];
