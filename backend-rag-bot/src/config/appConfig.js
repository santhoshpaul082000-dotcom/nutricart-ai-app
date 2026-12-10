export function loadAppConfig(env = process.env) {
    const port = Number(env.PORT || 8000);
    const rateLimitMax = Number(env.RATE_LIMIT_MAX || 30);
    const inventoryReservationMinutes = Number(env.INVENTORY_RESERVATION_MINUTES || 15);

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("PORT must be an integer between 1 and 65535");
    }
    if (!Number.isInteger(rateLimitMax) || rateLimitMax < 1) {
        throw new Error("RATE_LIMIT_MAX must be a positive integer");
    }
    if (!Number.isInteger(inventoryReservationMinutes) || inventoryReservationMinutes < 1) {
        throw new Error("INVENTORY_RESERVATION_MINUTES must be a positive integer");
    }

    return {
        port,
        corsOrigin: env.CORS_ORIGIN || "http://localhost:5173",
        rateLimitMax,
        inventoryReservationMinutes
    };
}
