import type { Metadata } from "next";
import Link from "next/link";
import { BalloonField } from "@/components/balloons";
import { LiveClock } from "@/components/live-clock";
import { CONTACT_EMAILS, OPEN_GRAPH, SUPPORT_EMAIL } from "@/lib/site";
import { StructuredData } from "@/components/structured-data";
import { HowItWorks } from "./home-steps";

function HeroArt({ className = "" }: { className?: string }) {
  return (
    <div className={`overflow-hidden rounded-xl bg-plum ${className}`}>
      <div className="absolute inset-y-0 right-0 w-[46%]">
        <BalloonField count={3} />
      </div>
    </div>
  );
}

const FAQ = [
  { q: "How do I join my class?", a: "Get the 6-letter code from your moderator. They let you in." },
  { q: "When do I get reminded?", a: "The evening before, and the morning of. The birthday person gets nothing." },
  { q: "How does the gift money work?", a: "Unwrap the gift, pay your share by UPI, tap I've paid. A moderator confirms it." },
  { q: "Who sees what?", a: "Classmates see your day and month, never your birth year. Only moderators see who paid." },
  { q: "Can we split other class costs?", a: "Yes. Trips, printouts, anything. Everyone pays an equal share." },
];

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  openGraph: { ...OPEN_GRAPH, url: "/" },
};

