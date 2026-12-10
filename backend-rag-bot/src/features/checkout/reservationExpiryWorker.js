export function startReservationExpiryWorker(checkoutService, { intervalMs = 30_000, onError = () => {} } = {}) {
    let running = false;
    const poll = async () => {
        if (running) return;
        running = true;
        try { await checkoutService.expireDueReservations(); }
        catch (error) { onError(error); }
        finally { running = false; }
    };
    void poll();
    const timer = setInterval(poll, intervalMs);
    timer.unref?.();
    return () => clearInterval(timer);
}
