const { HttpError } = require("../utils/http.js")

function notFound(req, res) {
    res.status(404).json({ message: "Route not found" })
}

// Express 5 sends errors from async handlers here, so controllers only need to throw
function errorHandler(err, req, res, next) {
    if (res.headersSent) return next(err)

    let status = 500
    let message = "Something went wrong"
    if (err instanceof HttpError) {
        ({ status, message } = err)
    } else if (err.name === "ValidationError" || err.name === "CastError") {
        status = 400
        message = err.message
    } else if (err.code === 11000) {
        status = 409
        message = "Already exists"
    } else if (err.status >= 400 && err.status < 500) {
        // body parser errors: bad JSON, body too large
        status = err.status
        message = "Invalid request body"
    } else {
        console.error(`${req.method} ${req.originalUrl} failed:`, err)
    }

    res.status(status).json({ message })
}

module.exports = { notFound, errorHandler }