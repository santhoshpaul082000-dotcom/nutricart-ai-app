import express from "express";
import { createAuthenticationMiddleware, requireRoles } from "../../http/middleware/authentication.js";
import { createSameOriginMiddleware, csrfProtection } from "../../http/middleware/csrfProtection.js";
import { createProductService, ProductError } from "./productService.js";

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function withProductId(product) {
    return { ...product, id: String(product._id) };
}

function errorHandler(error, req, res, next) {
    if (error instanceof ProductError) {
        const title = error.status === 400 ? "Bad Request" : error.status === 404 ? "Not Found" : error.status === 409 ? "Conflict" : error.status === 403 ? "Forbidden" : "Request Error";
        return res.status(error.status).type("application/problem+json").json({
            type: "about:blank", title, status: error.status, detail: error.message, code: error.code
        });
    }
    next(error);
}

export function createSellerProductRoutes({ getDb, authService, allowedOrigin }) {
    const router = express.Router();
    const service = createProductService({ getDb });
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const sameOrigin = createSameOriginMiddleware(allowedOrigin);

    router.use(requireAuth, requireRoles("SELLER"));
    router.get("/", asyncRoute(async (req, res) => {
        const result = await service.list(req.user.id, req.query);
        return res.status(200).json({ ...result, items: result.items.map(withProductId) });
    }));
    router.post("/", sameOrigin, csrfProtection, asyncRoute(async (req, res) => res.status(201).json({ product: withProductId(await service.create(req.user.id, req.body, req.requestId)) })));
    router.get("/:productId", asyncRoute(async (req, res) => res.status(200).json({ product: withProductId(await service.detail(req.user.id, req.params.productId)) })));
    router.put("/:productId", sameOrigin, csrfProtection, asyncRoute(async (req, res) => res.status(200).json({ product: withProductId(await service.update(req.user.id, req.params.productId, req.body, req.requestId)) })));
    router.delete("/:productId", sameOrigin, csrfProtection, asyncRoute(async (req, res) => res.status(200).json({ product: withProductId(await service.archive(req.user.id, req.params.productId, req.requestId)) })));
    router.post("/:productId/submit", sameOrigin, csrfProtection, asyncRoute(async (req, res) => res.status(200).json({ product: withProductId(await service.submit(req.user.id, req.params.productId, req.requestId)) })));

    router.get("/:productId/variants", asyncRoute(async (req, res) => res.status(200).json(await service.listVariants(req.user.id, req.params.productId))));
    router.post("/:productId/variants", sameOrigin, csrfProtection, asyncRoute(async (req, res) => res.status(201).json({ variant: await service.createVariant(req.user.id, req.params.productId, req.body, req.requestId) })));
    router.put("/:productId/variants/:variantId", sameOrigin, csrfProtection, asyncRoute(async (req, res) => res.status(200).json({ variant: await service.updateVariant(req.user.id, req.params.productId, req.params.variantId, req.body, req.requestId) })));
    router.delete("/:productId/variants/:variantId", sameOrigin, csrfProtection, asyncRoute(async (req, res) => res.status(200).json({ variant: await service.deactivateVariant(req.user.id, req.params.productId, req.params.variantId, req.requestId) })));

    router.get("/:productId/nutrition", asyncRoute(async (req, res) => res.status(200).json({ nutrition: await service.getNutrition(req.user.id, req.params.productId) })));
    router.put("/:productId/nutrition", sameOrigin, csrfProtection, asyncRoute(async (req, res) => res.status(200).json({ nutrition: await service.saveNutrition(req.user.id, req.params.productId, req.body, req.requestId) })));
    router.post("/:productId/nutrition/evidence", sameOrigin, csrfProtection, asyncRoute(async (req, res) => res.status(201).json({ evidence: await service.addNutritionEvidence(req.user.id, req.params.productId, req.body, req.requestId) })));

    router.use(errorHandler);
    return router;
}

export function createPublicCatalogRoutes({ getDb }) {
    const router = express.Router();
    const service = createProductService({ getDb });
    router.get("/categories", asyncRoute(async (_req, res) => res.status(200).json({ categories: await service.listCategories() })));
    router.get("/products", asyncRoute(async (req, res) => res.status(200).json(await service.listPublic(req.query))));
    router.get("/products/:productId", asyncRoute(async (req, res) => res.status(200).json({ product: await service.publicDetail(req.params.productId) })));
    router.use(errorHandler);
    return router;
}
