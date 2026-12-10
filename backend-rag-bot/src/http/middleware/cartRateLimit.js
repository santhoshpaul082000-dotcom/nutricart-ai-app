export function createCartRateLimit({ max = 120, windowMs = 60_000 } = {}) {
    const clients = new Map();
    let lastCleanup = Date.now();
    return (req, res, next) => {
        const timestamp = Date.now();
        if (timestamp - lastCleanup >= windowMs) {
            for (const [key, entry] of clients) if (timestamp - entry.start >= windowMs) clients.delete(key);
            lastCleanup = timestamp;
        }
        const keys = [`user:${req.user?.id || "unknown"}`, `ip:${req.ip || "unknown"}`];
        let limitedUntil = 0;
        for (const key of keys) {
            let entry = clients.get(key);
            if (!entry || timestamp - entry.start >= windowMs) {
                if (!entry && clients.size >= 10_000) clients.delete(clients.keys().next().value);
                entry = { start: timestamp, count: 0 };
                clients.set(key, entry);
            }
            entry.count += 1;
            if (entry.count > max) limitedUntil = Math.max(limitedUntil, entry.start + windowMs);
        }
        if (limitedUntil) {
            const retryAfter = Math.max(1, Math.ceil((limitedUntil - timestamp) / 1000));
            res.setHeader("Retry-After", String(retryAfter));
            return res.status(429).type("application/problem+json").json({
                type: "about:blank", title: "Too Many Requests", status: 429,
                detail: "Too many cart requests. Please try again shortly.", code: "CART_RATE_LIMITED"
            });
        }
        next();
    };
}
