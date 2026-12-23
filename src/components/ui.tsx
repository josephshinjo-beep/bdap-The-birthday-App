"use client";
// Small shared building blocks. Styling comes from theme tokens only.
import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";
import { countdownTo, startOfDayIST } from "@/lib/dates";
import { getBannerTemplate, type BannerThemeId } from "@/lib/member-banners";
import { OfflineIcon } from "./icons";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Page column. Phones get the blueprint's single column.
 * `size="narrow"` (default) stays a centred column for forms and single tasks.
 * `size="wide"` opens up to two columns on laptops; lay out children with
 * <Columns> inside it.
 */
export function Page({ children, size = "narrow" }: { children: ReactNode; size?: "narrow" | "wide"; narrow?: boolean }) {
  // Phones use the full width (no cap below md), so there are no empty bands at the sides.
  const width = size === "wide" ? "md:max-w-3xl lg:max-w-6xl xl:max-w-[1360px] xl:px-12 2xl:max-w-[1520px]" : "sm:max-w-xl md:max-w-lg";
  return (
    <main id="main" className={`mx-auto flex w-full flex-1 flex-col gap-3.5 px-4 pb-28 pt-3 md:px-8 md:pt-8 lg:gap-5 ${width}`}>
      {children}
    </main>
  );
}

/** Main column + sidebar on laptops (sidebar sticks while you scroll); stacked on phones. */
export function Columns({ main, side, sideFirstOnMobile = false, stickySide = true }: { main: ReactNode; side: ReactNode; sideFirstOnMobile?: boolean; stickySide?: boolean }) {
  return (
    <div className="grid gap-3.5 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-8 xl:grid-cols-[minmax(0,1fr)_420px] xl:gap-12">
      <div className={`flex min-w-0 flex-col gap-3.5 lg:gap-5 ${sideFirstOnMobile ? "order-2 lg:order-1" : ""}`}>{main}</div>
      <aside className={`flex min-w-0 flex-col gap-3.5 lg:gap-5 ${stickySide ? "lg:sticky lg:top-24" : ""} ${sideFirstOnMobile ? "order-1 lg:order-2" : ""}`}>{side}</aside>
    </div>
  );
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" className="flex min-h-[40vh] items-center justify-center gap-2">
      <span className="pulse-dot h-3 w-3 rounded-full bg-accent" />
      <span className="pulse-dot h-3 w-3 rounded-full bg-sun [animation-delay:150ms]" />
      <span className="pulse-dot h-3 w-3 rounded-full bg-mint [animation-delay:300ms]" />
      <span className="sr-only">{label}…</span>
    </div>
  );
}

export function PageLoading() {
  return (
    <Page>
      <Loading />
    </Page>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="flex items-start gap-1.5 text-sm font-bold text-danger">
      <span aria-hidden="true">!</span>
      <span>{children}</span>
    </p>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-2 p-6 text-center">
      <p className="font-display text-xl font-extrabold text-plum">{title}</p>
      {children && <div className="a-sub">{children}</div>}
      {action && <div className="mt-2 w-full">{action}</div>}
    </div>
  );
}

/** Shown inside the page shell when data for this route isn't saved on the device yet. */
export function OfflineDetails({
  onRetry,
  title = "Turn on internet to get details",
  children = "This page's data isn't saved on your device yet. Connect to the internet and try again.",
}: {
  onRetry?: () => void;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <EmptyState
      title={title}
      action={
        onRetry ? (
          <button type="button" className="btn w-full" onClick={onRetry}>
            Try again
          </button>
        ) : undefined
      }
    >
      <span className="inline-flex items-center gap-1.5 text-plum">
        <OfflineIcon className="text-base" />
        <span>{children}</span>
      </span>
    </EmptyState>
  );
}

/** Small badge shown on a section/card while its offline changes wait to sync. */
export function SyncBadge({ active, label = "Syncing when online" }: { active: boolean; label?: string }) {
  if (!active) return null;
  return (
    <span className="pill pill-sun sync-pending" role="status">
      <span className="h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
      {label}
    </span>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="back">
      <span aria-hidden="true">←</span> {children}
    </Link>
  );
}

export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]!.toUpperCase())
      .join("") || "?"
  );
}

