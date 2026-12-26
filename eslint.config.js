import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import vue from 'eslint-plugin-vue'
import tseslint from 'typescript-eslint'

export default defineConfig(
  globalIgnores(['dist/', '**/dist/', 'coverage/', '.artifacts/']),
  js.configs.recommended,
  tseslint.configs.recommended,
  vue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    files: ['packages/sdk/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          group: ['vue', 'vue/*'],
          message: 'packages/sdk is framework-neutral and must not import Vue.',
        }],
      }],
    },
  },
  {
    files: ['packages/design/**/*.{ts,vue}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          group: ['@sao-vue/sdk', '@sao-vue/sdk/*', '@sao-vue/client', '@sao-vue/client/*'],
          message: 'packages/design must stay independent of SDK and application code.',
        }],
      }],
    },
  },
  {
    files: ['packages/app-inventory/**/*.{ts,vue}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          group: ['@sao-vue/client', '@sao-vue/client/*'],
          message: 'packages/app-inventory must stay independent of packages/client.',
        }],
      }],
    },
  },
  {
    files: ['test-rig/**/*.mjs'],
    languageOptions: {
      globals: { console: 'readonly', URL: 'readonly' },
    },
  },
  {
    files: ['test-rig/**/*.cjs'],
    languageOptions: {
      globals: { module: 'readonly', require: 'readonly' },
    },
  },
)
