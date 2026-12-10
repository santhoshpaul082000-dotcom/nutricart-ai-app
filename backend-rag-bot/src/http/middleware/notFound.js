export function notFound(req, res) {
    return res.status(404).type("application/problem+json").json({
        type: "about:blank",
        title: "Not Found",
        status: 404,
        detail: `No route matches ${req.method} ${req.path}.`,
        instance: req.originalUrl
    });
}
