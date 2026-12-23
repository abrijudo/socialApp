import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createSupabaseBrowserClient } from '@/lib/supabase'
import { requestAccountCode, verifyAccountCode, type AccountMode } from '@/lib/recoverableAccount'

export function AccountCodeForm({ mode, onVerified }: { mode: AccountMode; onVerified?: () => void }) {
  const [email, setEmail] = useState('')
  const [token, setToken] = useState('')
  const [guestId, setGuestId] = useState<string | null>(null)
  const [stage, setStage] = useState<'email' | 'code' | 'done'>('email')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  if (stage === 'done') return <p role="status" className="text-sm">Correo confirmado. Ya puedes entrar con un código sin perder tu cuenta.</p>
  return (
    <form className="space-y-3" aria-label="Acceso por correo" aria-busy={busy} onSubmit={async (event) => {
      event.preventDefault()
      if (running.current) return
      running.current = true
      setBusy(true)
      setError('')
      try {
        const { auth } = await createSupabaseBrowserClient()
        if (stage === 'email') {
          setGuestId(await requestAccountCode(auth, mode, email))
          setStage('code')
        } else {
          await verifyAccountCode(auth, mode, email, token, guestId)
          setStage('done')
          onVerified?.()
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No pudimos completar el acceso por correo.')
      } finally {
        running.current = false
        setBusy(false)
      }
    }}>
      {stage === 'email' ? (
        <div className="space-y-2">
          <Label htmlFor={`account-email-${mode}`}>Correo electrónico</Label>
          <Input id={`account-email-${mode}`} type="email" autoComplete="email" required disabled={busy} value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
      ) : (
        <div className="space-y-2">
          <p role="status" className="text-sm">Si el mensaje llegó, introduce su código de un solo uso.</p>
          <Label htmlFor={`account-code-${mode}`}>Código del correo</Label>
          <Input id={`account-code-${mode}`} autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6,10}" required disabled={busy} value={token} onChange={(e) => setToken(e.target.value)} />
        </div>
      )}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? 'Un momento…' : stage === 'email' ? 'Enviar código' : 'Verificar código'}</Button>
        {stage === 'code' ? <Button type="button" variant="ghost" disabled={busy} onClick={() => { setToken(''); setError(''); setStage('email') }}>Cambiar correo o reenviar</Button> : null}
      </div>
    </form>
  )
}
