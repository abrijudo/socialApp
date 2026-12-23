/**
 * Windows distributions do not currently have an Authenticode publisher identity.
 * Keep its updater off until packaging and the trusted publisher are configured.
 * This gates loading the updater too: no handler, scheduled check or install-on-quit.
 */
export function initializePackagedUpdater({ isPackaged, platform, setup }) {
  if (!isPackaged || platform === 'win32') return false
  setup()
  return true
}
