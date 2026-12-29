const beneficiaryModel = require("../models/beneficiary.model.js")
const accountModel = require("../models/account.Model.js")
const { HttpError, isId } = require("../utils/http.js")

const view = b => ({ _id: b._id, accountId: b.account, nickname: b.nickname })

// POST /api/beneficiaries
async function addBeneficiary(req, res) {
    const { accountId, nickname } = req.body ?? {}
    if (!isId(accountId)) {
        throw new HttpError(400, "accountId must be a valid account id")
    }
    if (typeof nickname !== "string" || !nickname.trim()) {
        throw new HttpError(400, "nickname is required and must be a string")
    }

    const account = await accountModel.findById(accountId)
    if (!account || account.status === "Closed") {
        throw new HttpError(404, "Account not found")
    }
    if (account.user.equals(req.user._id)) {
        throw new HttpError(400, "Your own account cannot be a beneficiary")
    }

    const beneficiary = await beneficiaryModel.create({ user: req.user._id, account: account._id, nickname })
    res.status(201).json({ beneficiary: view(beneficiary) })
}

// GET /api/beneficiaries
async function listBeneficiaries(req, res) {
    const rows = await beneficiaryModel.find({ user: req.user._id }).sort({ nickname: 1 })
    res.status(200).json({ beneficiaries: rows.map(view) })
}

// DELETE /api/beneficiaries/:id
async function removeBeneficiary(req, res) {
    const { id } = req.params
    const removed = isId(id) && await beneficiaryModel.findOneAndDelete({ _id: id, user: req.user._id })
    if (!removed) {
        throw new HttpError(404, "Beneficiary not found")
    }
    res.status(200).json({ message: "Beneficiary removed" })
}

module.exports = { addBeneficiary, listBeneficiaries, removeBeneficiary }