/** Round avatar with initials (falls back cleanly if an external or expired photo fails to load). */
export function Avatar({ name, url, size = 36, bannerTheme, fill = false }: { name: string; url?: string | null; size?: number; bannerTheme?: BannerThemeId | null; fill?: boolean }) {
  // The service worker caches images cache-first, including opaque
  // cross-origin responses it cannot verify. If a bad copy of a Google
  // avatar ever lands in that cache, every load fails forever. Retry once
  // with a cache-busting query (a different cache key, straight to Google)
  // before giving up to initials.
  const [attempt, setAttempt] = useState<{ url: string; retried: boolean } | null>(null);
  const failed = attempt !== null && attempt.url === url && attempt.retried;
  const tpl = getBannerTemplate(bannerTheme);
  const inner =
    url && !failed ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={attempt?.url === url ? `${url}${url.includes("?") ? "&" : "?"}bdap-retry=1` : url}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-full bg-avatar object-cover"
        style={{ width: "100%", height: "100%" }}
        referrerPolicy="no-referrer"
        decoding="async"
        onError={() => setAttempt({ url, retried: attempt?.url === url })}
      />
    ) : (
      <span
        aria-hidden="true"
        className={`inline-flex shrink-0 items-center justify-center rounded-full text-center font-extrabold leading-none ${tpl ? "text-white" : "bg-avatar text-plum"}`}
        style={{ width: "100%", height: "100%", fontSize: size * 0.36, background: tpl ? "#34323e" : undefined }}
      >
        {initials(name)}
      </span>
    );
  if (!tpl || tpl.custom) {
    return (
      <span
        className="inline-flex shrink-0 overflow-hidden rounded-full"
        style={{
          width: fill ? "100%" : size,
          height: fill ? "100%" : size,
          boxShadow: tpl ? "0 0 0 2px rgb(255 176 32 / 0.65), 0 0 10px rgb(255 77 109 / 0.45)" : undefined,
        }}
      >
        {inner}
      </span>
    );
  }
  // Banner artwork: the flame ring/disc is centred at 8.7% of the image width
  // (measured from the artwork files). Scale the image so the ring fills this
  // box with its centre on the box centre, then sit the photo/initials on it.
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full" style={{ width: size, height: size }} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={tpl.image}
        alt=""
        decoding="async"
        className="pointer-events-none absolute top-1/2 max-w-none -translate-y-1/2 select-none"
        style={{ height: "160%", width: "auto", left: "-11%" }}
      />
      <span className="relative block" style={{ width: "88%", height: "88%" }}>
        {inner}
      </span>
    </span>
  );
}

/**
 * The full-width profile banner for accounts enabled in the database: the
 * banner artwork with the person's photo on its disc and their name in the
 * clear middle. Renders nothing when the person has no banner.
 */
