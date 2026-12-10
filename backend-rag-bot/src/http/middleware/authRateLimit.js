import { createHash } from "node:crypto";

export function createAuthRateLimit({ max = 10, windowMs = 15 * 60_000 } = {}) {
    const clients = new Map();
    let lastCleanup = Date.now();

    return (req, res, next) => {
        const now = Date.now();
        if (now - lastCleanup > windowMs) {
            for (const [key, entry] of clients) {
                if (now - entry.start > windowMs) clients.delete(key);
            }
            lastCleanup = now;
        }
        const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
        const emailHash = email ? createHash("sha256").update(email).digest("hex") : "";
        const keys = [`ip:${req.ip || "unknown"}`];
        if (emailHash) keys.push(`account:${emailHash}`);
        let limited = false;
        let retryAfterSeconds = 0;
        for (const key of keys) {
            let entry = clients.get(key);
            if (!entry || now - entry.start > windowMs) {
                if (!entry && clients.size >= 10_000) clients.delete(clients.keys().next().value);
                entry = { start: now, count: 0 };
                clients.set(key, entry);
            }
            entry.count += 1;
            if (entry.count > max) {
                limited = true;
                retryAfterSeconds = Math.max(retryAfterSeconds, Math.ceil((windowMs - (now - entry.start)) / 1000));
            }
        }
        if (limited) {
            res.setHeader("Retry-After", String(retryAfterSeconds));
            return res.status(429).type("application/problem+json").json({
                type: "about:blank",
                title: "Too Many Requests",
                status: 429,
                detail: "Too many authentication attempts. Please try again later."
            });
        }
        next();
    };
}
