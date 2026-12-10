export function errorHandler(error, req, res, next) {
    if (res.headersSent) return next(error);

    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500
        ? error.status
        : 500;
    const title = status === 400
        ? "Bad Request"
        : status === 404
          ? "Not Found"
          : status < 500
            ? "Request Error"
            : "Internal Server Error";

    if (status === 500) {
        console.error(JSON.stringify({
            level: "error",
            message: "Unhandled request error",
            requestId: req.requestId
        }));
    }

    return res.status(status).type("application/problem+json").json({
        type: "about:blank",
        title,
        status,
        detail: status === 500 ? "An unexpected error occurred." : error.message,
        instance: req.originalUrl
    });
}
