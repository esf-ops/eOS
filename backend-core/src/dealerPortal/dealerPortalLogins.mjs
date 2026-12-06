/**
 * ESF Rewards member sign-ins (Supabase Auth). Members sign in with an emailed one-time code (8 digits on production): no password.
 *
 * A member login is created only when ESF staff approve the member, and is walled off like every outside user:
 *   - user_profiles.user_kind = "dealer_partner" (existing outsider walls: no internal quote routes, dealer-safe heads only)
 *   - role "viewer", plus ONE explicit head grant ("esf_rewards_member"), so no default dealer heads apply
 *   - an email that already belongs to an eliteOS staff login is refused; staff accounts are never converted
 * Nothing here sends email. Supabase sends the sign-in code when the member asks for one.
 */
import { DealerPortalError } from "./dealerPortalService.mjs";

export const ESF_REWARDS_MEMBER_HEAD_SLUG = "esf_rewards_member";
/** Members sign in again after this many days on a device. */
export const MEMBER_SESSION_DAYS = 30;

const refuse = (message, code) => new DealerPortalError(409, code, message);

export function createSupabaseMemberLogins(getSupabase) {
  return {
    async provision({ organizationId, email, fullName }) {
      const db = getSupabase();
      const addr = String(email).trim().toLowerCase();
      const { data: rows, error } = await db.from("user_profiles").select("id,user_kind,organization_id").ilike("email", addr).limit(2);
      if (error) throw new Error(error.message);
      const found = rows?.[0];
      if (found) {
        if (found.user_kind !== "dealer_partner" || String(found.organization_id) !== String(organizationId)) {
          throw refuse("That email already has an eliteOS login. Use a different email for this member.", "email_in_use");
        }
        await grantMemberHead(db, found.id);
        await setProfileActive(db, found.id, true);
        return found.id;
      }
      const { data: created, error: cErr } = await db.auth.admin.createUser({ email: addr, email_confirm: true, user_metadata: { full_name: fullName, source: "esf_rewards" } });
      if (cErr || !created?.user?.id) {
        if (/already|exists|registered/i.test(String(cErr?.message ?? ""))) throw refuse("That email already has a sign-in. Ask an eliteOS admin to check it before adding this member.", "email_in_use");
        throw new Error(cErr?.message ?? "Could not create the sign-in.");
      }
      const id = created.user.id;
      const { error: pErr } = await db.from("user_profiles").insert({ id, email: addr, full_name: fullName, role: "viewer", user_kind: "dealer_partner", is_active: true, organization_id: organizationId });
      if (pErr) {
        await db.auth.admin.deleteUser(id).catch(() => {});
        throw new Error(pErr.message);
      }
      await grantMemberHead(db, id);
      return id;
    },
    async setActive(userId, active) {
      await setProfileActive(getSupabase(), userId, active);
    },
    /** Keeps the member's eliteOS profile name in step when staff fix a misspelled name. */
    async setName(userId, fullName) {
      const { error } = await getSupabase().from("user_profiles").update({ full_name: fullName }).eq("id", userId).eq("user_kind", "dealer_partner");
      if (error) throw new Error(error.message);
    }
  };
}

async function grantMemberHead(db, userId) {
  const { error } = await db.from("user_head_access").upsert({ user_id: userId, head_slug: ESF_REWARDS_MEMBER_HEAD_SLUG }, { onConflict: "user_id,head_slug", ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

async function setProfileActive(db, userId, active) {
  const { error } = await db.from("user_profiles").update({ is_active: Boolean(active) }).eq("id", userId).eq("user_kind", "dealer_partner");
  if (error) throw new Error(error.message);
}

/**
 * When the member last proved their email (latest `amr` timestamp in the verified access token).
 * Call only after the token was verified with auth.getUser. Returns epoch seconds or null.
 */
export function lastSignInFromToken(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8"));
    const stamps = (Array.isArray(payload.amr) ? payload.amr : []).map((a) => Number(a?.timestamp)).filter(Number.isFinite);
    return stamps.length ? Math.max(...stamps) : null;
  } catch {
    return null;
  }
}

export function isMemberSessionExpired(token, nowMs = Date.now(), days = MEMBER_SESSION_DAYS) {
  const at = lastSignInFromToken(token);
  return at == null || nowMs / 1000 - at > days * 86400;
}
