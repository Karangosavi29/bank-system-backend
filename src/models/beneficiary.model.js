const mongoose = require("mongoose")

// a user's saved payees
const beneficiarySchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "user", required: true },
    account: { type: mongoose.Schema.Types.ObjectId, ref: "account", required: true },
    nickname: { type: String, required: true, trim: true, maxlength: [50, "nickname can be 50 characters at most"] },
}, { timestamps: true })

// each account is saved once per user
beneficiarySchema.index({ user: 1, account: 1 }, { unique: true })

module.exports = mongoose.model("beneficiary", beneficiarySchema)