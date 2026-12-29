const userModel = require("../models/user.Model.js")
const { HttpError, isId } = require("../utils/http.js")

// PATCH /api/users/:userId/role  (system user)
async function setRole(req, res) {
    const role = req.body?.role
    if (!userModel.ROLES.includes(role)) {
        throw new HttpError(400, `role must be one of: ${userModel.ROLES.join(", ")}`)
    }

    const { userId } = req.params
    const user = isId(userId) && await userModel.findByIdAndUpdate(userId, { role }, { returnDocument: "after" })
    if (!user) {
        throw new HttpError(404, "User not found")
    }
    res.status(200).json({ user: { _id: user._id, email: user.email, name: user.name, role: user.role } })
}

module.exports = { setRole }