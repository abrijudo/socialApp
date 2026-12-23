import { createContext, useContext } from 'react'

export type MobileNavContextValue = {
  openNavSheet: () => void
  openMembersSheet: () => void
  showMembersButton: boolean
  navSheetOpen: boolean
  setNavSheetOpen: (open: boolean) => void
  membersSheetOpen: boolean
  setMembersSheetOpen: (open: boolean) => void
}

export const MobileNavContext = createContext<MobileNavContextValue | null>(null)

export function useMobileNav(): MobileNavContextValue | null {
  return useContext(MobileNavContext)
}
