export function UnreadSeparator() {
  return (
    <div
      className="pointer-events-none w-full min-w-0 max-w-full select-none py-2"
      data-testid="unread-messages-separator"
      role="separator"
      aria-label="Mensajes nuevos desde la última visita"
    >
      {/*
        min-w-0 + overflow-hidden: la lista virtual puede heredar un min-content
        ancho (mensajes con líneas largas). Sin contención, el border-t y el
        gradiente se dibujan a todo ese ancho y se solapan con el panel lateral.
      */}
      <div className="border-primary/60 flex min-h-[1.5rem] w-full min-w-0 max-w-full items-center gap-2 overflow-hidden border-t-2">
        <span className="text-primary bg-background shrink-0 px-1.5 text-[0.6rem] font-semibold tracking-[0.12em] uppercase">
          Nuevos mensajes
        </span>
        <div className="from-primary/25 h-px min-w-0 flex-1 bg-gradient-to-r to-transparent" />
      </div>
    </div>
  )
}
