import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { apiGetJson, apiPostJson } from '@/lib/api'
import { useAppStore } from '@/store/useAppStore'
import type { BootstrapPayload } from '@/types/models'

export function CreateFirstServer() {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<string | null>(null)
  const inFlight = useRef(false)

  return (
    <form className="shrink-0 space-y-2 border-b border-border bg-card px-4 py-3"
      aria-label="Crear tu servidor" aria-busy={busy}
      onSubmit={async (event) => {
        event.preventDefault()
        if (inFlight.current) return
        const title = name.trim()
        if (title.length < 2 || title.length > 40) {
          setError('El nombre del servidor debe tener entre 2 y 40 caracteres.')
          return
        }
        const { accessToken, userId, username } = useAppStore.getState()
        if (!accessToken) return
        inFlight.current = true
        setBusy(true)
        setError('')
        let serverId = created
        try {
          if (!serverId) {
            const result = await apiPostJson<{ serverId: string }>('/api/servers', accessToken, { name: title })
            serverId = result.serverId
            if (!serverId) throw new Error('No se pudo confirmar la creación de tu servidor.')
            setCreated(serverId)
          }
          const query = new URLSearchParams({ username, serverId })
          const payload = await apiGetJson<BootstrapPayload>(`/api/bootstrap?${query}`, accessToken)
          if (payload.server?.id !== serverId) throw new Error('El servidor no pudo abrirse.')
          const state = useAppStore.getState()
          if (state.userId === userId) state.applyBootstrap(payload)
        } catch {
          setError(serverId
            ? 'Tu servidor está creado, pero no se pudo abrir. Pulsa Reintentar.'
            : 'No se pudo confirmar la creación. Recarga para comprobar si tu servidor ya aparece.')
        } finally {
          inFlight.current = false
          setBusy(false)
        }
      }}
    >
      <Label htmlFor="first-server-name">Nombre de tu servidor</Label>
      <div className="flex flex-wrap gap-2 sm:flex-nowrap">
        <Input id="first-server-name" placeholder="Mi grupo" minLength={2} maxLength={40}
          value={name} onChange={(event) => setName(event.target.value)} disabled={busy || !!created} />
        <Button type="submit" disabled={busy || name.trim().length < 2 || Boolean(error && !created)}>
          {busy ? 'Preparando…' : created ? 'Reintentar' : 'Crear mi servidor'}
        </Button>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </form>
  )
}
