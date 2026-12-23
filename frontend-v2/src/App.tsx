import { lazy, Suspense, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { GuestSignIn } from '@/components/layout/GuestSignIn'
import { InvitationEntry } from '@/components/layout/InvitationEntry'
import { routeInvitation } from '@/lib/invitations'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { SOCIALAPP_USER_KEY } from '@/lib/constants'
import { isElectronAppShell } from '@/lib/electron'
import { ElectronTitleBar } from './components/electron/ElectronTitleBar'
import { UpdaterNag } from '@/components/electron/UpdaterNag'
import { useAppStore } from '@/store/useAppStore'
import { scheduleVoiceModulePrefetch } from '@/lib/scheduleVoicePrefetch'
import { applyUiThemeToDocument } from '@/lib/uiTheme'

/** No usamos `react-router`: un solo árbol (`AppLayout`). Si en el futuro añades rutas en Electron con `file://`, usa `HashRouter` en lugar de `BrowserRouter`. */

const AppLayout = lazy(() => import('@/components/layout/AppLayout').then((module) => ({ default: module.AppLayout })))

function readStoredUsernameHint(): string {
  try {
    const raw = localStorage.getItem(SOCIALAPP_USER_KEY)
    if (!raw) return localStorage.getItem('session-display-name')?.trim() || ''
    const o = JSON.parse(raw) as { username?: string }
    return typeof o.username === 'string' ? o.username : ''
  } catch {
    return ''
  }
}

function App() {
  const initializeSession = useAppStore((s) => s.initializeSession)
  const sessionInitializing = useAppStore((s) => s.sessionInitializing)
  const sessionError = useAppStore((s) => s.sessionError)
  const needsUsername = useAppStore((s) => s.needsUsername)
  const initialBootDone = useAppStore((s) => s.initialBootDone)
  const uiTheme = useAppStore((s) => s.uiTheme)

  const [usernameInput, setUsernameInput] = useState(readStoredUsernameHint)

  useLayoutEffect(() => {
    applyUiThemeToDocument(uiTheme)
  }, [uiTheme])

  useEffect(() => {
    void initializeSession()
  }, [initializeSession])

  useEffect(() => {
    if (!initialBootDone) return
    return scheduleVoiceModulePrefetch()
  }, [initialBootDone])

  const showSpinner =
    sessionInitializing && !needsUsername && !initialBootDone

  let body: ReactNode

  if (showSpinner) {
    body = (
      <div className="bg-background text-muted-foreground flex min-h-0 flex-1 flex-col items-center justify-center gap-3 pt-safe pb-safe">
        <Loader2 className="text-primary size-10 motion-safe:animate-spin" aria-hidden />
        <p className="text-sm">Cargando sesión…</p>
      </div>
    )
  } else if (needsUsername) {
    body = (
      <GuestSignIn
        hasInvitation={Boolean(routeInvitation(window.location.pathname))}
        sessionError={sessionError}
        sessionInitializing={sessionInitializing}
        usernameInput={usernameInput}
        onSubmit={(username) => { void initializeSession({ interactiveUsername: username }) }}
        onUsernameChange={setUsernameInput}
        onAccountVerified={() => { void initializeSession() }}
      />
    )
  } else if (sessionError && !initialBootDone) {
    body = (
      <div className="bg-background flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-6 pt-safe pb-safe">
        <p className="text-destructive max-w-md text-center text-sm" role="alert">
          {sessionError}
        </p>
        <Button type="button" onClick={() => void initializeSession()}>
          Reintentar
        </Button>
      </div>
    )
  } else if (initialBootDone) {
    body = (
      <>
        <InvitationEntry />
        <Suspense fallback={<p role="status" className="text-muted-foreground m-auto px-4 py-6 text-sm">Abriendo Social Club.</p>}>
          <AppLayout />
        </Suspense>
      </>
    )
  } else {
    body = (
      <div className="bg-background text-muted-foreground flex min-h-0 flex-1 items-center justify-center pt-safe pb-safe text-sm">
        Preparando aplicación…
      </div>
    )
  }

  return (
    <>
      <div className="text-foreground flex h-[100dvh] max-h-[100dvh] min-h-0 w-full flex-col overflow-hidden">
        {/* Solo escritorio (preload expone `window.electronAPI`); en el navegador no hay barra personalizada. */}
        {isElectronAppShell() ? <ElectronTitleBar /> : null}
        <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">{body}</div>
      </div>
      <UpdaterNag />
      <Toaster theme="dark" />
    </>
  )
}

export default App
