const crypto = require("crypto")
const jwt = require("jsonwebtoken")
const userModel = require("../models/user.Model.js")
const revokedTokenModel = require("../models/revokedToken.model.js")
const { HttpError } = require("../utils/http.js")

const hashToken = token => crypto.createHash("sha256").update(token).digest("hex")

// database errors are left to the error handler, so an outage is a 500 and not a 401
async function authenticate(req, fields) {
    const token = req.cookies.token || req.headers.authorization?.split(" ")[1]
    if (!token) {
        throw new HttpError(401, "Unauthorized, token is missing")
    }

    let decoded
    try {
        decoded = jwt.verify(token, process.env.JWT_SECRET)
    } catch {
        throw new HttpError(401, "Unauthorized, token is invalid")
    }

    const tokenHash = hashToken(token)
    if (await revokedTokenModel.exists({ tokenHash })) {
        throw new HttpError(401, "Unauthorized, token was logged out")
    }

    const user = await userModel.findById(decoded.userId).select(fields)
    if (!user) {
        throw new HttpError(401, "Unauthorized, user no longer exists")
    }

    req.user = user
    req.auth = { tokenHash, expiresAt: new Date(decoded.exp * 1000) }
}

async function authMiddleware(req, res, next) {
    await authenticate(req, "-password")
    next()
}

async function authSystemUserMiddleware(req, res, next) {
    await authenticate(req, "+systemUser")
    if (!req.user.systemUser) {
        throw new HttpError(403, "Forbidden access, not a system User")
    }
    next()
}

// the system user counts as an admin
const requireRole = (...roles) => async (req, res, next) => {
    await authenticate(req, "+systemUser")
    if (!roles.includes(req.user.systemUser ? "admin" : req.user.role)) {
        throw new HttpError(403, "Forbidden access, your role does not allow this")
    }
    next()
}

module.exports = {
    requireRole,
    authMiddleware,
    authSystemUserMiddleware
}