"use client";
// One short chime for money moments: a member tapping "I've paid" and a
// moderator confirming a payment. Browsers only allow audio after a user
// gesture, so call this at the start of the click handler, before any await.
// Playback is best effort: a blocked or missing file must never break the flow.

const SRC = "/payment-confirmed.mp3";
let audio: HTMLAudioElement | null = null;

export function playPaymentSound() {
  if (typeof window === "undefined" || typeof Audio === "undefined") return;
  try {
    audio ??= new Audio(SRC);
    audio.preload = "auto";
    audio.volume = 0.7;
    // Replaying the same element needs a rewind; it can throw before metadata loads.
    try {
      audio.currentTime = 0;
    } catch {
      /* first play: nothing to rewind */
    }
    void audio.play().catch(() => {
      /* autoplay blocked or the file is unavailable: stay silent */
    });
  } catch {
    /* no audio support */
  }
}
