import { describe, expect, it } from 'vitest'
import { shouldUseChromeDesktopMediaForKind } from '@/components/voice/electronCaptureIsolation'

describe('electronCaptureIsolation', () => {
  it('usa solo chrome desktop GUM para ventana (aislamiento tipo pestaña)', () => {
    expect(shouldUseChromeDesktopMediaForKind('window')).toBe(true)
    expect(shouldUseChromeDesktopMediaForKind('screen')).toBe(false)
  })
})