export default function Home() {
  return (
    <main id="main" className="mx-auto flex w-full flex-1 flex-col gap-3.5 px-4 pb-28 pt-3 md:max-w-3xl md:px-8 md:pt-10 lg:pt-14 lg:max-w-6xl xl:max-w-[1360px] xl:px-12 2xl:max-w-[1520px] lg:gap-12">
      {/* Hero: stacked on phones (text inside the plum card), side by side on laptops. */}
      <section aria-labelledby="hero" className="grid gap-3.5 lg:grid-cols-[1.05fr_1fr] lg:items-center lg:gap-12 xl:gap-20">
        <div className="relative flex flex-col gap-3.5 lg:gap-5">
          <div className="enter relative h-[180px] overflow-hidden rounded-xl bg-plum md:h-[220px] lg:h-auto lg:overflow-visible lg:bg-transparent">
            <HeroArt className="absolute inset-0 lg:hidden" />
            <h1 id="hero" className="absolute left-4 top-[18px] max-w-[62%] font-display text-[22px] font-extrabold leading-[1.1] text-white md:left-6 md:top-7 md:text-[32px] lg:static lg:max-w-none lg:text-[58px] lg:leading-[1.02] lg:text-plum xl:text-[68px]">
              Never miss a classmate&apos;s birthday.
              <small className="mt-1.5 block font-sans text-xs font-medium text-plum-soft md:text-sm lg:mt-3 lg:font-display lg:text-[58px] lg:font-extrabold lg:leading-[1.02] lg:text-accent xl:text-[68px]">
                And never spoil the surprise.
              </small>
            </h1>
          </div>

          <p className="enter-2 a-sub max-w-xl">
            bdap reminds your class the evening before a birthday, keeps it secret from the birthday person, and collects the gift money over UPI.
          </p>

          <div className="enter-3 flex flex-col gap-3.5 md:flex-row">
            <Link href="/join" className="btn md:flex-1 lg:flex-none lg:px-7">Join your class room</Link>
            <Link href="/create" className="btn-secondary md:flex-1 lg:flex-none lg:px-7">Create a room for your class</Link>
            <Link href="/rooms" className="btn-secondary md:flex-1 lg:flex-none lg:px-7">My rooms</Link>
          </div>
        </div>

        {/* Laptop-only visual: the blueprint's 6 PM lock screen with the secret heads-up. */}
        <div
          className="relative hidden h-[440px] flex-col xl:h-[480px] gap-3.5 overflow-hidden rounded-xl p-7 text-white lg:flex"
          style={{ background: "linear-gradient(160deg, var(--plum), var(--plum-deep) 60%, var(--accent))" }}
        >
          <div className="absolute inset-x-6 bottom-0 h-[42%]">
            <BalloonField count={5} sizes={[46, 54, 40, 50, 44]} start={1} />
          </div>
          <LiveClock className="mt-6 block text-center font-display text-[72px] font-bold leading-none tabular-nums" />
          <p className="-mt-1 self-center rounded-full bg-plum px-3 py-1 text-center text-sm text-lilac">The evening before Riya&apos;s birthday</p>
          <div className="drop-in relative z-10 mt-4 grid grid-cols-[38px_1fr] gap-3 rounded-lg bg-white/95 p-3.5 text-ink">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icons/icon-192.png" alt="" width={38} height={38} className="h-[38px] w-[38px] rounded-[9px]" />
            <span>
              <span className="flex justify-between text-xs text-muted">
                <b className="text-ink">bdap · CSE-B</b>
                <span>now</span>
              </span>
              <span className="block text-sm">
                <b>Psst. Riya&apos;s birthday is tomorrow.</b> A gift is waiting for you to unwrap. Don&apos;t tell her.
              </span>
            </span>
          </div>
          <div className="drop-in relative z-10 grid grid-cols-[38px_1fr] gap-3 rounded-lg bg-white/90 p-3.5 text-ink [animation-delay:350ms]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icons/icon-192.png" alt="" width={38} height={38} className="h-[38px] w-[38px] rounded-[9px]" />
            <span>
              <span className="flex justify-between text-xs text-muted">
                <b className="text-ink">bdap · CSE-B</b>
                <span>tomorrow, 07:30</span>
              </span>
              <span className="block text-sm">
                <b>Today&apos;s the day!</b> 22 of 40 have chipped in. Wish Riya before class.
              </span>
            </span>
          </div>
          <p className="relative z-10 mt-auto self-center rounded-full bg-plum px-3 py-1 text-center text-xs text-lilac">Riya gets none of these. (Pop a balloon!)</p>
        </div>
      </section>

      <section aria-labelledby="how-phone" className="mt-2 flex flex-col gap-2 lg:hidden">
        <h2 id="how-phone" className="label">How it works</h2>
        <div className="faq">
          {FAQ.map((f, i) => (
            <details key={f.q} open={i === 0}>
              <summary>
                {f.q}
                <span className="faq__pm" aria-hidden="true" />
              </summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section aria-labelledby="how" className="hidden flex-col gap-4 lg:flex">
        <h2 id="how" className="label lg:text-sm">How it works · tap a card</h2>
        <HowItWorks />
      </section>

      <ul className="card hidden flex-col justify-center gap-1.5 text-sm text-muted lg:flex lg:p-5">
        <li><b className="text-plum">Your birth year stays private.</b> Classmates only see the day and month.</li>
        <li><b className="text-plum">Only moderators see who paid.</b> Everyone else sees the total.</li>
      </ul>

      <StructuredData />
      <footer className="mt-6 border-t border-line pt-8 text-ink">
        <div className="grid grid-cols-2 gap-6 md:grid-cols-[1.5fr_1fr_1fr] md:gap-8">
          <div className="col-span-2 flex flex-col gap-2.5 md:col-span-1">
            <Link href="/" className="inline-flex w-fit items-center font-display text-2xl font-extrabold tracking-[-0.03em] text-plum">
              bd<span className="text-accent">ap</span>
            </Link>
            <p className="max-w-xs text-sm text-muted">
              Secret birthday reminders and UPI chip-ins for college classes. The birthday person never finds out.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <h2 className="label">Support</h2>
            <ul className="flex flex-col gap-1.5 text-sm font-bold text-muted">
              {[SUPPORT_EMAIL, ...CONTACT_EMAILS].map((email) => (
                <li key={email}>
                  <a href={`mailto:${email}`} className="underline-offset-2 hover:text-plum hover:underline">
                    {email}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <nav aria-label="Legal" className="flex flex-col gap-2">
            <h2 className="label">Legal</h2>
            <ul className="flex flex-col gap-1.5 text-sm font-bold text-muted">
              <li><Link href="/privacy" className="underline-offset-2 hover:text-plum hover:underline">Privacy Policy</Link></li>
              <li><Link href="/terms" className="underline-offset-2 hover:text-plum hover:underline">Terms of Service</Link></li>
            </ul>
          </nav>
        </div>

        <div className="mt-8 flex flex-col gap-2 border-t border-line pt-5 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} bdap. Made for classes that celebrate together.</p>
          <p>bdap coordinates reminders; UPI payments go directly to room moderators.</p>
        </div>
      </footer>
    </main>
  );
}
