import Link from "next/link";
import { BackLink, Page } from "@/components/ui";
import { SITE_KEYWORDS, publicPageMetadata } from "@/lib/site";

export const metadata = publicPageMetadata({
  title: "How bdap works — secret class birthday reminders & UPI gift splits",
  description:
    "How bdap (bdap.surf) works as a birthday tracker for college classes, hostels, and friend groups: secret reminders, surprise birthday walls, gift polls, and equal-share UPI chip-ins.",
  path: "/how-it-works",
  keywords: [
    ...SITE_KEYWORDS,
    "how bdap works",
    "college birthday gift split guide",
    "secret birthday greeting board",
  ],
});

const FEATURES = [
  {
    title: "1. Private class rooms with a 6-letter code",
    body: "A moderator creates a room for your class or group and shares a 6-letter invite code. Every join request is approved by a moderator so only real classmates get in.",
  },
  {
    title: "2. Secret birthday reminders that never spoil the surprise",
    body: "bdap sends reminders the evening before and the morning of a classmate's birthday via push notifications and email. The birthday person is automatically left out of every reminder and secret thread.",
  },
  {
    title: "3. Surprise birthday walls, notes, photos, and gift polls",
    body: "Classmates can drop birthday wishes, photos, and vote on gift polls ahead of time. The birthday wall unlocks for the birthday person on their birthday.",
  },
  {
    title: "4. Equal-share UPI gift chip-ins and class splits",
    body: "Moderators set up a gift chip-in or shared class expense (like trips, farewells, or printouts) with their UPI ID. Classmates pay their equal share in any UPI app and tap I've paid; moderators confirm each payment.",
  },
  {
    title: "5. Privacy-first by default",
    body: "Classmates only see your birth day and month — never your birth year. Individual payment statuses are visible only to room moderators, while everyone else sees the class total.",
  },
] as const;

export default function HowItWorksPage() {
  return (
    <Page>
      <BackLink href="/rooms">My rooms</BackLink>
      <h1 className="a-h">How bdap works</h1>
      <p className="a-sub -mt-2">
        <b className="text-plum">bdap (bdap.surf)</b> is a free class birthday reminder, surprise greeting wall, and UPI gift split app built for college classes, hostels, and friend groups in India.
      </p>

      <section className="card flex flex-col gap-4 text-sm leading-relaxed text-ink">
        {FEATURES.map((item) => (
          <div key={item.title}>
            <h2 className="label">{item.title}</h2>
            <p className="mt-1 text-muted">{item.body}</p>
          </div>
        ))}
      </section>

      <div className="flex flex-col gap-3 sm:flex-row">
        <Link href="/join" className="btn sm:flex-1">Join your class room</Link>
        <Link href="/create" className="btn-secondary sm:flex-1">Create a room</Link>
      </div>

      <p className="text-xs text-muted">
        Want the legal details? Read our{" "}
        <Link href="/privacy" className="font-bold text-plum underline underline-offset-2">Privacy Policy</Link>{" "}
        and{" "}
        <Link href="/terms" className="font-bold text-plum underline underline-offset-2">Terms of Service</Link>.
      </p>
    </Page>
  );
}
