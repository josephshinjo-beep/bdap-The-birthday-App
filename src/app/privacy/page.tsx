import Link from "next/link";
import { Page } from "@/components/ui";
import { PublicBackLink } from "@/components/public-back-link";
import { SUPPORT_EMAIL, publicPageMetadata } from "@/lib/site";

export const metadata = publicPageMetadata({
  title: "Privacy Policy",
  description: "How bdap handles your profile, birthday, photos, and room records.",
  path: "/privacy",
});

export default function PrivacyPage() {
  return (
    <Page>
      <PublicBackLink />
      <h1 className="a-h">Privacy Policy</h1>
      <p className="a-sub -mt-2">Last updated: December 2026</p>

      <section className="card flex flex-col gap-3 text-[15px] leading-relaxed text-ink">
        <div>
          <h2 className="label">What we collect</h2>
          <p className="mt-1 text-muted">
            When you create an account, bdap stores your email address, full name, username, date of birth, optional avatar, and optional push notification subscription.
            When you join or create a room, we store your room membership, birthday notes/photos you post, poll votes, and payment claim records.
          </p>
        </div>

        <div>
          <h2 className="label">What stays private</h2>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-muted">
            <li><b className="text-ink">Your birth year is never shown</b> to classmates; only the day and month appear inside your rooms.</li>
            <li><b className="text-ink">Celebrations stay secret</b> from the birthday person until their birthday wall opens on the day.</li>
            <li><b className="text-ink">Payment details</b> (who has paid) are visible only to room moderators and co-moderators; members only see the class total.</li>
          </ul>
        </div>

        <div>
          <h2 className="label">UPI payments &amp; third-party services</h2>
          <p className="mt-1 text-muted">
            bdap does not process, hold, or verify bank transfers. Contributions go directly via UPI to the UPI IDs configured by your room&apos;s moderators.
            Authentication, database storage, and email delivery rely on Supabase, Resend, and Cloudflare Turnstile.
          </p>
        </div>

        <div>
          <h2 className="label">Deleting your account</h2>
          <p className="mt-1 text-muted">
            You can delete your account anytime from your profile page (<code className="font-mono text-xs">/me</code>). Deleting your account removes your personal profile,
            date of birth, notes, photos, memberships, poll votes, notifications, and push devices, keeping only anonymized payment history needed for room totals.
          </p>
        </div>

        <div>
          <h2 className="label">Contact</h2>
          <p className="mt-1 text-muted">
            For privacy questions or removal requests, reach us at{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="font-bold text-plum underline">{SUPPORT_EMAIL}</a>.
          </p>
        </div>
      </section>
      <p className="text-xs text-muted">
        See also our <Link href="/terms" className="font-bold text-plum underline underline-offset-2">Terms of Service</Link>.
      </p>
    </Page>
  );
}
