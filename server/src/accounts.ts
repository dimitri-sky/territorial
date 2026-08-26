import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { rankFromRating, sanitizeName, type AuthPublic } from "@worldclaim/shared";
import { dbDelete, dbInsert, dbSelect, dbUpdate } from "./db.ts";

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 32;
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const SCRYPT_OPTS: ScryptOptions = { N, r: R, p: P };

function scrypt(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, opts, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

export interface Account {
  id: string;
  username: string;
  color: number;
  rating: number;
  peak_rating: number;
  matches: number;
  wins: number;
}

interface SessionRow {
  token: string;
  account_id: string;
  expires_at: string;
}

const sessionCache = new Map<string, { accountId: string; expires: number }>();

export function toAuthPublic(row: Account): AuthPublic {
  return {
    username: row.username,
    color: row.color,
    rating: row.rating,
    peakRating: row.peak_rating,
    matches: row.matches,
    wins: row.wins,
    rank: rankFromRating(row.rating).label,
  };
}

export function normalizeUsername(raw: string): string | null {
  const name = sanitizeName(raw).replace(/[^a-zA-Z0-9_]/g, "");
  if (name.length < 3 || name.length > 16) return null;
  return name;
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, KEYLEN, SCRYPT_OPTS);
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4], "base64url");
  const expected = Buffer.from(parts[5], "base64url");
  const derived = await scrypt(password, salt, expected.length, { N: n, r, p });
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

function issueToken(): string {
  return randomBytes(24).toString("base64url");
}

export async function registerAccount(
  usernameRaw: string,
  password: string,
  color: number,
): Promise<{ ok: true; token: string; account: Account } | { ok: false; message: string }> {
  const username = normalizeUsername(usernameRaw);
  if (!username) return { ok: false, message: "Username must be 3–16 letters or numbers" };
  if (password.length < 6) return { ok: false, message: "Password must be at least 6 characters" };
  const existing = await dbSelect<Account[]>("accounts", `username=eq.${username}&select=id`);
  if (existing === null) return { ok: false, message: "Accounts are offline" };
  if (existing.length) return { ok: false, message: "That username is taken" };
  const password_hash = await hashPassword(password);
  const inserted = await dbInsert<Account[]>("accounts", {
    username,
    password_hash,
    color: color & 0xffffff,
  });
  if (!inserted?.[0]) return { ok: false, message: "Could not create account" };
  const account = inserted[0];
  const token = await createSession(account.id);
  return { ok: true, token, account };
}

export async function loginAccount(
  usernameRaw: string,
  password: string,
): Promise<{ ok: true; token: string; account: Account } | { ok: false; message: string }> {
  const username = normalizeUsername(usernameRaw);
  if (!username) return { ok: false, message: "Unknown user" };
  const rows = await dbSelect<Array<Account & { password_hash: string }>>(
    "accounts",
    `username=eq.${username}&select=id,username,color,rating,peak_rating,matches,wins,password_hash`,
  );
  if (rows === null) return { ok: false, message: "Accounts are offline" };
  const row = rows[0];
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    return { ok: false, message: "Wrong username or password" };
  }
  const { password_hash: _, ...account } = row;
  const token = await createSession(account.id);
  void dbUpdate("accounts", `id=eq.${account.id}`, { last_seen: new Date().toISOString() });
  return { ok: true, token, account };
}

async function createSession(accountId: string): Promise<string> {
  const token = issueToken();
  const expires = Date.now() + SESSION_MS;
  sessionCache.set(token, { accountId, expires });
  await dbInsert("sessions", {
    token,
    account_id: accountId,
    expires_at: new Date(expires).toISOString(),
  });
  return token;
}

export async function accountFromToken(token: string | undefined | null): Promise<Account | null> {
  if (!token) return null;
  const cached = sessionCache.get(token);
  if (cached && cached.expires > Date.now()) {
    const rows = await dbSelect<Account[]>("accounts", `id=eq.${cached.accountId}&select=id,username,color,rating,peak_rating,matches,wins`);
    return rows?.[0] ?? null;
  }
  const sessions = await dbSelect<SessionRow[]>("sessions", `token=eq.${token}&select=token,account_id,expires_at`);
  const session = sessions?.[0];
  if (!session) return null;
  if (Date.parse(session.expires_at) < Date.now()) {
    sessionCache.delete(token);
    await dbDelete("sessions", `token=eq.${token}`);
    return null;
  }
  sessionCache.set(token, { accountId: session.account_id, expires: Date.parse(session.expires_at) });
  const rows = await dbSelect<Account[]>("accounts", `id=eq.${session.account_id}&select=id,username,color,rating,peak_rating,matches,wins`);
  return rows?.[0] ?? null;
}

export async function logoutToken(token: string | undefined | null): Promise<void> {
  if (!token) return;
  sessionCache.delete(token);
  await dbDelete("sessions", `token=eq.${token}`);
}
