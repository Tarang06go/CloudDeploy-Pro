import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createSession, getSession, deleteSession, requireAuth, loginHandler, logoutHandler, sessionHandler } from "./auth.js";
import { config, ADMIN_PASSWORD, SESSION_SECRET, SECURE_COOKIES } from "./config.js";
import { resetConfig } from "@cloud-platform/platform";

const originalEnv = { ...process.env };

describe("auth", () => {
  beforeEach(() => {
    resetConfig();
    process.env.ADMIN_PASSWORD = "test-password";
    process.env.SESSION_SECRET = "test-secret";
    process.env.SECURE_COOKIES = "false";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetConfig();
  });

  describe("session management", () => {
    it("creates and retrieves sessions", () => {
      const sessionId = createSession("user-1");
      expect(sessionId).toBeDefined();

      const session = getSession(sessionId);
      expect(session).toEqual({ userId: "user-1", createdAt: expect.any(Number) });
    });

    it("deletes sessions", () => {
      const sessionId = createSession("user-1");
      deleteSession(sessionId);
      expect(getSession(sessionId)).toBeUndefined();
    });

    it("returns undefined for non-existent session", () => {
      expect(getSession("non-existent")).toBeUndefined();
    });
  });

  describe("requireAuth middleware", () => {
    it("allows request when auth disabled", () => {
      process.env.ADMIN_PASSWORD = "";
      resetConfig();

      const req = { cookies: {} } as any;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as any;
      const next = vi.fn();

      requireAuth(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(req.user).toEqual({ id: "local-dev" });
    });

    it("rejects request without session cookie", () => {
      const req = { cookies: {} } as any;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as any;
      const next = vi.fn();

      requireAuth(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: { code: "UNAUTHORIZED", message: "Authentication required" } });
      expect(next).not.toHaveBeenCalled();
    });

    it("rejects invalid session", () => {
      const req = { cookies: { cp_session: "invalid-session" } } as any;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), clearCookie: vi.fn() } as any;
      const next = vi.fn();

      requireAuth(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.clearCookie).toHaveBeenCalledWith("cp_session");
    });

    it("accepts valid session", () => {
      const sessionId = createSession("user-1");
      const req = { cookies: { cp_session: sessionId } } as any;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as any;
      const next = vi.fn();

      requireAuth(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(req.user).toEqual({ id: "user-1" });
    });
  });

  describe("loginHandler", () => {
    it("rejects when login not configured", () => {
      process.env.ADMIN_PASSWORD = "";
      resetConfig();

      const req = { body: { password: "test" }, ip: "127.0.0.1" } as any;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as any;

      loginHandler(req, res);

      expect(res.status).toHaveBeenCalledWith(400);
    });

    it("rejects wrong password", () => {
      const req = { body: { password: "wrong" }, ip: "127.0.0.1" } as any;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as any;

      loginHandler(req, res);

      expect(res.status).toHaveBeenCalledWith(401);
    });

    it("creates session on correct password", () => {
      const req = { body: { password: "test-password" }, ip: "127.0.0.1" } as any;
      const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), cookie: vi.fn().mockReturnThis() } as any;

      loginHandler(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ success: true });
      expect(res.cookie).toHaveBeenCalledWith("cp_session", expect.any(String), expect.objectContaining({
        httpOnly: true,
        secure: false,
        sameSite: "lax",
      }));
    });
  });

  describe("logoutHandler", () => {
    it("clears session and cookie", () => {
      const sessionId = createSession("user-1");
      const req = { cookies: { cp_session: sessionId } } as any;
      const res = { clearCookie: vi.fn().mockReturnThis(), json: vi.fn() } as any;

      logoutHandler(req, res);

      expect(getSession(sessionId)).toBeUndefined();
      expect(res.clearCookie).toHaveBeenCalledWith("cp_session", { path: "/" });
      expect(res.json).toHaveBeenCalledWith({ success: true });
    });
  });

  describe("sessionHandler", () => {
    it("returns authenticated false without session", () => {
      const req = { cookies: {} } as any;
      const res = { json: vi.fn() } as any;

      sessionHandler(req, res);

      expect(res.json).toHaveBeenCalledWith({ authenticated: false });
    });

    it("returns authenticated true with valid session", () => {
      const sessionId = createSession("user-1");
      const req = { cookies: { cp_session: sessionId } } as any;
      const res = { json: vi.fn() } as any;

      sessionHandler(req, res);

      expect(res.json).toHaveBeenCalledWith({ authenticated: true, userId: "user-1" });
    });
  });
});