import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { MobileNavContext } from '@/components/layout/MobileNavContext'

export function MobileNavProvider({
  children,
  showMembersButton,
}: {
  children: ReactNode
  showMembersButton: boolean
}) {
  const [navOpen, setNavOpen] = useState(false)
  const [membersOpen, setMembersOpen] = useState(false)

  const openNavSheet = useCallback(() => setNavOpen(true), [])
  const openMembersSheet = useCallback(() => setMembersOpen(true), [])

  const [previousShowMembersButton, setPreviousShowMembersButton] = useState(showMembersButton)
  if (previousShowMembersButton !== showMembersButton) {
    setPreviousShowMembersButton(showMembersButton)
    if (!showMembersButton) setMembersOpen(false)
  }

  const value = useMemo(
    () => ({
      openNavSheet,
      openMembersSheet,
      showMembersButton,
      navSheetOpen: navOpen,
      setNavSheetOpen: setNavOpen,
      membersSheetOpen: membersOpen,
      setMembersSheetOpen: setMembersOpen,
    }),
    [openNavSheet, openMembersSheet, showMembersButton, navOpen, membersOpen],
  )

  return (
    <MobileNavContext.Provider value={value}>{children}</MobileNavContext.Provider>
  )
}
