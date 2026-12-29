const { rateLimit } = require("express-rate-limit")

// counts are kept in memory, so each server process has its own limit
const limiter = (windowMs, limit) => rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { message: "Too many requests, try again later" },
})

const authLimiter = limiter(15 * 60 * 1000, Number(process.env.AUTH_RATE_LIMIT) || 10)
const apiLimiter = limiter(60 * 1000, Number(process.env.API_RATE_LIMIT) || 100)

module.exports = { authLimiter, apiLimiter }