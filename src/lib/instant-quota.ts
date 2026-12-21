/**
 * Instant image upload quota, per birthday wall (celebration).
 *
 * N = eligible members (approved room members except the birthday person,
 *     who cannot upload), P = per-user max, u_i = images uploaded by user i,
 * U = total images on the wall.
 * Group cap G = ceil(1.4 * N), slots left R = G - U,
 * reserved Z_i = other eligible members who have not uploaded yet,
 * remaining for user i: A_i = max(0, min(P - u_i, R - Z_i)).
 * Upload allowed iff A_i > 0. The R - Z_i term guarantees every member who
 * has not uploaded yet always keeps 1 reserved slot.
 */
export const INSTANT_PER_USER_MAX = 7;

export interface InstantQuota {
  memberCount: number;
  groupCap: number;
  myUploads: number;
  totalUploads: number;
  reservedSlots: number;
  remaining: number;
}

export function instantGroupCap(memberCount: number): number {
  return Math.ceil(1.4 * Math.max(0, memberCount));
}

export function instantQuotaFromCounts(input: {
  memberCount: number;
  myUploads: number;
  totalUploads: number;
  othersWithZeroUploads: number;
  perUserMax?: number;
}): InstantQuota {
  const perUserMax = input.perUserMax ?? INSTANT_PER_USER_MAX;
  const groupCap = instantGroupCap(input.memberCount);
  const slotsLeft = groupCap - input.totalUploads;
  const remaining = Math.max(
    0,
    Math.min(perUserMax - input.myUploads, slotsLeft - input.othersWithZeroUploads),
  );
  return {
    memberCount: input.memberCount,
    groupCap,
    myUploads: input.myUploads,
    totalUploads: input.totalUploads,
    reservedSlots: input.othersWithZeroUploads,
    remaining,
  };
}

/** uploadsByUser maps eligible member id -> image count (missing = 0). */
export function instantQuotaForUser(
  memberIds: readonly string[],
  uploadsByUser: Readonly<Record<string, number>>,
  userId: string,
  perUserMax: number = INSTANT_PER_USER_MAX,
): InstantQuota {
  let totalUploads = 0;
  let othersWithZeroUploads = 0;
  for (const id of memberIds) {
    const count = uploadsByUser[id] ?? 0;
    totalUploads += count;
    if (id !== userId && count === 0) othersWithZeroUploads += 1;
  }
  return instantQuotaFromCounts({
    memberCount: memberIds.length,
    myUploads: uploadsByUser[userId] ?? 0,
    totalUploads,
    othersWithZeroUploads,
    perUserMax,
  });
}

export type InstantPostBlock = "photo_limit" | "text_already_posted" | null;

/**
 * A wish with a photo is a photo Instant (caption allowed) and is governed
 * only by the photo quota. The one-text-Instant rule applies solely to
 * text-only wishes, so it must never block a photo post.
 */
export function instantPostBlock(input: {
  hasTextInstant: boolean;
  hasPhoto: boolean;
  remainingPhotos: number;
}): InstantPostBlock {
  if (input.hasPhoto) return input.remainingPhotos > 0 ? null : "photo_limit";
  return input.hasTextInstant ? "text_already_posted" : null;
}
