import { useEffect, useState } from 'react'
import type { ElectronDesktopSourceInfo } from '@/types/electron-ambient'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

type SourceKind = 'window' | 'screen'

export type ElectronShareConfirmPayload = {
  sourceId: string
  kind: SourceKind
  captureAudio: boolean
  processId?: string
}

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (payload: ElectronShareConfirmPayload) => void
}

export function ElectronDesktopPicker({ open, onOpenChange, onConfirm }: Props) {
  const [sources, setSources] = useState<ElectronDesktopSourceInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selection, setSelection] = useState<{ id: string; audio: boolean } | null>(null)
  const [tab, setTab] = useState<SourceKind>('window')

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const load = async () => {
      setLoading(true)
      setSources([])
      setSelection(null)
      setTab('window')
      setError(null)
      try {
        const api = window.electronAPI
        if (!api?.getDesktopSources) throw new Error('No se pudieron abrir las fuentes de captura.')
        const list = await api.getDesktopSources({
          types: ['window', 'screen'],
          thumbnailSize: { width: 360, height: 200 },
        })
        if (!cancelled) setSources(list)
      } catch {
        if (!cancelled) setError('No se pudieron cargar las fuentes. Cierra el selector e inténtalo de nuevo.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [open])

  const filtered = sources.filter((s) => s.sourceType === tab)
  const selected = filtered.find((s) => s.id === selection?.id)
  const processId = selected?.sourceType === 'window' ? selected.processId?.trim() : undefined
  const canShareAudio = Boolean(
    processId && /^([1-9][0-9]*)$/.test(processId) &&
    window.electronAPI?.platform === 'win32' &&
    typeof window.electronAPI?.startAppLoopbackAudio === 'function',
  )

  const selectTab = (next: SourceKind) => {
    if (next === tab) return
    setTab(next)
    setSelection(null)
  }

  const handleConfirm = () => {
    if (loading || !selected) return
    onConfirm({
      sourceId: selected.id,
      kind: selected.sourceType,
      captureAudio: canShareAudio && selection?.audio === true,
      processId: canShareAudio ? processId : undefined,
    })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(94dvh,720px)] max-w-[min(96vw,920px)] flex-col gap-0 overflow-y-auto p-0 motion-reduce:animate-none sm:max-w-[min(96vw,920px)]">
        <DialogHeader className="shrink-0 border-b border-border px-4 py-3 pr-12">
          <DialogTitle>Compartir pantalla</DialogTitle>
          <DialogDescription>Elige una fuente. La ventana de Social Club no aparece en la lista.</DialogDescription>
        </DialogHeader>

        <div className="flex shrink-0 gap-1 border-b border-border p-2" role="group" aria-label="Tipo de fuente">
          <Button
            type="button"
            variant={tab === 'window' ? 'secondary' : 'ghost'}
            className="h-10"
            aria-pressed={tab === 'window'}
            onClick={() => selectTab('window')}
          >Ventanas</Button>
          <Button
            type="button"
            variant={tab === 'screen' ? 'secondary' : 'ghost'}
            className="h-10"
            aria-pressed={tab === 'screen'}
            onClick={() => selectTab('screen')}
          >Pantallas</Button>
        </div>

        <div className="min-h-24 flex-1 overflow-y-auto p-3" aria-busy={loading}>
          {loading && <p role="status" className="text-sm text-muted-foreground">Cargando fuentes…</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {!loading && !error && filtered.length === 0 && (
            <p className="text-sm text-muted-foreground">No hay fuentes en esta categoría.</p>
          )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4" role="group" aria-label="Fuentes disponibles">
            {filtered.map((src) => (
              <button
                key={src.id}
                type="button"
                aria-pressed={selected?.id === src.id}
                onClick={() => {
                  if (selection?.id !== src.id) setSelection({ id: src.id, audio: false })
                }}
                className={cn(
                  'min-w-0 flex flex-col gap-1 rounded-lg border p-1.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                  selected?.id === src.id ? 'border-primary ring-1 ring-primary' : 'border-border hover:bg-muted/60',
                )}
              >
                <div className="bg-muted relative aspect-video w-full overflow-hidden rounded-md">
                  {src.thumbnailDataUrl ? (
                    <img src={src.thumbnailDataUrl} alt="" className="size-full object-contain" />
                  ) : (
                    <div className="flex size-full items-center justify-center text-[10px] text-muted-foreground">
                      Sin vista previa
                    </div>
                  )}
                </div>
                <span className="line-clamp-2 break-all font-medium leading-tight">{src.name}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="shrink-0 border-t border-border px-4 py-2 text-sm text-muted-foreground">
          {tab === 'screen' ? (
            <p>La pantalla completa se comparte sin audio del sistema.</p>
          ) : canShareAudio && selection ? (
            <label className="flex min-h-8 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={selection.audio}
                onChange={(e) => setSelection({ id: selection.id, audio: e.target.checked })}
                className="size-4 shrink-0 accent-primary"
              />
              Incluir el audio de esta aplicación
            </label>
          ) : (
            <p>{selected ? 'El audio no está disponible para esta ventana. Se compartirá solo el vídeo.' : 'Elige una ventana para ver si permite compartir su audio.'}</p>
          )}
        </div>

        <DialogFooter className="shrink-0 border-t border-border px-4 py-3">
          <Button type="button" className="h-10" variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="button" className="h-10 motion-safe:transition-transform motion-safe:duration-[140ms] motion-safe:active:scale-[0.975]" disabled={loading || !selected} onClick={handleConfirm}>
            Compartir
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
