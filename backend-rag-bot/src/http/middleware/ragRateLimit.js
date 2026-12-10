export function createRagRateLimit({ max = 30, windowMs = 60_000 } = {}) {
    const clients = new Map();

    return (req, res, next) => {
        const now = Date.now();
        const key = req.ip || "unknown";
        const entry = clients.get(key);

        if (!entry || now - entry.start > windowMs) {
            clients.set(key, { start: now, count: 1 });
            return next();
        }

        entry.count += 1;
        if (entry.count > max) {
            return res.status(429).json({
                success: false,
                message: "Too many requests, please try again later"
            });
        }

        next();
    };
}
