export function loadAppConfig(env = process.env) {
    const port = Number(env.PORT || 8000);
    const rateLimitMax = Number(env.RATE_LIMIT_MAX || 30);
    const inventoryReservationMinutes = Number(env.INVENTORY_RESERVATION_MINUTES || 15);
    const authAccessTokenMinutes = Number(env.AUTH_ACCESS_TOKEN_MINUTES || 10);
    const authRefreshTokenDays = Number(env.AUTH_REFRESH_TOKEN_DAYS || 30);
    const authRateLimitMax = Number(env.AUTH_RATE_LIMIT_MAX || 10);
    const authCookieSameSite = (env.AUTH_COOKIE_SAME_SITE || "lax").toLowerCase();
    const authJwtSecret = env.AUTH_JWT_SECRET || "";

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("PORT must be an integer between 1 and 65535");
    }
    if (!Number.isInteger(rateLimitMax) || rateLimitMax < 1) {
        throw new Error("RATE_LIMIT_MAX must be a positive integer");
    }
    if (!Number.isInteger(inventoryReservationMinutes) || inventoryReservationMinutes < 1) {
        throw new Error("INVENTORY_RESERVATION_MINUTES must be a positive integer");
    }
    if (!Number.isInteger(authAccessTokenMinutes) || authAccessTokenMinutes < 1 || authAccessTokenMinutes > 60) {
        throw new Error("AUTH_ACCESS_TOKEN_MINUTES must be an integer between 1 and 60");
    }
    if (!Number.isInteger(authRefreshTokenDays) || authRefreshTokenDays < 1 || authRefreshTokenDays > 90) {
        throw new Error("AUTH_REFRESH_TOKEN_DAYS must be an integer between 1 and 90");
    }
    if (!Number.isInteger(authRateLimitMax) || authRateLimitMax < 1) {
        throw new Error("AUTH_RATE_LIMIT_MAX must be a positive integer");
    }
    if (!["strict", "lax", "none"].includes(authCookieSameSite)) {
        throw new Error("AUTH_COOKIE_SAME_SITE must be Strict, Lax, or None");
    }
    if (authJwtSecret && Buffer.byteLength(authJwtSecret) < 32) {
        throw new Error("AUTH_JWT_SECRET must be at least 32 bytes");
    }
    const authCookieSecure = env.AUTH_COOKIE_SECURE === "true" || env.NODE_ENV === "production";
    if (authCookieSameSite === "none" && !authCookieSecure) {
        throw new Error("AUTH_COOKIE_SAME_SITE=None requires AUTH_COOKIE_SECURE=true");
    }

    return {
        port,
        corsOrigin: env.CORS_ORIGIN || "http://localhost:5173",
        rateLimitMax,
        inventoryReservationMinutes,
        razorpay: {
            keyId: env.RAZORPAY_KEY_ID || "",
            keySecret: env.RAZORPAY_KEY_SECRET || "",
            webhookSecret: env.RAZORPAY_WEBHOOK_SECRET || ""
        },
        auth: {
            jwtSecret: authJwtSecret,
            issuer: env.AUTH_TOKEN_ISSUER || "nutricart-api",
            audience: env.AUTH_TOKEN_AUDIENCE || "nutricart-web",
            accessTokenMinutes: authAccessTokenMinutes,
            refreshTokenDays: authRefreshTokenDays,
            rateLimitMax: authRateLimitMax,
            cookieSecure: authCookieSecure,
            cookieSameSite: authCookieSameSite
        }
    };
}
