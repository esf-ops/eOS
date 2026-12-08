/**
 * ESF Rewards: the one email the Brain sends itself, "You're approved", when staff approve or add a member.
 * Sent through the existing Resend client from no-reply@eliteosfab.com. Off unless
 * DEALER_PORTAL_WELCOME_EMAIL_ENABLED=1. Sign-in codes are still sent by Supabase, not here.
 */
import { sendEstimateEmail } from "../email/emailClient.js";

export const WELCOME_EMAIL_FLAG = "DEALER_PORTAL_WELCOME_EMAIL_ENABLED";
const FROM = "Elite Stone Fabrication <no-reply@eliteosfab.com>";
const RED = "#b91c1c";
const RED_DARK = "#7f1d1d";
const INK = "#141821";
const SOFT = "#414855";
const MUTED = "#79808c";
const PORCELAIN = "#f5f3f0";
const DISPLAY = "Copperplate,'Copperplate Gothic Light','Copperplate Gothic',Georgia,serif";
const BODY = "'Helvetica Neue',Helvetica,Arial,sans-serif";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const firstName = (full) => String(full ?? "").trim().split(/\s+/)[0] || "there";

/**
 * @param {{ fullName: string, email: string, company?: string|null, programName?: string|null, appUrl: string, locations?: string[] }} m
 * @returns {{ subject: string, html: string, text: string }}
 */
