"use client";
// Spotlight glow + 3D tilt for every card (.card, .tilt) on laptops: the card leans toward
// the mouse and a soft light follows it. One listener for the whole app. Off for touch,
// for reduced motion, while a dialog is open, and the tilt (not the glow) is off for
// cards with form fields so typing isn't wobbly.
import { useEffect } from "react";

const SELECTOR = ".card, .tilt";
const MAX_TILT = 6; // degrees

export function CardFx() {
  useEffect(() => {
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let active: HTMLElement | null = null;
    let frame = 0;
    let last: PointerEvent | null = null;

    function release() {
      if (!active) return;
      active.removeAttribute("data-fx");
      active.style.removeProperty("--rx");
      active.style.removeProperty("--ry");
      active = null;
    }

    function apply() {
      frame = 0;
      const e = last;
      if (!e) return;
      const target = e.target instanceof Element ? e.target : null;
      const card = target?.closest<HTMLElement>(SELECTOR) ?? null;
      if (!card || target?.closest(".pay-scrim, [aria-modal='true']") || document.querySelector("[aria-modal='true']")) return release();
      if (card !== active) {
        release();
        active = card;
      }
      const r = card.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      card.style.setProperty("--mx", `${x}px`);
      card.style.setProperty("--my", `${y}px`);
      card.setAttribute("data-fx", "");
      const still = reduce.matches || card.matches("[data-no-tilt]") || !!card.querySelector("input, textarea, select");
      // Big cards tilt less, so a tall panel doesn't swing.
      const tilt = still ? 0 : MAX_TILT * Math.min(1, 320 / Math.max(r.width, r.height));
      card.style.setProperty("--rx", `${((0.5 - y / r.height) * tilt).toFixed(2)}deg`);
      card.style.setProperty("--ry", `${((x / r.width - 0.5) * tilt).toFixed(2)}deg`);
    }

    function onMove(e: PointerEvent) {
      if (e.pointerType !== "mouse" || !fine.matches) return;
      last = e;
      if (!frame) frame = requestAnimationFrame(apply);
    }

    document.addEventListener("pointermove", onMove, { passive: true });
    // A press settles the card, so a dialog opened from it isn't drawn inside a tilted box.
    document.addEventListener("pointerdown", release, { passive: true });
    document.documentElement.addEventListener("pointerleave", release);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerdown", release);
      document.documentElement.removeEventListener("pointerleave", release);
      cancelAnimationFrame(frame);
      release();
    };
  }, []);
  return null;
}
