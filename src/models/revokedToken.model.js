const mongoose = require("mongoose")

// tokens that were logged out; MongoDB removes each one once the JWT itself has expired
const revokedTokenSchema = new mongoose.Schema({
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true, expires: 0 },
})

module.exports = mongoose.model("revokedToken", revokedTokenSchema)