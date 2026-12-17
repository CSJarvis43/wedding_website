import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
      prettier,
    ],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.browser,
    },
  },
  {
    // shadcn components export their variants (e.g. buttonVariants) next to
    // the component. That is the upstream pattern, so don't fight it.
    files: ['src/components/ui/**/*.{ts,tsx}'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
  {
    // Colors come from the style guide's tokens (docs/design/STYLE_GUIDE.md),
    // never a literal. Tests may use literals, e.g. as lint fixtures.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          // '#A9573A', '#fff', 'bg-[#C3B1E1]', 'color: #fff'. Not copy like 'Table #100'
          // or URL fragments like '/rsvp#face'.
          selector:
            'Literal[value=/(?:^|[\\[(:,])\\s*#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\\w-])/]',
          message:
            'Hard-coded hex color. Use a style guide token (e.g. bg-lilac, text-ink). See docs/design/STYLE_GUIDE.md.',
        },
        {
          selector:
            'TemplateElement[value.raw=/(?:^|[\\[(:,])\\s*#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\\w-])/]',
          message:
            'Hard-coded hex color. Use a style guide token (e.g. bg-lilac, text-ink). See docs/design/STYLE_GUIDE.md.',
        },
        {
          // 'rgb(1, 2, 3)', 'bg-[oklch(0.5_0.1_200)]'.
          selector: 'Literal[value=/\\b(?:rgba?|hsla?|hwb|oklch|oklab)\\(/]',
          message:
            'Hard-coded color function. Use a style guide token (e.g. bg-lilac, text-ink). See docs/design/STYLE_GUIDE.md.',
        },
        {
          selector:
            'TemplateElement[value.raw=/\\b(?:rgba?|hsla?|hwb|oklch|oklab)\\(/]',
          message:
            'Hard-coded color function. Use a style guide token (e.g. bg-lilac, text-ink). See docs/design/STYLE_GUIDE.md.',
        },
      ],
    },
  },
])
