import {Config} from '@oclif/core'
import {expect, it, vi} from 'vitest'

import {testConfig} from './helpers/command'

it('finishes oclif discovery before the first command starts capturing output', async () => {
  const load = vi.spyOn(Config, 'load')
  try {
    const [first, second] = await Promise.all([testConfig(), testConfig()])
    expect(load.mock.calls.length).toBe(0)
    expect(first).toBe(second)
  } finally {
    load.mockRestore()
  }
})