export function MemberBannerStrip({
  name,
  url,
  sub,
  bannerTheme,
  heading = false,
  avatar,
  badge,
  compact = false,
}: {
  name: string;
  url?: string | null;
  sub?: ReactNode;
  bannerTheme?: BannerThemeId | null;
  heading?: boolean;
  /** Replaces the disc photo — used on your own profile so the photo editor (with pencil) sits on the disc. */
  avatar?: ReactNode;
  /** Optional role/status pill shown beside the name in member lists. */
  badge?: ReactNode;
  /** Match standard member-row text sizing instead of hero profile sizing. */
  compact?: boolean;
}) {
  const tpl = getBannerTemplate(bannerTheme);
  const [imgFailed, setImgFailed] = useState(false);
  if (!tpl) return null;
  const NameTag = heading ? "h1" : "p";
  if (compact) {
    return (
      <section aria-label={`Profile banner for ${name}`} className="relative h-9 w-full min-w-0 max-w-full">
        {/* Banner row matches a normal member row exactly: 36px tall content (py-2.5 on the li), 36px avatar. Artwork is background only. */}
        <div className="member-banner-premium absolute inset-0 overflow-hidden rounded-full bg-[#211924]">
          {tpl.custom ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={tpl.image} alt="" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
      {tpl.custom && <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-[#211924]/80 via-[#211924]/30 to-transparent" />}
              <div className="absolute inset-0 bg-gradient-to-r from-[#211924]/85 via-[#211924]/35 to-transparent" />
            </>
          ) : (
            <>
          {/* Stretched middle fill + un-stretched right cap so branch/moon art stays crisp at any width; PNG pill fills 66% height so 150% height crops transparent top/bottom padding.
              The fill's own flame disc (left ~14% of the artwork) is masked out entirely — the separate
              36px flame-ring avatar on top is the only ring shown, at any row width. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={tpl.image}
            alt=""
            decoding="async"
            className="absolute -top-1/4 left-0 h-[150%] w-full object-fill"
            style={{
              maskImage: "linear-gradient(to right, transparent 0%, transparent 13%, black 21%)",
              WebkitMaskImage: "linear-gradient(to right, transparent 0%, transparent 13%, black 21%)",
            }}
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={tpl.image}
            alt=""
            decoding="async"
            className="absolute -top-1/4 right-0 h-[150%] w-auto max-w-none"
            style={{
              maskImage: "linear-gradient(to left, black 0%, black 46%, transparent 64%)",
              WebkitMaskImage: "linear-gradient(to left, black 0%, black 46%, transparent 64%)",
            }}
          />
          {/* Cover the stretched left ring of the middle fill with the smooth dark gradient from the left side of the banner. */}
          <div className="absolute inset-y-0 left-0 w-[22%] bg-gradient-to-r from-[#211924] via-[#211924]/90 to-transparent" />
            </>
          )}
          {/* Premium finish within the same 36px row: violet-coral glow, gold edge light, slow shimmer sweep, clean finish. */}
          <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-[#7c5cff]/25 via-transparent to-[#ff4d6d]/25" />
          <div aria-hidden="true" className="member-banner-shimmer absolute inset-0" />
        </div>
        {/* Photo full 36px edge-to-edge, same as normal avatar, sitting
            on the full-width banner with a soft warm glow outside the
            circle (box-shadow only, no ring/flame layer). */}
        <span className="absolute left-0 top-1/2 z-10 block h-9 w-9 -translate-y-1/2">
          <span className="member-banner-avatar absolute inset-0 overflow-hidden rounded-full bg-[#211924]">
            {avatar ?? (url && !imgFailed ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={url} alt="" referrerPolicy="no-referrer" decoding="async" onError={() => setImgFailed(true)} className="h-full w-full rounded-full object-cover" />
            ) : (
              <span aria-hidden="true" className="grid h-full w-full place-items-center rounded-full text-center font-display text-xs font-extrabold leading-none text-white" style={{ background: "#34323e" }}>
                {initials(name)}
              </span>
            ))}
          </span>
        </span>
        <span className="absolute top-1/2 z-10 flex min-w-0 -translate-y-1/2 items-center justify-between gap-1.5 sm:gap-2" style={{ left: "46px", right: "8px" }}>
          <span className="min-w-0 flex-1 overflow-hidden">
            <NameTag className="block truncate text-sm font-bold leading-tight text-white">{name}</NameTag>
            {sub && <span className="block truncate text-xs font-normal text-white/85">{sub}</span>}
          </span>
          {badge && <span className="max-w-[44%] shrink-0">{badge}</span>}
        </span>
      </section>
    );
  }
  return (
    <section aria-label={`Profile banner for ${name}`} className="relative w-full overflow-hidden rounded-[14px]" style={{ aspectRatio: "1536 / 250" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={tpl.image} alt="" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
      {tpl.custom && <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-[#211924]/80 via-[#211924]/30 to-transparent" />}
      {/* No transform here on purpose: a transformed ancestor would trap any
          fixed-position popup (the photo editor dialog) inside this box. */}
      <span className="absolute block aspect-square" style={{ left: "2.5%", top: "10.3%", height: "77%" }}>
        {avatar ?? (url && !imgFailed ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" referrerPolicy="no-referrer" decoding="async" onError={() => setImgFailed(true)} className="h-full w-full rounded-full object-cover" />
        ) : (
          <span aria-hidden="true" className="grid h-full w-full place-items-center rounded-full text-center font-display text-[clamp(13px,4vw,22px)] font-extrabold leading-none text-white" style={{ background: "#34323e" }}>
            {initials(name)}
          </span>
        ))}
      </span>
      <span className="absolute top-1/2 min-w-0 -translate-y-1/2" style={{ left: "19%", right: "17%" }}>
        <span className="flex min-w-0 items-center gap-1.5">
          <NameTag className="min-w-0 truncate font-display text-[clamp(15px,4.5vw,24px)] font-extrabold leading-tight text-white">{name}</NameTag>
          {badge && <span className="shrink-0">{badge}</span>}
        </span>
        {sub && <span className="block truncate text-[clamp(11px,3vw,14px)] font-semibold text-white/85">{sub}</span>}
      </span>
    </section>
  );
}

/** Square room badge with initials, on sun. */
export function RoomBadge({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-md bg-sun font-display font-extrabold text-plum">
      {initials(name.replace(/[^A-Za-z ]/g, " "))}
    </span>
  );
}

/** Calendar-style day + month block. */
export function DateBlock({ month, day }: { month: number; day: number }) {
  return (
    <span className="block w-11 rounded-sm border border-line bg-surface py-[3px] text-center leading-tight">
      <b className="block font-display text-[17px] text-plum">{String(day).padStart(2, "0")}</b>
      <span className="text-[11px] font-bold text-accent">{MONTHS[month - 1]}</span>
    </span>
  );
}

/** Accessible on/off switch built on a native checkbox. */
export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-h-12 cursor-pointer items-center justify-between gap-3 py-1.5 text-sm">
      <span>
        <span className="block font-medium text-ink">{label}</span>
        {hint && <span className="hint block">{hint}</span>}
      </span>
      <span className="relative inline-flex shrink-0">
        <input id={id} type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-6 w-[42px] rounded-full bg-[var(--switch-off)] transition-colors peer-checked:bg-mint peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-sky" />
        <span className="absolute left-[3px] top-[3px] h-[18px] w-[18px] rounded-full bg-white transition-transform duration-200 peer-checked:translate-x-[18px]" />
      </span>
    </label>
  );
}

/** Live countdown to midnight IST of a date. `tone="pink"` for the pink celebration card. */
export function Countdown({ date, tone = "light" }: { date: string; tone?: "light" | "pink" }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!now) return <div className="h-[52px]" />;
  const c = countdownTo(startOfDayIST(date), now);
  if (c.done) return <p className="font-display text-xl font-extrabold">It&apos;s today!</p>;
  const cells: [number, string][] = [
    [c.days, "days"],
    [c.hours, "hrs"],
    [c.minutes, "min"],
    [c.seconds, "sec"],
  ];
  const cell = tone === "pink" ? "bg-white/20 text-white" : "bg-surface border border-line text-plum";
  return (
    <div className="flex gap-1.5" role="timer" aria-label={`${c.days} days ${c.hours} hours ${c.minutes} minutes to go`}>
      {cells.map(([v, l]) => (
        <div key={l} className={`min-w-[52px] rounded-sm px-2 py-1.5 text-center ${cell}`} aria-hidden="true">
          <b className="block font-mono text-lg">{String(v).padStart(2, "0")}</b>
          <span className="text-[11px]">{l}</span>
        </div>
      ))}
    </div>
  );
}

/** ARIA tabs (arrow keys move between tabs). */
export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 rounded-md bg-surface-2 p-1">
      {tabs.map((t, i) => (
        <button
          key={t.id}
          id={`tab-${t.id}`}
          role="tab"
          type="button"
          aria-selected={value === t.id}
          aria-controls={`panel-${t.id}`}
          tabIndex={value === t.id ? 0 : -1}
          onClick={() => onChange(t.id)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
            const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]!;
            onChange(next.id);
            document.getElementById(`tab-${next.id}`)?.focus();
          }}
          className={`min-h-10 flex-1 rounded-[9px] px-1 text-[13px] font-bold transition-colors ${value === t.id ? "bg-surface text-plum" : "text-muted hover:text-plum"}`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function TabPanel({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} tabIndex={0} className="flex flex-col gap-3.5 outline-none">
      {children}
    </div>
  );
}

export function roleLabel(role: string) {
  return role === "moderator" ? "Moderator" : role === "co_moderator" ? "Co-moderator" : "Member";
}
