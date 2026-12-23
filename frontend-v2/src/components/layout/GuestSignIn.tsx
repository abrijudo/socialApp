import { useState } from 'react'
import { AccountCodeForm } from './AccountCodeForm'
import { ArrowRight, Headphones, Loader2, Mic, MonitorUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Props = {
  hasInvitation: boolean
  sessionError: string | null
  sessionInitializing: boolean
  usernameInput: string
  onSubmit: (username: string) => void
  onUsernameChange: (username: string) => void
  onAccountVerified?: () => void
}

export function GuestSignIn({
  hasInvitation,
  sessionError,
  sessionInitializing,
  usernameInput,
  onSubmit,
  onUsernameChange,
  onAccountVerified,
}: Props) {
  const [emailMode, setEmailMode] = useState(false)
  return (
    <main className="flex min-h-0 flex-1 overflow-y-auto bg-background px-4 py-6 sm:px-8 sm:py-10">
      <div className="mx-auto my-auto grid w-full max-w-[54rem] overflow-hidden rounded-3xl border border-border bg-card shadow-xl lg:grid-cols-[1.05fr_1fr]">
        <section aria-labelledby="guest-welcome" className="border-b border-border bg-[radial-gradient(ellipse_at_top_left,color-mix(in_oklch,var(--primary)_18%,var(--card)),var(--card)_75%)] p-6 sm:p-9 lg:border-b-0 lg:border-r">
          <p className="mb-5 flex items-center gap-2.5 text-sm font-semibold tracking-wide text-foreground">
            <span className="grid size-9 place-items-center rounded-xl border border-primary/30 bg-primary/10 text-primary">
              <Headphones className="size-5" aria-hidden />
            </span>
            Social Club
          </p>
          <h1 id="guest-welcome" className="font-heading text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">Tu grupo, en la misma sala.</h1>
          <p className="mt-3 max-w-[30ch] text-sm leading-relaxed text-muted-foreground">Habla con tus amigos y enséñales lo que tienes en pantalla.</p>
          <ul className="mt-5 flex flex-wrap gap-2 text-xs font-medium text-foreground sm:mt-7">
            <li className="flex items-center gap-1.5 rounded-full border border-border bg-background/45 px-3 py-1.5"><Mic className="size-3.5 text-primary" aria-hidden /> Canales de voz</li>
            <li className="flex items-center gap-1.5 rounded-full border border-border bg-background/45 px-3 py-1.5"><MonitorUp className="size-3.5 text-primary" aria-hidden /> Compartir pantalla</li>
          </ul>
        </section>
        <section aria-labelledby="guest-signin" className="p-6 sm:p-9">
          <h2 id="guest-signin" className="font-heading text-2xl font-semibold tracking-tight">{emailMode ? 'Entrar con tu cuenta' : 'Entrar como invitado'}</h2>
          {emailMode ? (
            <div className="mt-4">
              <AccountCodeForm mode="login" onVerified={onAccountVerified} />
            </div>
          ) : (<>          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Elige el nombre que verán los demás. No necesitas correo ni contraseña.</p>
          {hasInvitation ? <p className="mt-3 text-sm text-foreground">Tienes una invitación. Podrás aceptarla al entrar.</p> : null}
          <form
            className="mt-6 space-y-4"
            aria-busy={sessionInitializing}
            onSubmit={(e) => {
              e.preventDefault()
              if (!sessionInitializing) {
                onSubmit(usernameInput.trim())
              }
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="username">Nombre de usuario</Label>
              <Input
                id="username"
                name="username"
                className="h-11 text-base"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="tu_nombre"
                value={usernameInput}
                onChange={(e) => onUsernameChange(e.target.value)}
                minLength={2}
                maxLength={20}
                required
                aria-describedby={sessionError ? 'username-help guest-error' : 'username-help'}
              />
              <p id="username-help" className="text-xs leading-relaxed text-muted-foreground">De 2 a 20 caracteres. Puedes usar letras sin tilde, números, punto, guion y guion bajo.</p>
            </div>
            {sessionError ? (
              <p id="guest-error" className="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
                {sessionError}
              </p>
            ) : null}
            <Button type="submit" className="h-11 w-full motion-safe:transition-transform motion-safe:duration-[140ms] motion-safe:ease-[cubic-bezier(0.23,1,0.32,1)] motion-safe:active:scale-[0.975]" disabled={sessionInitializing}>
              {sessionInitializing ? (
                <><Loader2 className="size-4 motion-safe:animate-spin" aria-hidden /> Conectando…</>
              ) : (
                <>Entrar <ArrowRight className="size-4" aria-hidden /></>
              )}
            </Button>
          </form>
          <p role="status" className="sr-only">{sessionInitializing ? 'Conectando a Social Club.' : ''}</p>
          <p className="mt-5 border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">Esta sesión se guarda en este navegador o en esta instalación de la app. No puedes recuperarla en otro dispositivo solo con tu nombre.</p>
          </>)}
          <Button type="button" variant="ghost" className="mt-4" disabled={sessionInitializing}
            onClick={() => setEmailMode(!emailMode)}>{emailMode ? 'Volver a invitado' : 'Ya tengo cuenta'}</Button>        </section>
      </div>
    </main>
  )
}
