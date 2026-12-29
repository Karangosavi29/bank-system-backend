class HttpError extends Error {
    constructor(status, message) {
        super(message)
        this.status = status
    }
}

const isId = value => typeof value === "string" && /^[a-f\d]{24}$/i.test(value)

module.exports = { HttpError, isId }