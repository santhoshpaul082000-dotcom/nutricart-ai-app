import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const ACCESS_COOKIE = "nc_access";
export const REFRESH_COOKIE = "nc_refresh";
export const CSRF_COOKIE = "nc_csrf";

export function hashToken(token) {
    return createHash("sha256").update(token).digest("hex");
}

function encode(value) {
    return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function signAccessToken({ userId, sessionId, authVersion = 0, config, now = new Date() }) {
    const issuedAt = Math.floor(now.getTime() / 1000);
    const header = encode({ alg: "HS256", typ: "JWT" });
    const payload = encode({
        iss: config.issuer,
        aud: config.audience,
        sub: String(userId),
        sid: String(sessionId),
        ver: authVersion,
        iat: issuedAt,
        exp: issuedAt + config.accessTokenMinutes * 60
    });
    const content = `${header}.${payload}`;
    const signature = createHmac("sha256", config.jwtSecret).update(content).digest("base64url");
    return `${content}.${signature}`;
}

export function verifyAccessToken(token, config, now = new Date()) {
    if (typeof token !== "string") return null;
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    let header;
    let payload;
    try {
        header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
        payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    } catch {
        return null;
    }

    if (header.alg !== "HS256" || header.typ !== "JWT") return null;
    const expected = createHmac("sha256", config.jwtSecret).update(`${parts[0]}.${parts[1]}`).digest();
    let supplied;
    try {
        supplied = Buffer.from(parts[2], "base64url");
    } catch {
        return null;
    }
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;

    const nowSeconds = Math.floor(now.getTime() / 1000);
    if (payload.iss !== config.issuer || payload.aud !== config.audience) return null;
    if (!Number.isInteger(payload.iat) || !Number.isInteger(payload.exp) || payload.exp <= nowSeconds) return null;
    if (payload.iat > nowSeconds + 30 || payload.exp - payload.iat > config.accessTokenMinutes * 60) return null;
    if (typeof payload.sub !== "string" || typeof payload.sid !== "string" || !Number.isInteger(payload.ver)) return null;
    return payload;
}

export function newOpaqueToken() {
    return randomBytes(32).toString("base64url");
}

export function tokensMatch(left, right) {
    const leftBuffer = Buffer.from(left || "");
    const rightBuffer = Buffer.from(right || "");
    return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}
