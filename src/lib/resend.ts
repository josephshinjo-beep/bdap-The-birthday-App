import "server-only";
import { SITE_NAME, SITE_URL, SUPPORT_EMAIL } from "@/lib/site";

export type AuthEmailKind = "magic_link" | "reset_password";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function buildEmailHtml({ kind, actionUrl, siteUrl }: { kind: AuthEmailKind; actionUrl: string; siteUrl: string }): {
  subject: string;
  html: string;
  text: string;
} {
  const isReset = kind === "reset_password";
  const subject = isReset ? "Reset your bdap password" : "Verify your email to join bdap";
  const ctaLabel = isReset ? "RESET PASSWORD" : "VERIFY EMAIL & CONTINUE";
  const intro = isReset
    ? "We received a request to reset the password for your bdap account."
    : "Thank you for signing up for bdap — your class birthday & celebration space.";
  const instructions = isReset
    ? "To verify your email and choose a new password (or jump straight back in and change it later), click the button below."
    : "To kick off your journey, click the button below to verify your email address and set up a strong password.";
  const security =
    "Your privacy and security are our top priorities. This single-use magic link expires shortly and only works once.";

  const safeUrl = escapeHtml(actionUrl);
  const safeSite = escapeHtml(siteUrl);
  const year = new Date().getFullYear();

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#1c1c1e;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#e4e4e7;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#1c1c1e;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:580px;background-color:#141414;border:1px solid #27272a;border-radius:8px;overflow:hidden;">
          <tr>
            <td style="padding:28px 32px 16px 32px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td style="width:34px;height:34px;border-radius:8px;border:2px solid #3b82f6;text-align:center;vertical-align:middle;font-size:16px;font-weight:800;color:#facc15;">
                          &#9993;
                        </td>
                        <td style="padding-left:10px;font-size:20px;font-weight:800;color:#ffffff;letter-spacing:-0.3px;">
                          ${escapeHtml(SITE_NAME)}
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle">
                    <table role="presentation" cellspacing="3" cellpadding="0" border="0">
                      <tr>
                        <td style="width:14px;height:14px;border:2px solid #ef4444;border-radius:3px;"></td>
                        <td style="width:14px;height:14px;border:2px solid #22c55e;border-radius:3px;"></td>
                        <td style="width:14px;height:14px;border:2px solid #3b82f6;border-radius:3px;"></td>
                        <td style="width:14px;height:14px;border:2px solid #eab308;border-radius:3px;"></td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <tr>
            <td style="padding:18px 32px 8px 32px;font-size:15px;line-height:1.6;color:#e4e4e7;">
              <p style="margin:0 0 18px 0;font-size:15px;font-weight:600;color:#ffffff;">Hello,</p>
              <p style="margin:0 0 16px 0;">${escapeHtml(intro)}</p>
              <p style="margin:0 0 16px 0;">${escapeHtml(instructions)}</p>
              <p style="margin:0 0 26px 0;">${escapeHtml(security)}</p>
            </td>
          </tr>

          <tr>
            <td align="center" style="padding:4px 32px 26px 32px;">
              <a href="${safeUrl}" target="_blank" rel="noopener noreferrer"
                 style="display:inline-block;background-color:#e84c3d;color:#ffffff;font-size:13px;font-weight:700;letter-spacing:0.6px;text-decoration:none;padding:14px 28px;border-radius:6px;">
                ${ctaLabel}
              </a>
            </td>
          </tr>

          <tr>
            <td style="padding:0 32px 22px 32px;font-size:13px;line-height:1.6;color:#a1a1aa;">
              <p style="margin:0 0 12px 0;">
                If the button doesn&apos;t work, open this link in your browser:<br />
                <a href="${safeUrl}" style="color:#60a5fa;word-break:break-all;">${safeUrl}</a>
              </p>
              <p style="margin:0;">
                Didn&apos;t request this email? You can safely ignore it and no changes will be made.
              </p>
            </td>
          </tr>

          <tr>
            <td style="padding:10px 32px 28px 32px;font-size:14px;line-height:1.6;color:#d4d4d8;">
              <p style="margin:0 0 10px 0;">Regards,</p>
              <p style="margin:0;font-weight:700;color:#ffffff;">The ${escapeHtml(SITE_NAME)} Team</p>
              <p style="margin:2px 0 0 0;font-size:13px;color:#a1a1aa;">
                Website: <a href="${safeSite}" style="color:#60a5fa;text-decoration:none;">${safeSite}</a>
              </p>
            </td>
          </tr>

          <tr>
            <td style="background-color:#262629;padding:18px 24px;font-size:12px;line-height:1.6;color:#a1a1aa;">
              <p style="margin:0 0 8px 0;">
                You received this email because someone entered your address to sign in or reset a password on <strong style="color:#ffffff;">${escapeHtml(SITE_NAME)}</strong>.
              </p>
              <p style="margin:0 0 8px 0;">
                Questions? Contact <a href="mailto:${escapeHtml(SUPPORT_EMAIL)}" style="color:#60a5fa;text-decoration:underline;">${escapeHtml(SUPPORT_EMAIL)}</a>
                &nbsp;&middot;&nbsp;
                <a href="${safeSite}/privacy" style="color:#d4d4d8;text-decoration:underline;">Privacy Policy</a>
                &nbsp;&middot;&nbsp;
                <a href="${safeSite}/terms" style="color:#d4d4d8;text-decoration:underline;">Terms</a>
              </p>
              <p style="margin:0;color:#71717a;">&copy; ${year} ${escapeHtml(SITE_NAME)} &middot; ${safeSite} &middot; Secret birthday reminders &amp; chip-ins for college classes.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = `${intro}\n\n${instructions}\n\n${ctaLabel}: ${actionUrl}\n\n${security}\n\nRegards,\nThe ${SITE_NAME} Team\n${siteUrl}\n\nYou received this email because someone requested a sign-in or password reset link on ${SITE_NAME}.\nSupport: ${SUPPORT_EMAIL} · Privacy: ${siteUrl}/privacy · Terms: ${siteUrl}/terms`;

  return { subject, html, text };
}

export async function sendAuthEmail({
  to,
  kind,
  actionUrl,
  siteUrl = SITE_URL,
}: {
  to: string;
  kind: AuthEmailKind;
  actionUrl: string;
  siteUrl?: string;
}): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error("Email sending isn't configured yet (RESEND_API_KEY is missing).");
  }
  const trimmedFrom = process.env.RESEND_FROM_EMAIL?.trim() ?? "";
  const unwrappedFrom =
    (trimmedFrom.startsWith('"') && trimmedFrom.endsWith('"')) || (trimmedFrom.startsWith("'") && trimmedFrom.endsWith("'"))
      ? trimmedFrom.slice(1, -1).trim()
      : trimmedFrom;
  const from = unwrappedFrom || `${SITE_NAME} <onboarding@resend.dev>`;
  const { subject, html, text } = buildEmailHtml({ kind, actionUrl, siteUrl });

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to: [to], subject, html, text }),
    signal: AbortSignal.timeout(10000),
    cache: "no-store",
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error("Resend email failed", res.status, body);
    throw new Error("Couldn't send the verification email. Please try again.");
  }
}
