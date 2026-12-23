import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { initializePackagedUpdater } from './update-policy.mjs'

describe('desktop updater policy', () => {
  it('does not initialize the updater for packaged Windows builds', () => {
    const setup = () => assert.fail('Windows updater initialized')
    assert.equal(initializePackagedUpdater({ isPackaged: true, platform: 'win32', setup }), false)
  })

  it('does not initialize development builds', () => {
    const setup = () => assert.fail('Development updater initialized')
    assert.equal(initializePackagedUpdater({ isPackaged: false, platform: 'darwin', setup }), false)
  })

  for (const platform of ['darwin', 'linux']) {
    it('retains existing behavior on packaged ' + platform, () => {
      let calls = 0
      const setup = () => { calls++ }
      assert.equal(initializePackagedUpdater({ isPackaged: true, platform, setup }), true)
      assert.equal(calls, 1)
    })
  }
})
