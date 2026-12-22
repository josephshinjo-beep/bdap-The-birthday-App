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

export type InstantPostBlock =
  | "photo_limit"
  | "public_text_already_posted"
  | "private_text_already_posted"
  | null;

export interface InstantComposerInput {
  /** Text-only public note already left (photo Instants don't count). */
  hasPublicTextInstant: boolean;
  /** Text-only private message already left, counted separately. */
  hasPrivateTextInstant: boolean;
  /** Private checkbox state for the note being composed. */
  isPrivate: boolean;
  hasPhoto: boolean;
  remainingPhotos: number;
}

/**
 * Rules: one public text note AND one private text message per member per
 * wall, counted separately. A wish with a photo is a photo Instant (caption
 * allowed, public or private) governed only by the photo quota, so the text
 * rules must never block a photo post.
 */
export function instantPostBlock(input: InstantComposerInput): InstantPostBlock {
  if (input.hasPhoto) return input.remainingPhotos > 0 ? null : "photo_limit";
  if (input.isPrivate) return input.hasPrivateTextInstant ? "private_text_already_posted" : null;
  return input.hasPublicTextInstant ? "public_text_already_posted" : null;
}

/**
 * The single guidance line for the composer. Exactly one coherent message
 * for every state — never "you can still leave a note" beside "another note
 * won't post". Blocked states always mention deleting the existing Instant
 * to add a new one.
 */
export function instantComposerGuidance(input: InstantComposerInput): string {
  const { hasPublicTextInstant: pub, hasPrivateTextInstant: priv, isPrivate, hasPhoto, remainingPhotos } = input;
  if (hasPhoto) {
    return remainingPhotos > 0
      ? "Photo Instant — your caption will post with the photo."
      : "Photo limit reached for this Instant wall. Delete your existing Instant to add a new photo, or remove the photo and leave a text note instead.";
  }
  if (isPrivate && priv) {
    return pub
      ? "You already sent a private message and left a public note. Delete your existing Instant to add a new one."
      : "You already sent a private message. Untick Private message to leave a public note, or delete your existing Instant to add a new private message.";
  }
  if (!isPrivate && pub && priv) {
    return remainingPhotos > 0
      ? "You already left a public note and a private message. Add a photo below to post another — a caption with the photo is fine. Or delete your existing Instant to add a new one."
      : "Photo limit reached, and you already left a public note and a private message. Delete your existing Instant to add a new one.";
  }
  if (!isPrivate && pub) {
    return remainingPhotos > 0
      ? "You already left a public text Instant, so another public note won't post. Add a photo below, or tick Private message to send one private message. Or delete your existing Instant to add a new public note."
      : "Photo limit reached, and you already left a public text Instant. You can still send one private message — tick Private message below. Or delete your existing Instant to add a new public note.";
  }
  if (remainingPhotos <= 0) {
    return priv
      ? "Photo limit reached for this Instant wall. You can still leave a public text note."
      : "Photo limit reached for this Instant wall. You can still leave a text note, plus one private message.";
  }
  return `You can add ${remainingPhotos} more ${remainingPhotos === 1 ? "photo" : "photos"} to this Instant. One public note and one private message are allowed.`;
}