export function buildWelcomeEmail(m) {
  const base = String(m.appUrl || "").replace(/\/+$/, "");
  const signIn = `${base}/partners`;
  const program = m.programName || "ESF Rewards";
  const first = firstName(m.fullName);
  const locations = (m.locations?.length ? m.locations : ["ESF Dyersville", "ESF Lisbon", "ESF Iowa City"]).join(" &nbsp;·&nbsp; ");
  const subject = `You're approved for ${program}`;
  const step = (n, title, copy) => `
              <tr>
                <td width="44" valign="top" style="padding:0 0 18px 0;">
                  <div style="width:30px;height:30px;line-height:30px;border-radius:15px;background:${RED};color:#ffffff;font-family:${BODY};font-size:14px;font-weight:bold;text-align:center;">${n}</div>
                </td>
                <td valign="top" class="esf-step" style="padding:3px 0 18px 0;font-family:${BODY};font-size:15px;line-height:22px;color:${SOFT};word-break:break-word;">
                  <strong style="color:${INK};">${title}</strong><br>${copy}
                </td>
              </tr>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light">
<title>${esc(subject)}</title>
<style>
  /* Phones: edge-to-edge card, tighter side padding, bigger tap target. Clients without <style> keep the desktop layout. */
  @media only screen and (max-width: 620px) {
    .esf-outer { padding: 0 !important; }
    .esf-card { border-radius: 0 !important; box-shadow: none !important; }
    .esf-logo-cell { padding: 26px 20px 20px 20px !important; }
    .esf-hero { padding: 34px 22px 36px 22px !important; }
    .esf-title { font-size: 31px !important; line-height: 37px !important; letter-spacing: 1px !important; }
    .esf-lede { font-size: 16px !important; line-height: 24px !important; }
    .esf-px { padding-left: 22px !important; padding-right: 22px !important; }
    .esf-step { font-size: 16px !important; line-height: 24px !important; }
    .esf-btn-table { width: 100% !important; }
    .esf-btn { display: block !important; padding: 17px 20px !important; font-size: 17px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:${PORCELAIN};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Welcome, ${esc(first)}. Sign in with your email and start earning 2% on the jobs you send to ESF.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PORCELAIN};">
  <tr>
    <td align="center" class="esf-outer" style="padding:32px 12px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="esf-card" style="width:100%;max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden;box-shadow:0 10px 30px rgba(20,24,33,0.08);">
        <tr>
          <td align="center" class="esf-logo-cell" style="padding:30px 32px 24px 32px;background:#ffffff;">
            <a href="${esc(base)}" style="text-decoration:none;color:${RED};"><img src="${esc(base)}/esf-logo.png" width="210" height="63" alt="ELITE STONE FABRICATION" style="display:block;border:0;width:210px;height:auto;margin:0 auto;font-family:${DISPLAY};font-size:20px;line-height:26px;letter-spacing:2px;color:${RED};font-weight:bold;text-align:center;"></a>
          </td>
        </tr>
        <tr>
          <td align="center" bgcolor="${RED}" class="esf-hero" style="background:${RED};background-image:linear-gradient(140deg,${RED},${RED_DARK});padding:44px 32px 46px 32px;">
            <div style="font-family:${BODY};font-size:12px;letter-spacing:3px;text-transform:uppercase;color:#fde2e2;font-weight:bold;">${esc(program)}</div>
            <div class="esf-title" style="font-family:${DISPLAY};font-size:38px;line-height:44px;letter-spacing:2px;color:#ffffff;padding-top:12px;">You're approved</div>
            <div class="esf-lede" style="font-family:${BODY};font-size:17px;line-height:25px;color:#ffe8e8;padding-top:12px;">Welcome, ${esc(first)}. You now earn <strong style="color:#ffffff;">2%</strong> on every job you send to ESF.</div>
          </td>
        </tr>
        <tr>
          <td class="esf-px" style="padding:36px 40px 8px 40px;">
            <div style="font-family:${BODY};font-size:16px;line-height:25px;color:${SOFT};">
              ${m.company ? `You're set up under <strong style="color:${INK};">${esc(m.company)}</strong>. ` : ""}Here's how it works:
            </div>
          </td>
        </tr>
        <tr>
          <td class="esf-px" style="padding:18px 40px 4px 40px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${step(1, "Sign in", `Use <strong style="color:${INK};">${esc(m.email)}</strong>. We'll email you a code. No password.`)}${step(2, "Submit your jobs", "Job name, customer, ESF location, and whether it's a sale or referral.")}${step(3, "Get paid", "2% of the final paid invoice. Request your payout any time.")}
            </table>
          </td>
        </tr>
        <tr>
          <td align="center" class="esf-px" style="padding:8px 40px 38px 40px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" class="esf-btn-table">
              <tr>
                <td align="center" bgcolor="${RED}" style="border-radius:12px;background:${RED};">
                  <a href="${esc(signIn)}" class="esf-btn" style="display:inline-block;padding:16px 38px;font-family:${BODY};font-size:16px;font-weight:bold;letter-spacing:0.5px;color:#ffffff;text-decoration:none;border-radius:12px;">Sign in to ESF Rewards</a>
                </td>
              </tr>
            </table>
            <div style="font-family:${BODY};font-size:13px;line-height:20px;color:${MUTED};padding-top:14px;">Or open <a href="${esc(signIn)}" style="color:${RED};text-decoration:underline;">${esc(base.replace(/^https?:\/\//, ""))}</a> on your phone. Add it to your home screen to keep it handy.</div>
          </td>
        </tr>
        <tr>
          <td class="esf-px" style="padding:0 40px;"><div style="height:1px;background:#ebe7e2;line-height:1px;font-size:1px;">&nbsp;</div></td>
        </tr>
        <tr>
          <td align="center" class="esf-px" style="padding:22px 40px 30px 40px;font-family:${BODY};font-size:12px;line-height:19px;color:${MUTED};">
            <div style="font-family:${DISPLAY};font-size:13px;letter-spacing:2px;color:${INK};">ELITE STONE FABRICATION</div>
            <div style="padding-top:4px;">${locations}</div>
            <div style="padding-top:12px;">You're receiving this because ESF approved your ${esc(program)} sign-up. Questions? Reach out to your ESF sales contact.</div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;

  const text = [
    `You're approved for ${program}`,
    "",
    `Welcome, ${first}. You now earn 2% on every job you send to ESF.`,
    m.company ? `You're set up under ${m.company}.` : "",
    "",
    `1. Sign in: use ${m.email}. We'll email you a code. No password.`,
    "2. Submit your jobs: job name, customer, ESF location, and sale or referral.",
    "3. Get paid: 2% of the final paid invoice. Request your payout any time.",
    "",
    `Sign in: ${signIn}`,
    "",
    "Elite Stone Fabrication",
    (m.locations?.length ? m.locations : ["ESF Dyersville", "ESF Lisbon", "ESF Iowa City"]).join(" · ")
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");

  return { subject, html, text };
}


const usd = (cents) => (Number(cents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

/**
 * Member email about one job: "jobApproved" (ESF approved the job) or "rewardReady" (paid in full, reward ready).
 * Same look as the "You're approved" email.
 * @param {"jobApproved"|"rewardReady"} kind
 * @param {{ fullName: string, jobName: string, customerName?: string|null, location?: string|null, programName?: string|null, appUrl: string, locations?: string[], rewardCents?: number, invoiceTotalCents?: number }} m
 * @returns {{ subject: string, html: string, text: string }}
 */
export function buildJobUpdateEmail(kind, m) {
  const base = String(m.appUrl || "").replace(/\/+$/, "");
  const link = `${base}/partners`;
  const program = m.programName || "ESF Rewards";
  const first = firstName(m.fullName);
  const job = oneLine(m.jobName, 80);
  const locs = m.locations?.length ? m.locations : ["ESF Dyersville", "ESF Lisbon", "ESF Iowa City"];
  const detail = [m.customerName, m.location].map((x) => oneLine(x, 80)).filter(Boolean).join(" · ");
  const ready = kind === "rewardReady";
  const amount = ready && m.rewardCents ? usd(m.rewardCents) : null;
  const subject = ready ? `Your ${amount ? `${amount} ` : ""}reward is ready: ${job}` : `Job approved: ${job}`;
  const title = ready ? "Reward ready" : "Job approved";
  const lede = ready
    ? `${esc(first)}, <strong style="color:#ffffff;">${esc(job)}</strong> is paid in full.${amount ? ` Your reward is <strong style="color:#ffffff;">${amount}</strong>.` : ""}`
    : `Good news, ${esc(first)}. ESF approved <strong style="color:#ffffff;">${esc(job)}</strong>.`;
  const next = ready
    ? `Request your payout in ${esc(program)} any time. ESF aims to send it within 48 hours of your request.${m.invoiceTotalCents ? `<br><span style="color:${MUTED};">Final paid invoice: ${usd(m.invoiceTotalCents)}</span>` : ""}`
    : "You earn 2% of the final paid invoice. We'll email you again when your reward is ready to pay out.";
  const button = ready ? "Request my payout" : "View my rewards";
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light">
<title>${esc(subject)}</title>
<style>
  @media only screen and (max-width: 620px) {
    .esf-outer { padding: 0 !important; }
    .esf-card { border-radius: 0 !important; box-shadow: none !important; }
    .esf-hero { padding: 34px 22px 36px 22px !important; }
    .esf-title { font-size: 31px !important; line-height: 37px !important; letter-spacing: 1px !important; }
    .esf-px { padding-left: 22px !important; padding-right: 22px !important; }
    .esf-btn-table { width: 100% !important; }
    .esf-btn { display: block !important; padding: 17px 20px !important; font-size: 17px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:${PORCELAIN};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${ready ? `${esc(job)} is paid in full.${amount ? ` Your reward: ${amount}.` : ""}` : `ESF approved ${esc(job)}.`}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PORCELAIN};">
  <tr>
    <td align="center" class="esf-outer" style="padding:32px 12px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="esf-card" style="width:100%;max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden;box-shadow:0 10px 30px rgba(20,24,33,0.08);">
        <tr>
          <td align="center" style="padding:30px 32px 24px 32px;background:#ffffff;">
            <a href="${esc(base)}" style="text-decoration:none;color:${RED};"><img src="${esc(base)}/esf-logo.png" width="210" height="63" alt="ELITE STONE FABRICATION" style="display:block;border:0;width:210px;height:auto;margin:0 auto;font-family:${DISPLAY};font-size:20px;line-height:26px;letter-spacing:2px;color:${RED};font-weight:bold;text-align:center;"></a>
          </td>
        </tr>
        <tr>
          <td align="center" bgcolor="${RED}" class="esf-hero" style="background:${RED};background-image:linear-gradient(140deg,${RED},${RED_DARK});padding:40px 32px 42px 32px;">
            <div style="font-family:${BODY};font-size:12px;letter-spacing:3px;text-transform:uppercase;color:#fde2e2;font-weight:bold;">${esc(program)}</div>
            <div class="esf-title" style="font-family:${DISPLAY};font-size:38px;line-height:44px;letter-spacing:2px;color:#ffffff;padding-top:12px;">${title}</div>
            <div style="font-family:${BODY};font-size:17px;line-height:25px;color:#ffe8e8;padding-top:12px;">${lede}</div>
          </td>
        </tr>
        <tr>
          <td class="esf-px" style="padding:32px 40px 8px 40px;font-family:${BODY};font-size:16px;line-height:25px;color:${SOFT};">
            ${detail ? `<div style="color:${INK};font-weight:bold;padding-bottom:8px;">${esc(detail)}</div>` : ""}${next}
          </td>
        </tr>
        <tr>
          <td align="center" class="esf-px" style="padding:22px 40px 36px 40px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" class="esf-btn-table">
              <tr>
                <td align="center" bgcolor="${RED}" style="border-radius:12px;background:${RED};">
                  <a href="${esc(link)}" class="esf-btn" style="display:inline-block;padding:16px 38px;font-family:${BODY};font-size:16px;font-weight:bold;letter-spacing:0.5px;color:#ffffff;text-decoration:none;border-radius:12px;">${button}</a>
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td class="esf-px" style="padding:0 40px;"><div style="height:1px;background:#ebe7e2;line-height:1px;font-size:1px;">&nbsp;</div></td>
        </tr>
        <tr>
          <td align="center" class="esf-px" style="padding:22px 40px 30px 40px;font-family:${BODY};font-size:12px;line-height:19px;color:${MUTED};">
            <div style="font-family:${DISPLAY};font-size:13px;letter-spacing:2px;color:${INK};">ELITE STONE FABRICATION</div>
            <div style="padding-top:4px;">${locs.map(esc).join(" &nbsp;·&nbsp; ")}</div>
            <div style="padding-top:12px;">You're receiving this because you're a ${esc(program)} member. Questions? Reach out to your ESF sales contact.</div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
  const text = [
    subject,
    "",
    ready ? `${first}, ${job} is paid in full.${amount ? ` Your reward is ${amount}.` : ""}` : `Good news, ${first}. ESF approved ${job}.`,
    detail,
    "",
    ready ? "Request your payout any time. ESF aims to send it within 48 hours of your request." : "You earn 2% of the final paid invoice. We'll email you again when your reward is ready to pay out.",
    ready && m.invoiceTotalCents ? `Final paid invoice: ${usd(m.invoiceTotalCents)}` : "",
    "",
    `${button}: ${link}`,
    "",
    "Elite Stone Fabrication",
    locs.join(" · ")
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
  return { subject, html, text };
}

/**
 * The service's `notify` dependency. Never throws: a failed email never undoes an approval.
 * @param {{ appUrl: string, send?: typeof sendEstimateEmail }} cfg
 */
export function createWelcomeEmailNotifier({ appUrl, send = sendEstimateEmail }) {
  return {
    async memberApproved(m) {
      try {
        const { subject, html, text } = buildWelcomeEmail({ ...m, appUrl });
        const r = await send({ provider: "resend", from: FROM, to: [m.email], subject, html, text });
        return r?.ok && !r?.skipped ? { sent: true, messageId: r.messageId ?? null } : { sent: false, error: String(r?.error || "not sent") };
      } catch (e) {
        return { sent: false, error: String(e?.message || e) };
      }
    },
    jobApproved: (m) => sendJobUpdate("jobApproved", m),
    rewardReady: (m) => sendJobUpdate("rewardReady", m)
  };
  async function sendJobUpdate(kind, m) {
    try {
      const { subject, html, text } = buildJobUpdateEmail(kind, { ...m, appUrl });
      const r = await send({ provider: "resend", from: FROM, to: [m.email], subject, html, text });
      return r?.ok && !r?.skipped ? { sent: true, messageId: r.messageId ?? null } : { sent: false, error: String(r?.error || "not sent") };
    } catch (e) {
      return { sent: false, error: String(e?.message || e) };
    }
  }
}

// ── Staff alerts: a short email to ESF staff for each new sign-up and each new job ──────────

export const STAFF_ALERTS_FLAG = "DEALER_PORTAL_STAFF_ALERTS_ENABLED";
export const STAFF_ALERT_EMAILS_ENV = "DEALER_PORTAL_STAFF_ALERT_EMAILS";
/** Sign-ups are public, so a flood can't run through the Resend quota: at most this many alerts per hour per server instance. */
export const STAFF_ALERTS_PER_HOUR = 30;

/** Member-typed text going into a subject line: one line, no control characters. */
const oneLine = (s, max = 80) => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** Comma/space/semicolon separated list -> valid, lower-cased, de-duplicated addresses. */
export function parseAlertRecipients(raw) {
  return [...new Set(String(raw ?? "").split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)))].slice(0, 10);
}

/**
 * @param {{ kind: "signup" | "job", adminUrl: string, rows: [string, string|null|undefined][], headline: string, note?: string|null }} a
 * @returns {{ subject: string, html: string, text: string }}
 */
export function buildStaffAlertEmail(a) {
  const base = String(a.adminUrl || "").replace(/\/+$/, "");
  const label = a.kind === "signup" ? "New sign-up" : a.kind === "payout_returned" ? "Payout came back" : "New job";
  const subject = `ESF Rewards: ${label.toLowerCase()} · ${oneLine(a.headline)}`;
  const rows = a.rows.filter(([, v]) => v != null && String(v).trim() !== "");
  const action = a.kind === "payout_returned" ? "It's back under Payouts > Requested. Check the reason, then send it again." : "Approve or decline it in your Queue.";
  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${PORCELAIN};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(oneLine(a.headline, 140))}. ${action}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PORCELAIN};">
  <tr>
    <td align="center" style="padding:24px 12px;">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;border-top:5px solid ${RED};">
        <tr>
          <td style="padding:24px 28px 6px 28px;font-family:${BODY};">
            <div style="font-size:11px;letter-spacing:2.5px;text-transform:uppercase;color:${RED};font-weight:bold;">ESF Rewards · ${label}</div>
            <div style="font-family:${DISPLAY};font-size:24px;line-height:30px;letter-spacing:1px;color:${INK};padding-top:8px;word-break:break-word;">${esc(a.headline)}</div>
          </td>
        </tr>
        ${a.note ? `<tr><td style="padding:12px 28px 0 28px;"><div style="font-family:${BODY};font-size:14px;line-height:20px;color:${RED_DARK};background:#fdecec;border-radius:8px;padding:10px 12px;"><strong>${esc(a.note)}</strong></div></td></tr>` : ""}
        <tr>
          <td style="padding:14px 28px 4px 28px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows.map(([k, v]) => `
              <tr>
                <td valign="top" width="110" style="padding:7px 10px 7px 0;font-family:${BODY};font-size:13px;color:${MUTED};border-bottom:1px solid #f0ece6;">${esc(k)}</td>
                <td valign="top" style="padding:7px 0;font-family:${BODY};font-size:15px;line-height:21px;color:${INK};border-bottom:1px solid #f0ece6;word-break:break-word;">${esc(v)}</td>
              </tr>`).join("")}
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 28px 26px 28px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
              <td align="center" bgcolor="${RED}" style="border-radius:10px;background:${RED};">
                <a href="${esc(base)}" style="display:inline-block;padding:13px 26px;font-family:${BODY};font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:10px;">${a.kind === "payout_returned" ? "Open Payouts" : "Open the Queue"}</a>
              </td>
            </tr></table>
            <div style="font-family:${BODY};font-size:12px;line-height:18px;color:${MUTED};padding-top:14px;">${action} You get this because you're on the ESF Rewards alert list.</div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
  const text = [`ESF Rewards: ${label}`, "", a.headline, a.note ? `\n${a.note}` : "", "", ...rows.map(([k, v]) => `${k}: ${v}`), "", `${action} ${base}`].filter((l, i, arr) => l !== "" || arr[i - 1] !== "").join("\n");
  return { subject, html, text };
}

/**
 * The service's `alerts` dependency. Never throws: an alert that fails to send never loses a sign-up or job.
 * @param {{ adminUrl: string, to: string[], send?: typeof sendEstimateEmail, now?: () => number }} cfg
 */
export function createStaffAlertNotifier({ adminUrl, to, send = sendEstimateEmail, now = () => Date.now() }) {
  const sentAt = [];
  async function deliver(email) {
    const t = now();
    while (sentAt.length && t - sentAt[0] > 3600_000) sentAt.shift();
    if (sentAt.length >= STAFF_ALERTS_PER_HOUR) return { sent: false, error: "hourly alert limit reached" };
    sentAt.push(t);
    try {
      const r = await send({ provider: "resend", from: FROM, to, ...email });
      return r?.ok && !r?.skipped ? { sent: true, messageId: r.messageId ?? null } : { sent: false, error: String(r?.error || "not sent") };
    } catch (e) {
      return { sent: false, error: String(e?.message || e) };
    }
  }
  return {
    /** @param {{ fullName: string, company: string, role?: string|null, email: string, phone?: string|null }} s */
    signUp(s) {
      return deliver(buildStaffAlertEmail({
        kind: "signup",
        adminUrl,
        headline: `${s.fullName} · ${s.company}`,
        rows: [["Name", s.fullName], ["Company", s.company], ["Role", s.role], ["Email", s.email], ["Phone", s.phone]]
      }));
    },
    /** @param {{ memberName: string, company?: string|null, jobName: string, customerName: string, location: string, path: string, quoteRef?: string|null, duplicate?: boolean }} j */
    jobSubmitted(j) {
      return deliver(buildStaffAlertEmail({
        kind: "job",
        adminUrl,
        headline: `${j.jobName} · ${j.memberName}`,
        note: j.duplicate ? "Possible duplicate: another member already submitted this customer or quote #." : null,
        rows: [["Job", j.jobName], ["Customer", j.customerName], ["Member", j.memberName], ["Company", j.company], ["Location", j.location], ["Type", j.path === "sale" ? "Sale" : "Referral"], ["Quote #", j.quoteRef]]
      }));
    },
    /** A sent payout came back (bank return, failure, cancel). @param {{ memberName: string, jobName?: string, amountCents: number, reason: string }} p */
    payoutReturned(p) {
      const amount = `$${(Number(p.amountCents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      return deliver(buildStaffAlertEmail({
        kind: "payout_returned",
        adminUrl,
        headline: `${amount} to ${p.memberName}`,
        note: p.reason,
        rows: [["Member", p.memberName], ["Job", p.jobName], ["Amount", amount]]
      }));
    }
  };
}
