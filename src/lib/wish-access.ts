import { isAdminRole, type MemberStatus, type Role } from "@/lib/types";

/**
 * Who may remove a wall note (and its photo): the person who wrote it, or a
 * moderator of the room. The birthday person can't moderate their own wall, so a
 * birthday note can only be removed by its author.
 */
export function canDeleteWish(who: {
  viewerId: string;
  authorId: string;
  birthdayUserId: string;
  role: Role | null;
  status: MemberStatus | null;
}): boolean {
  if (who.viewerId === who.authorId) return true;
  if (who.viewerId === who.birthdayUserId) return false;
  return who.status === "approved" && isAdminRole(who.role);
}
