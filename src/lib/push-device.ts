// Which account this browser's push subscription belongs to. A subscription is saved
// against whoever turned notifications on; without this, after signing out and in as
// someone else, the browser kept getting the first account's notifications (e.g. a
// classmate's "Vote: which cake for you?" showing up on the birthday person's phone).
import { data } from "@/lib/data";

const CLAIM_KEY = "bdap-push-claimed"; // "<userId> <endpoint>" last saved from this browser

async function deviceSubscription(): Promise<PushSubscription | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Signed in as `userId`: make sure this browser's subscription (if any) is saved for them. */
export async function claimDeviceFor(userId: string): Promise<void> {
  try {
    const sub = await deviceSubscription();
    if (!sub || Notification.permission !== "granted") return;
    const key = `${userId} ${sub.endpoint}`;
    if (localStorage.getItem(CLAIM_KEY) === key) return;
    const json = sub.toJSON();
    await data.savePushSubscription({ endpoint: sub.endpoint, p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "", userAgent: navigator.userAgent.slice(0, 200) });
    localStorage.setItem(CLAIM_KEY, key);
  } catch {
    /* push is best effort; the in-app bell still works */
  }
}

/** Signing out: stop this browser receiving the account's notifications. */
export async function releaseDevice(): Promise<void> {
  try {
    const sub = await deviceSubscription();
    localStorage.removeItem(CLAIM_KEY);
    if (!sub) return;
    await data.deletePushSubscription(sub.endpoint).catch(() => {});
    // Unsubscribing kills the endpoint at the push service too, so even a row the
    // server kept would only ever get a "gone" reply and be cleaned up.
    await sub.unsubscribe().catch(() => false);
  } catch {
    /* nothing to release */
  }
}
