import { createLogger } from "@cloud-platform/platform";
import { config, SESSION_SECRET, ADMIN_PASSWORD, SECURE_COOKIES } from "./config.js";
import type { Request, Response, NextFunction } from "express";

const logger = createLogger("auth");

const SESSION_COOKIE = "cp_session";

export interface SessionData {
  userId: string;
  createdAt: number;
}

const sessions = new Map<string, SessionData>();

export function createSession(userId: string): string {
  const sessionId = crypto.randomUUID();
  sessions.set(sessionId, { userId, createdAt: Date.now() });
  return sessionId;
}

export function getSession(sessionId: string): SessionData | undefined {
  return sessions.get(sessionId);
}

export function deleteSession(sessionId: string): void {
  sessions.delete(sessionId);
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!ADMIN_PASSWORD) {
    // Auth disabled in development
    (req as any).user = { id: "local-dev" };
    return next();
  }

  const sessionId = req.cookies?.[SESSION_COOKIE];
  if (!sessionId) {
    res.status(401).json({ error: { code: "UNAUTHORIZED", message: "Authentication required" } });
    return;
  }

  const session = getSession(sessionId);
  if (!session) {
    res.clearCookie(SESSION_COOKIE);
    res.status(401).json({ error: { code: "UNAUTHORIZED", message: "Invalid or expired session" } });
    return;
  }

  (req as any).user = { id: session.userId };
  next();
}

export function loginHandler(req: Request, res: Response): void {
  if (!ADMIN_PASSWORD) {
    res.status(400).json({ error: { code: "INVALID_INPUT", message: "Login not configured" } });
    return;
  }

  const { password } = req.body;
  if (password !== ADMIN_PASSWORD) {
    logger.warn({ ip: req.ip }, "Failed login attempt");
    res.status(401).json({ error: { code: "UNAUTHORIZED", message: "Invalid password" } });
    return;
  }

  const sessionId = createSession("admin");
  res.cookie(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    secure: SECURE_COOKIES,
    sameSite: "lax",
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
    path: "/",
  });

  logger.info({ ip: req.ip }, "User logged in");
  res.json({ success: true });
}

export function logoutHandler(req: Request, res: Response): void {
  const sessionId = req.cookies?.[SESSION_COOKIE];
  if (sessionId) deleteSession(sessionId);
  res.clearCookie(SESSION_COOKIE, { path: "/" });
  res.json({ success: true });
}

export function sessionHandler(req: Request, res: Response): void {
  const sessionId = req.cookies?.[SESSION_COOKIE];
  const session = sessionId ? getSession(sessionId) : undefined;
  if (session) {
    res.json({ authenticated: true, userId: session.userId });
  } else {
    res.json({ authenticated: false });
  }
}