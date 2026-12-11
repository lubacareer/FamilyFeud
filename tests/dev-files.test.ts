import { resolve } from 'node:path'
import { isFileLoadingAllowed, normalizePath, resolveConfig } from 'vite'
import { expect, it } from 'vitest'
import { devFileDeny } from '../server/devFiles'

it('serves client files inside a checkout with a data ancestor and literal brackets', async () => {
  const root = normalizePath(resolve('data', 'workspace[1]'))
  const config = await resolveConfig(
    {
      root,
      configFile: false,
      server: { fs: { allow: [root], deny: devFileDeny(root) } },
    },
    'serve',
  )
  expect(isFileLoadingAllowed(config, root + '/client/font.woff2')).toBe(true)
  expect(isFileLoadingAllowed(config, root + '/data/questions.json')).toBe(
    false,
  )
  expect(isFileLoadingAllowed(config, root + '/server/main.ts')).toBe(false)
})
