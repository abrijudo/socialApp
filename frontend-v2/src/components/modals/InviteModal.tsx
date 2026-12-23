import { useRef, useState } from 'react'
import { Check, Copy, Loader2 } from 'lucide-react'
import { apiPostJson } from '@/lib/api'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from 'sonner'
import { useAppStore } from '@/store/useAppStore'

export type InviteModalProps = {
  isOpen: boolean
  onClose: () => void
  serverId: string
}

type InvitationResponse = {
  code?: string
  url?: string
}

function buildJoinUrl(code: string): string {
  if (typeof window === 'undefined') return `/join/${code}`
  return `${window.location.origin}/join/${code}`
}

export function InviteModal({ isOpen, onClose, serverId }: InviteModalProps) {
  const accessToken = useAppStore((s) => s.accessToken)
  const [inviteUrl, setInviteUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const requestId = useRef(0)
  const pendingRequest = useRef(false)

  async function handleGenerate() {
    if (!serverId || !accessToken || pendingRequest.current) return
    const id = ++requestId.current
    pendingRequest.current = true
    setLoading(true)
    setError(null)
    setCopied(false)
    try {
      const res = await apiPostJson<InvitationResponse>(
        `/api/servers/${serverId}/invitations`,
        accessToken,
        { expiresInHours: 24, maxUses: 5 },
      )
      if (requestId.current !== id) return
      const url = res.url || (res.code ? buildJoinUrl(res.code) : '')
      if (!url) throw new Error('El servidor no devolvió un enlace.')
      setInviteUrl(url)
    } catch (e) {
      if (requestId.current === id) setError(e instanceof Error ? e.message : 'No se pudo crear la invitación.')
    } finally {
      if (requestId.current === id) {
        pendingRequest.current = false
        setLoading(false)
      }
    }
  }

  async function handleCopy() {
    if (!inviteUrl || !navigator.clipboard?.writeText) return
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setCopied(true)
      toast.success('Enlace copiado al portapapeles')
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          requestId.current += 1
          pendingRequest.current = false
          setLoading(false)
          setInviteUrl('')
          setError(null)
          setCopied(false)
          onClose()
        }
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton>
        <DialogHeader>
          <DialogTitle>Invitar al servidor</DialogTitle>
          <DialogDescription>
            Crea un enlace para tus amigos. Caduca en 24 horas y admite hasta 5 personas nuevas.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 py-2">
          {loading ? (
            <div className="text-muted-foreground flex items-center justify-center gap-2 py-6 text-sm">
              <Loader2 className="size-5 motion-safe:animate-spin" aria-hidden />
              Generando invitación…
            </div>
          ) : !inviteUrl ? (
            <>
              {error ? <p className="text-destructive text-sm" role="alert">{error}</p> : null}
              <Button type="button" onClick={() => void handleGenerate()} disabled={!accessToken}>
                {error ? 'Volver a intentar' : 'Crear enlace'}
              </Button>
            </>
          ) : (
            <>
              <Label htmlFor="invite-link" className="sr-only">
                Enlace de invitación
              </Label>
              <div className="flex gap-2">
                <Input
                  id="invite-link"
                  readOnly
                  value={inviteUrl}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="shrink-0"
                  onClick={() => void handleCopy()}
                  disabled={!inviteUrl}
                  title="Copiar enlace"
                  aria-label={copied ? 'Copiado' : 'Copiar enlace'}
                >
                  {copied ? (
                    <Check className="size-4 text-emerald-600" aria-hidden />
                  ) : (
                    <Copy className="size-4" aria-hidden />
                  )}
                </Button>
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
