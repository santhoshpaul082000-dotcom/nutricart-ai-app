import express from "express";
import { createAuthenticationMiddleware, requireRoles } from "../../http/middleware/authentication.js";
import { AnalyticsError, createAnalyticsService } from "./analyticsService.js";

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res)).catch(next);
}

function analyticsErrorHandler(error, req, res, next) {
    if (!(error instanceof AnalyticsError)) return next(error);
    const title = error.status === 400 ? "Bad Request" : error.status === 404 ? "Not Found" : "Internal Server Error";
    return res.status(error.status).type("application/problem+json").json({
        type: "about:blank",
        title,
        status: error.status,
        detail: error.message,
        code: error.code,
        instance: req.originalUrl
    });
}

export function createSellerAnalyticsRoutes({ getDb, authService, analyticsService } = {}) {
    const router = express.Router();
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const service = analyticsService || createAnalyticsService({ getDb });

    router.use(requireAuth, requireRoles("SELLER"));

    router.get("/dashboard", asyncRoute(async (req, res) => {
        return res.status(200).json(await service.getSellerDashboard(req.user.id, req.query));
    }));

    router.get("/products", asyncRoute(async (req, res) => {
        return res.status(200).json(await service.getSellerProductPerformance(req.user.id, req.query));
    }));

    router.get("/low-stock", asyncRoute(async (req, res) => {
        return res.status(200).json(await service.getSellerLowStock(req.user.id, req.query));
    }));

    router.use(analyticsErrorHandler);
    return router;
}

export function createAdminAnalyticsRoutes({ getDb, authService, analyticsService } = {}) {
    const router = express.Router();
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const service = analyticsService || createAnalyticsService({ getDb });

    router.use(requireAuth, requireRoles("ADMIN"));

    router.get("/dashboard", asyncRoute(async (req, res) => {
        return res.status(200).json(await service.getAdminDashboard(req.query));
    }));

    router.get("/products", asyncRoute(async (req, res) => {
        return res.status(200).json(await service.getAdminProductPerformance(req.query));
    }));

    router.get("/low-stock", asyncRoute(async (req, res) => {
        return res.status(200).json(await service.getAdminLowStock(req.query));
    }));

    router.use(analyticsErrorHandler);
    return router;
}
