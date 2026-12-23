import { useRef, useState } from 'react'
import { CreateFirstServer } from './CreateFirstServer'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { acceptInvitation, invitationInput, routeInvitation } from '@/lib/invitations'
import { useAppStore } from '@/store/useAppStore'

export function InvitationEntry() {
  const [routeCode, setRouteCode] = useState(() => routeInvitation(window.location.pathname))
  const [input, setInput] = useState(() => routeCode ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [accepted, setAccepted] = useState('')
  const inFlight = useRef(false)
  const hasServer = useAppStore((s) => s.servers.length > 0)
  if (hasServer && !routeCode && !accepted) return null

  return (
    <>
    {!hasServer && !routeCode ? <CreateFirstServer /> : null}
    <form
      className="shrink-0 space-y-2 border-b border-border bg-card px-4 py-3"
      aria-label="Invitación a un servidor"
      aria-busy={busy}
      onSubmit={async (event) => {
        event.preventDefault()
        if (inFlight.current) return
        const code = invitationInput(input)
        if (!code) {
          setError('Introduce un código o un enlace de invitación válido.')
          return
        }
        const { accessToken, userId, username } = useAppStore.getState()
        if (!accessToken) {
          setError('Inicia sesión antes de aceptar la invitación.')
          return
        }
        inFlight.current = true
        setBusy(true)
        setError('')
        try {
          const payload = await acceptInvitation(code, accessToken, username)
          const state = useAppStore.getState()
          if (state.userId !== userId) return
          state.applyBootstrap(payload)
          if (routeInvitation(window.location.pathname)) window.history.replaceState(window.history.state, '', '/')
          setRouteCode(null)
          setAccepted(payload.server?.name ?? 'tu servidor')
        } catch (e) {
          setError(e instanceof Error ? e.message : 'No se pudo aceptar la invitación.')
        } finally {
          inFlight.current = false
          setBusy(false)
        }
      }}
    >
      {accepted ? (
        <div className="flex items-center justify-between gap-2">
          <p role="status">Ya estás en {accepted}.</p>
          <Button type="button" variant="ghost" onClick={() => setAccepted('')}>Cerrar aviso</Button>
        </div>
      ) : (
        <>
          <Label htmlFor="server-invite">Código o enlace de invitación</Label>
          <div className="flex flex-wrap gap-2 sm:flex-nowrap">
            <Input id="server-invite" autoCapitalize="none" spellCheck={false} value={input} disabled={busy} onChange={(event) => setInput(event.target.value)} />
            <Button type="submit" disabled={busy || !input.trim()}>
              {busy ? 'Aceptando…' : error ? 'Reintentar' : 'Aceptar invitación'}
            </Button>
          </div>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        </>
      )}
    </form>
    </>
  )
}
