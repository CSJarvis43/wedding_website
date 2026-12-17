// @vitest-environment node
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

// Lints source text with the project's real ESLint config, as if it were a
// component file, and returns the messages for the hard-coded-color rule.
async function colorErrors(
  code: string,
  filePath = 'src/components/Fixture.tsx',
) {
  const eslint = new ESLint({ overrideConfigFile: 'eslint.config.js' })
  const [result] = await eslint.lintText(code, { filePath })
  return result.messages.filter((m) => m.ruleId === 'no-restricted-syntax')
}

describe('hard-coded color lint rule', () => {
  it.each([
    ['a hex string', `export const c = '#A9573A'`],
    ['a short hex string', `export const c = '#fff'`],
    ['a hex with alpha', `export const c = '#C3B1E1cc'`],
    ['a hex in a template string', 'export const c = `border-[#C3B1E1]`'],
    [
      'an arbitrary hex Tailwind class',
      `export const C = () => <p className="bg-[#C3B1E1]" />`,
    ],
    [
      'an arbitrary rgb Tailwind class',
      `export const C = () => <p className="text-[rgb(1,2,3)]" />`,
    ],
    [
      'an arbitrary oklch Tailwind class',
      `export const C = () => <p className="bg-[oklch(0.5_0.1_200)]" />`,
    ],
    ['a color function string', `export const c = 'rgb(1, 2, 3)'`],
  ])('rejects %s', async (_name, code) => {
    expect(await colorErrors(code)).not.toHaveLength(0)
  })

  it.each([
    [
      'token utility classes',
      `export const C = () => <p className="bg-lilac text-ink" />`,
    ],
    ['a CSS variable', `export const c = 'var(--color-lilac)'`],
    [
      'a non-color arbitrary value',
      `export const C = () => <p className="min-h-[52px]" />`,
    ],
    ['a URL fragment', `export const c = '/rsvp#details'`],
    ['a hex-looking URL fragment', `export const c = '/rsvp#face'`],
    ['an id selector word', `export const c = 'section#main'`],
  ])('allows %s', async (_name, code) => {
    expect(await colorErrors(code)).toHaveLength(0)
  })

  it('does not apply to test files', async () => {
    expect(
      await colorErrors(
        `export const c = '#A9573A'`,
        'src/components/Fixture.test.tsx',
      ),
    ).toHaveLength(0)
  })
})
