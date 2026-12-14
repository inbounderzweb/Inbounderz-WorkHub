import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import bcrypt from "bcryptjs";
import { authConfig } from "./auth.config";
import { connectDB } from "@/lib/db";
import { loginSchema } from "@/lib/validations/auth";
import { getRoleById } from "@/lib/roles";
import { ensureEnvAdmin, isEnvAdmin, matchesEnvPassword } from "@/lib/auth/env-admin";
import { User } from "@/models";
import { recordAudit } from "@/lib/audit";
import { handleGoogleSignIn } from "@/services/access-request.service";

/** Google sign-in is offered only when both keys are set. */
export const GOOGLE_ENABLED = !!(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
// Pre-computed hash used to keep response timing constant for unknown emails.
const DUMMY_HASH = "$2b$12$m7NGgw7KPEqLEgzgp1GpVOcxy9jGTGmn76AUsa1YB6UbupwzazvLO";

class InvalidCredentials extends CredentialsSignin {
  code = "invalid_credentials";
}
class AccountLocked extends CredentialsSignin {
  code = "account_locked";
}
class AccountInactive extends CredentialsSignin {
  code = "account_inactive";
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    /**
     * Google never creates a session by itself. Only a person who already has an ACTIVE account gets in;
     * everyone else is sent back to the sign-in page with the reason, and (if new) queued for approval.
     */
    async signIn({ account, profile }) {
      if (account?.provider !== "google") return true;
      await connectDB();
      const outcome = await handleGoogleSignIn({
        email: profile?.email,
        name: profile?.name,
        picture: (profile as { picture?: string } | undefined)?.picture,
        sub: profile?.sub,
        email_verified: (profile as { email_verified?: boolean } | undefined)?.email_verified,
      });
      if (outcome.kind === "deny") return `/login?reason=google-${outcome.reason}`;
      return true;
    },
    async jwt({ token, user, account, profile }) {
      if (account?.provider === "google") {
        // Replace everything Google gave us with our own record; the Google id is never used as ours.
        const email = profile?.email?.toLowerCase();
        const dbUser = email ? await User.findOne({ email, status: "ACTIVE" }).select("role sessionVersion name").lean() : null;
        const role = dbUser ? await getRoleById(dbUser.role) : null;
        if (!dbUser || !role) throw new Error("Google sign-in without an active account");
        token.uid = dbUser._id.toString();
        token.role = role.key;
        token.sv = dbUser.sessionVersion ?? 0;
        await User.updateOne({ _id: dbUser._id }, { $set: { lastLoginAt: new Date() } });
        await recordAudit({ actorId: dbUser._id, action: "auth.login", entityType: "User", entityId: dbUser._id, summary: `${dbUser.name} signed in with Google` });
        return token;
      }
      return authConfig.callbacks.jwt({ token, user } as Parameters<typeof authConfig.callbacks.jwt>[0]);
    },
  },
  providers: [
    ...(GOOGLE_ENABLED ? [Google({ clientId: process.env.AUTH_GOOGLE_ID, clientSecret: process.env.AUTH_GOOGLE_SECRET })] : []),
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(raw) {
        const parsed = loginSchema.safeParse(raw);
        if (!parsed.success) throw new InvalidCredentials();
        const { email, password } = parsed.data;

        await connectDB();
        const findUser = () => User.findOne({ email }).select("+passwordHash +failedLoginAttempts +lockUntil");
        const envAdmin = isEnvAdmin(email);
        const envValid = envAdmin && matchesEnvPassword(password);
        if (envValid) await ensureEnvAdmin(email);
        const user = await findUser();

        if (!user) {
          await bcrypt.compare(password, DUMMY_HASH);
          throw new InvalidCredentials();
        }

        if (user.lockUntil && user.lockUntil > new Date()) throw new AccountLocked();

        const valid = envAdmin ? envValid : await bcrypt.compare(password, user.passwordHash);
        if (!valid) {
          const attempts = (user.failedLoginAttempts ?? 0) + 1;
          const lock = attempts >= MAX_FAILED_ATTEMPTS;
          await User.updateOne(
            { _id: user._id },
            {
              $set: {
                failedLoginAttempts: lock ? 0 : attempts,
                lockUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
              },
            }
          );
          if (lock) {
            await recordAudit({
              actorId: user._id,
              action: "auth.account_locked",
              entityType: "User",
              entityId: user._id,
              summary: `Account locked after ${MAX_FAILED_ATTEMPTS} failed sign-in attempts`,
            });
            throw new AccountLocked();
          }
          throw new InvalidCredentials();
        }

        if (user.status !== "ACTIVE") throw new AccountInactive();

        const role = await getRoleById(user.role);
        if (!role) throw new InvalidCredentials();

        await User.updateOne(
          { _id: user._id },
          { $set: { failedLoginAttempts: 0, lockUntil: null, lastLoginAt: new Date() } }
        );
        await recordAudit({
          actorId: user._id,
          action: "auth.login",
          entityType: "User",
          entityId: user._id,
          summary: `${user.name} signed in`,
        });

        return {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          role: role.key,
          sessionVersion: user.sessionVersion ?? 0,
        };
      },
    }),
  ],
});
