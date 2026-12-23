import { useRef, useState } from 'react'
import { Ellipsis, LogOut, MicOff } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { apiPostJson } from '@/lib/api'
import { useAppStore } from '@/store/useAppStore'

type Props = { channelId: string; userId: string; name: string; muted: boolean }

export function VoiceModerationMenu({ channelId, userId, name, muted }: Props) {
  const accessToken = useAppStore((s) => s.accessToken)
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const busy = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)

  async function submit(action: 'mute' | 'remove') {
    if (busy.current) return
    if (!accessToken) {
      toast.error('Tu sesión ha caducado. Vuelve a entrar antes de moderar la llamada.')
      return
    }
    busy.current = true
    setPending(true)
    try {
      await apiPostJson(`/api/channels/${encodeURIComponent(channelId)}/voice/moderate`, accessToken, { userId, action })
      toast.success(action === 'mute' ? `Micrófono de ${name} silenciado.` : `${name} ha salido de la llamada.`)
      setConfirming(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo completar la acción de moderación.')
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            variant="ghost"
            size="icon"
            className="ml-auto size-7 shrink-0 text-muted-foreground pointer-coarse:size-10 focus-visible:text-foreground"
            aria-label={`Moderar a ${name}`}
            disabled={pending}
          >
            <Ellipsis className="size-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="motion-reduce:animate-none">
          <DropdownMenuItem disabled={muted} onSelect={() => void submit('mute')}>
            <MicOff className="size-4" aria-hidden /> Silenciar micrófono
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setConfirming(true)}>
            <LogOut className="size-4" aria-hidden /> Expulsar de la llamada…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirming} onOpenChange={(open) => { if (!pending) setConfirming(open) }}>
        <DialogContent
          className="motion-reduce:animate-none"
          onOpenAutoFocus={(event) => {
            if (cancel.current) { event.preventDefault(); cancel.current.focus() }
          }}
          onCloseAutoFocus={(event) => {
            if (trigger.current && !trigger.current.disabled) { event.preventDefault(); trigger.current.focus() }
          }}
        >
          <DialogHeader>
            <DialogTitle>¿Expulsar a {name} de la llamada?</DialogTitle>
            <DialogDescription>Solo se le desconectará de la llamada. Seguirá siendo miembro del servidor.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button ref={cancel} type="button" variant="outline" disabled={pending} onClick={() => setConfirming(false)}>Cancelar</Button>
            <Button type="button" variant="destructive" disabled={pending} onClick={() => void submit('remove')}>
              {pending ? 'Expulsando…' : 'Expulsar de la llamada'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
