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
