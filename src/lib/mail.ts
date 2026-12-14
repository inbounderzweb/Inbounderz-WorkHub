import "server-only";
import nodemailer from "nodemailer";

/**
 * Sends email over SMTP (Gmail app password works). Configured entirely from the environment:
 *   SMTP_USER      the mailbox that sends (e.g. you@gmail.com)
 *   SMTP_PASSWORD  its app password (NOT the normal account password)
 *   SMTP_HOST      default smtp.gmail.com
 *   SMTP_PORT      default 465 (SSL). 587 uses STARTTLS.
 *   SMTP_FROM      optional "Inbounderz WorkHub <you@gmail.com>"; defaults to SMTP_USER
 */
export const mailConfigured = () => !!(process.env.SMTP_USER && process.env.SMTP_PASSWORD);

declare global {
  var __mailer: ReturnType<typeof nodemailer.createTransport> | undefined;
}

function transport() {
  if (!globalThis.__mailer) {
    const port = Number(process.env.SMTP_PORT) || 465;
    globalThis.__mailer = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port,
      secure: port === 465,
      // Gmail shows app passwords in groups of four with spaces; the spaces are not part of the password.
      auth: { user: process.env.SMTP_USER, pass: (process.env.SMTP_PASSWORD ?? "").replace(/\s+/g, "") },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }
  return globalThis.__mailer;
}

/** Returns true when the message was accepted by the mail server. Never throws, never logs secrets. */
export async function sendMail(input: { to: string; subject: string; text: string; html: string }): Promise<boolean> {
  if (!mailConfigured()) return false;
  try {
    await transport().sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, ...input });
    return true;
  } catch (err) {
    console.error("[mail] could not send:", err instanceof Error ? err.message : err);
    return false;
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function passwordResetEmail(name: string, url: string, minutes: number) {
  const subject = "Reset your Inbounderz WorkHub password";
  const text = `Hi ${name},\n\nUse this link to choose a new password. It works once and expires in ${minutes} minutes:\n\n${url}\n\nIf you didn't ask for this, you can ignore this email. Your password won't change.\n\nInbounderz WorkHub`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;color:#111">
<h2 style="margin:0 0 12px">Reset your password</h2>
<p>Hi ${esc(name)},</p>
<p>Use the button below to choose a new password. It works once and expires in ${minutes} minutes.</p>
<p><a href="${esc(url)}" style="display:inline-block;background:#15803d;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600">Choose a new password</a></p>
<p style="font-size:13px;color:#555">Or paste this link into your browser:<br>${esc(url)}</p>
<p style="font-size:13px;color:#555">If you didn't ask for this, ignore this email. Your password won't change.</p></div>`;
  return { subject, text, html };
}
