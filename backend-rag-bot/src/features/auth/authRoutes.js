import express from "express";
import { randomBytes } from "node:crypto";
import { createAuthService, AuthError } from "./authService.js";
import { ACCESS_COOKIE, CSRF_COOKIE, REFRESH_COOKIE } from "./authTokens.js";
import { readCookies, createAuthenticationMiddleware } from "../../http/middleware/authentication.js";
import { createSameOriginMiddleware, csrfProtection } from "../../http/middleware/csrfProtection.js";

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function cookieOptions(config, path = "/") {
    return {
        httpOnly: true,
        secure: Boolean(config.cookieSecure),
        sameSite: config.cookieSameSite || "lax",
        path
    };
}

function setSessionCookies(res, tokens, config, { includeCsrf = false } = {}) {
    res.cookie(ACCESS_COOKIE, tokens.accessToken, {
        ...cookieOptions(config),
        maxAge: tokens.accessExpiresIn * 1000
    });
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
        ...cookieOptions(config, "/api/auth"),
        maxAge: Math.max(0, tokens.refreshExpiresAt.getTime() - Date.now())
    });
    if (includeCsrf) {
        res.cookie(CSRF_COOKIE, randomBytes(32).toString("base64url"), {
            httpOnly: false,
            secure: Boolean(config.cookieSecure),
            sameSite: config.cookieSameSite || "lax",
            path: "/"
        });
    }
}

function clearSessionCookies(res, config) {
    res.clearCookie(ACCESS_COOKIE, cookieOptions(config));
    res.clearCookie(REFRESH_COOKIE, cookieOptions(config, "/api/auth"));
    res.clearCookie(CSRF_COOKIE, {
        httpOnly: false,
        secure: Boolean(config.cookieSecure),
        sameSite: config.cookieSameSite || "lax",
        path: "/"
    });
}

function requestUserAgent(req) {
    return (req.get("User-Agent") || "").slice(0, 500);
}

export function createAuthRoutes({ getDb, config, allowedOrigin, authService: providedAuthService }) {
    const router = express.Router();
    const authService = providedAuthService || createAuthService({ getDb, config });
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const sameOrigin = createSameOriginMiddleware(allowedOrigin);

    router.post("/register", sameOrigin, asyncRoute(async (req, res) => {
        const user = await authService.register(req.body);
        return res.status(201).json({ user });
    }));

    router.post("/login", sameOrigin, asyncRoute(async (req, res) => {
        const tokens = await authService.login(req.body, requestUserAgent(req));
        setSessionCookies(res, tokens, config, { includeCsrf: true });
        return res.status(200).json({ user: tokens.user, accessExpiresIn: tokens.accessExpiresIn });
    }));

    router.post("/refresh", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        const refreshToken = readCookies(req.headers.cookie)[REFRESH_COOKIE];
        const tokens = await authService.refresh(refreshToken, requestUserAgent(req));
        setSessionCookies(res, tokens, config);
        return res.status(200).json({ user: tokens.user, accessExpiresIn: tokens.accessExpiresIn });
    }));

    router.post("/logout", sameOrigin, csrfProtection, requireAuth, asyncRoute(async (req, res) => {
        await authService.logout(req.authSession._id);
        clearSessionCookies(res, config);
        return res.status(204).end();
    }));

    router.post("/logout-all", sameOrigin, csrfProtection, requireAuth, asyncRoute(async (req, res) => {
        await authService.logoutAll(req.user.id);
        clearSessionCookies(res, config);
        return res.status(204).end();
    }));

    router.get("/me", requireAuth, (req, res) => res.status(200).json({ user: req.user }));

    router.get("/nutrition-profile", requireAuth, asyncRoute(async (req, res) => {
        const { nutritionProfile } = await authService.getCustomerNutritionProfile(req.user.id);
        return res.set("Cache-Control", "no-store").status(200).json({ nutritionProfile });
    }));

    router.patch("/nutrition-profile", sameOrigin, csrfProtection, requireAuth, asyncRoute(async (req, res) => {
        const nutritionProfile = await authService.updateCustomerNutritionProfile(req.user.id, req.body?.nutritionProfile);
        return res.set("Cache-Control", "no-store").status(200).json({ nutritionProfile });
    }));

    router.post("/change-password", sameOrigin, csrfProtection, requireAuth, asyncRoute(async (req, res) => {
        const { currentPassword, newPassword } = req.body || {};
        await authService.changePassword(req.user.id, currentPassword, newPassword);
        clearSessionCookies(res, config);
        return res.status(204).end();
    }));

    router.use((error, req, res, next) => {
        if (error instanceof AuthError) {
            return res.status(error.status).type(error.status >= 500 ? "application/problem+json" : "application/problem+json").json({
                type: "about:blank",
                title: error.status === 401 ? "Unauthorized" : error.status === 409 ? "Conflict" : error.status === 503 ? "Service Unavailable" : error.status === 400 ? "Bad Request" : "Request Error",
                status: error.status,
                detail: error.message,
                code: error.code
            });
        }
        next(error);
    });
    return router;
}
