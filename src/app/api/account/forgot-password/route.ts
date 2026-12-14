import { after } from "next/server";
import { parseBody, withPublic } from "@/lib/api";
import { mailConfigured, passwordResetEmail, sendMail } from "@/lib/mail";
import { forgotPasswordSchema } from "@/lib/validations/auth";
import { RESET_MINUTES, requestPasswordReset } from "@/services/account.service";

export const POST = withPublic(async (req) => {
  const { email } = await parseBody(req, forgotPasswordSchema);
  const baseUrl = process.env.AUTH_URL ?? req.nextUrl.origin;
  const reset = await requestPasswordReset(email, baseUrl);
  if (reset) {
    if (mailConfigured()) {
      // Sent after the response so the reply takes the same time whether or not the account exists.
      after(() => sendMail({ to: email, ...passwordResetEmail(reset.name, reset.url, RESET_MINUTES) }));
    } else {
      // No SMTP set up: the link goes to the server log only, never into the response.
      console.info(`[password-reset] SMTP is not configured. Reset link for ${email}: ${reset.url}`);
    }
  }
  // Identical response whether or not the account exists (no enumeration).
  return { ok: true, message: "If an account exists for that email, a reset link has been sent." };
});
