import type { RequestHandler } from "express";
import { eq } from "drizzle-orm";
import { createHmac, timingSafeEqual } from "node:crypto";
import { db, usersTable, type UcanUser } from "@workspace/db";

const SESSION_COOKIE = "ucan_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 characters");
  }
  return secret;
}

function sign(payload: string): string {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
}

export function createSessionCookie(res: Parameters<RequestHandler>[1], userId: string): void {
  const payload = Buffer.from(JSON.stringify({
    sub: userId,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  })).toString("base64url");
  res.cookie(SESSION_COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || Boolean(process.env.REPLIT_DEV_DOMAIN),
    sameSite: "lax",
    path: "/api",
    maxAge: SESSION_TTL_SECONDS * 1000,
  });
}

export function clearSessionCookie(res: Parameters<RequestHandler>[1]): void {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || Boolean(process.env.REPLIT_DEV_DOMAIN),
    sameSite: "lax",
    path: "/api",
  });
}

function sessionUserId(cookie: unknown): string | null {
  if (typeof cookie !== "string") return null;
  const separator = cookie.lastIndexOf(".");
  if (separator < 1) return null;
  const payload = cookie.slice(0, separator);
  const signature = cookie.slice(separator + 1);
  const expected = Buffer.from(sign(payload));
  const supplied = Buffer.from(signature);
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      sub?: unknown;
      exp?: unknown;
    };
    if (typeof parsed.sub !== "string" || typeof parsed.exp !== "number" || parsed.exp <= Date.now() / 1000) {
      return null;
    }
    return parsed.sub;
  } catch {
    return null;
  }
}

export const requireAuth: RequestHandler = async (req, res, next) => {
  try {
    const userId = sessionUserId(req.cookies?.[SESSION_COOKIE]);
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.clerkId, userId))
      .limit(1);
    if (!user) {
      clearSessionCookie(res);
      res.status(401).json({ error: "User session is no longer valid" });
      return;
    }

    res.locals.ucanUser = user as UcanUser;
    next();
  } catch (error) {
    req.log.error({ err: error }, "Authentication middleware failed");
    res.status(500).json({ error: "Unable to establish user session" });
  }
};

export const requireAdmin: RequestHandler = (req, res, next) => {
  const user = res.locals.ucanUser as UcanUser | undefined;
  if (!user || !["SUPER_ADMIN", "ADMIN"].includes(user.role)) {
    res.status(403).json({ error: "Administrator access required" });
    return;
  }
  next();
};

export const requireSuperAdmin: RequestHandler = (req, res, next) => {
  const user = res.locals.ucanUser as UcanUser | undefined;
  if (!user || user.role !== "SUPER_ADMIN") {
    res.status(403).json({ error: "Super Admin access required" });
    return;
  }
  next();
};

export const requireReviewer: RequestHandler = (req, res, next) => {
  const user = res.locals.ucanUser as UcanUser | undefined;
  if (!user || !["SUPER_ADMIN", "ADMIN", "REVIEWER"].includes(user.role)) {
    res.status(403).json({ error: "Reviewer access required" });
    return;
  }
  next();
};
