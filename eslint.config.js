// ================================================
// SnapID — ESLint Flat Config (CI Static Analysis)
// ================================================

module.exports = [
    {
        ignores: [
            'node_modules/**',
            'tmp_uploads/**',
            'uploads/**',
            'public/uploads/**',
            'scripts/migrate_mongo_to_mysql.js',
            'scripts/test_*.js',
            'scripts/replace_links.js',
            'scripts/make_*.js',
            'scripts/make-*.js',
            'fix-db*.js',
        ],
    },
    {
        files: ['server.js', 'config/**/*.js', 'models/**/*.js', 'middleware/**/*.js', 'utils/**/*.js', 'scripts/run-migrations.js', 'scripts/verify_e2e.js', 'tests/**/*.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'commonjs',
            globals: {
                require: 'readonly',
                module: 'readonly',
                exports: 'readonly',
                process: 'readonly',
                __dirname: 'readonly',
                __filename: 'readonly',
                Buffer: 'readonly',
                console: 'readonly',
                setTimeout: 'readonly',
                clearTimeout: 'readonly',
                setInterval: 'readonly',
                clearInterval: 'readonly',
                URL: 'readonly',
                URLSearchParams: 'readonly',
                fetch: 'readonly',
            },
        },
        rules: {
            'no-undef': 'error',
            'no-const-assign': 'error',
            'no-dupe-keys': 'error',
            'no-dupe-args': 'error',
            'no-unreachable': 'error',
            'no-debugger': 'error',
            'valid-typeof': 'error',
            'no-unused-vars': ['warn', { argsIgnorePattern: '^_|^next$|^req$|^res$' }],
        },
    },
    {
        files: ['public/assets/**/*.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'script',
            globals: {
                window: 'readonly',
                document: 'readonly',
                localStorage: 'readonly',
                navigator: 'readonly',
                fetch: 'readonly',
                FormData: 'readonly',
                URL: 'readonly',
                URLSearchParams: 'readonly',
                console: 'readonly',
                setTimeout: 'readonly',
                clearTimeout: 'readonly',
                setInterval: 'readonly',
                clearInterval: 'readonly',
            },
        },
        rules: {
            'no-undef': 'error',
            'no-const-assign': 'error',
            'no-dupe-keys': 'error',
            'no-unreachable': 'error',
            'no-debugger': 'error',
        },
    },
];
