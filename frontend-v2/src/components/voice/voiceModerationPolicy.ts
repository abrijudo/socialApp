import type { ServerRole } from '@/types/models'

const rank: Record<ServerRole, number> = { owner: 4, admin: 3, mod: 2, member: 1 }

export function canModerateVoice(actor: ServerRole | null | undefined, target: ServerRole | undefined) {
  return actor != null && target != null && rank[actor] > rank.member && rank[actor] > rank[target]
}
