import { timingSafeEqual } from "node:crypto";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createClient } from "@supabase/supabase-js";
import { todayInTimeZone } from "../app/lib/core/reminders.ts";

type MembershipRole = "owner" | "member";

export type HouseholdContext = {
  db: SupabaseClient;
  householdId: string;
  role: MembershipRole;
  /** Investment accounts are hidden from this member (e.g. a test account); RLS enforces it too. */
  hideInvestments: boolean;
  user: User;
};

/** The household's time zone, for "today" in reminders, snapshots and exports. */
const TIME_ZONE = process.env.REMINDER_TIME_ZONE || "America/New_York";

/** Today's date in the household's time zone (local noon, the convention in dates.ts). */
export function householdToday(now = new Date()) {
  return todayInTimeZone(TIME_ZONE, now);
}

function requiredEnv(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}.`);
  return value;
}

export function publicAuthConfig() {
  return {
    url: requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
    anonKey: requiredEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  };
}

export function adminClient() {
  return createClient(
    requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

function bearerToken(request: Request) {
  const authorization = request.headers.get("authorization") || "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
}

/** Whether a request is Vercel Cron's (`Authorization: Bearer $CRON_SECRET`), compared in constant time. */
export function isCronRequest(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(bearerToken(request));
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function normalizeEmail(value: string | null | undefined) {
  return String(value || "").trim().toLowerCase();
}

export async function requireHousehold(request: Request): Promise<HouseholdContext> {
  const token = bearerToken(request);
  if (!token) throw new Response("Authentication required", { status: 401 });

  const { url, anonKey } = publicAuthConfig();
  const auth = createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: authData, error: authError } = await auth.auth.getUser(token);
  if (authError || !authData.user) throw new Response("Your session has expired", { status: 401 });

  const user = authData.user;
  const email = normalizeEmail(user.email);
  const db = adminClient();
  const membershipResult = await db
    .from("household_members")
    .select("household_id, role, hide_investments")
    .eq("user_id", user.id)
    .maybeSingle();
  let membership = membershipResult.data;
  const membershipError = membershipResult.error;
  if (membershipError) throw membershipError;

  if (!membership) {
    const ownerEmail = normalizeEmail(process.env.CARDFOLIO_OWNER_EMAIL);
    const { data: household, error: householdError } = await db
      .from("households")
      .select("id")
      .eq("slug", "primary")
      .single();
    if (householdError) throw householdError;

    let role: MembershipRole | null = null;
    let invitationId: string | null = null;
    if (ownerEmail && email === ownerEmail) {
      role = "owner";
    } else if (email) {
      const { data: invitation, error: invitationError } = await db
        .from("household_invitations")
        .select("id, role")
        .eq("household_id", household.id)
        .eq("email", email)
        .is("accepted_at", null)
        .maybeSingle();
      if (invitationError) throw invitationError;
      if (invitation) {
        role = invitation.role as MembershipRole;
        invitationId = invitation.id;
      }
    }

    if (!role) throw new Response("This email has not been invited to Cardfolio", { status: 403 });
    const { error: insertError } = await db.from("household_members").insert({
      household_id: household.id,
      user_id: user.id,
      email,
      role,
    });
    if (insertError) throw insertError;
    if (invitationId) {
      await db.from("household_invitations").update({ accepted_at: new Date().toISOString() }).eq("id", invitationId);
    }
    membership = { household_id: household.id, role, hide_investments: false };
  }

  return {
    db,
    householdId: membership.household_id,
    role: membership.role as MembershipRole,
    hideInvestments: !!membership.hide_investments,
    user,
  };
}

export async function householdMembers(context: HouseholdContext) {
  const { db, householdId } = context;
  const [members, invitations] = await Promise.all([
    db.from("household_members").select("email, role, created_at").eq("household_id", householdId).order("created_at"),
    db.from("household_invitations").select("email, role, created_at").eq("household_id", householdId).is("accepted_at", null).order("created_at"),
  ]);
  if (members.error) throw members.error;
  if (invitations.error) throw invitations.error;
  return { members: members.data || [], invitations: invitations.data || [] };
}

/** Whether `email` (normalized) belongs to one of the household's members, ignoring case and spaces. */
export function isMember(members: readonly { email: string | null }[], email: string) {
  return members.some((member) => normalizeEmail(member.email) === normalizeEmail(email));
}

export async function inviteMember(context: HouseholdContext, rawEmail: unknown) {
  if (context.role !== "owner") throw new Response("Only an owner can add people", { status: 403 });
  const email = normalizeEmail(String(rawEmail || ""));
  if (!email || !email.includes("@")) throw new Response("Enter a valid email address", { status: 400 });
  // Re-inviting would reset an accepted invitation to pending; someone who already signed in stays as they are.
  const { data: members, error: membersError } = await context.db.from("household_members").select("email").eq("household_id", context.householdId);
  if (membersError) throw membersError;
  if (isMember(members || [], email)) throw new Response(`${email} is already a member`, { status: 409 });
  // Otherwise (a new person, a pending invitation, or someone removed since) the invitation is (re)opened.
  const { error } = await context.db.from("household_invitations").upsert({
    household_id: context.householdId,
    email,
    role: "member",
    invited_by: context.user.id,
    accepted_at: null,
  }, { onConflict: "household_id,email" });
  if (error) throw error;
}

/** A request's JSON body (an object), or a 400 when it isn't one. */
export async function readJson<T extends object>(request: Request): Promise<T> {
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Response("That request wasn't valid", { status: 400 });
  return body as T;
}

/** A positive whole-number row id from a request body, or null for anything else. */
export function positiveId(value: unknown) {
  const id = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** The message of a thrown Error or Supabase error object (which isn't an Error), else `fallback`. */
export function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message || fallback;
  return typeof error === "object" && error && "message" in error && error.message ? String(error.message) : fallback;
}

export async function errorResponse(error: unknown, fallback: string) {
  if (error instanceof Response) {
    return Response.json({ error: (await error.text()) || error.statusText || fallback }, { status: error.status });
  }
  return Response.json({ error: errorMessage(error, fallback) }, { status: 500 });
}
