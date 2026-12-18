import Link from "next/link";
import { Page } from "@/components/ui";
import { PublicBackLink } from "@/components/public-back-link";
import { SUPPORT_EMAIL, publicPageMetadata } from "@/lib/site";

export const metadata = publicPageMetadata({
  title: "Terms of Service",
  description: "Terms for using bdap to coordinate class birthdays and shared splits.",
  path: "/terms",
});

export default function TermsPage() {
  return (
    <Page>
      <PublicBackLink />
      <h1 className="a-h">Terms of Service</h1>
      <p className="a-sub -mt-2">Last updated: December 2026</p>

      <section className="card flex flex-col gap-3 text-[15px] leading-relaxed text-ink">
        <div>
          <h2 className="label">Using bdap</h2>
          <p className="mt-1 text-muted">
            bdap helps college classes and student groups organize birthday reminders, greeting walls, polls, and shared gift or expense splits.
            By signing in, you agree to provide accurate account details and only join rooms you are invited to.
          </p>
        </div>

        <div>
          <h2 className="label">UPI payments &amp; moderators</h2>
          <p className="mt-1 text-muted">
            bdap is a coordination tool, not a payment processor or escrow service. All UPI payments go directly between classmates and the UPI accounts
            entered by room moderators. Room moderators are responsible for the UPI IDs they add and for confirming payments fairly.
          </p>
        </div>

        <div>
          <h2 className="label">Content &amp; conduct</h2>
          <p className="mt-1 text-muted">
            Please keep birthday wall notes, photos, and room names respectful. Room moderators may remove notes or members that violate class norms.
          </p>
        </div>

        <div>
          <h2 className="label">Availability &amp; changes</h2>
          <p className="mt-1 text-muted">
            bdap is provided as-is without warranties of uninterrupted uptime. Reminder timing is best-effort within scheduled intervals.
          </p>
        </div>

        <div>
          <h2 className="label">Contact</h2>
          <p className="mt-1 text-muted">
            Questions about these terms? Email{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="font-bold text-plum underline">{SUPPORT_EMAIL}</a>.
          </p>
        </div>
      </section>
      <p className="text-xs text-muted">
        See also our <Link href="/privacy" className="font-bold text-plum underline underline-offset-2">Privacy Policy</Link>.
      </p>
    </Page>
  );
}
