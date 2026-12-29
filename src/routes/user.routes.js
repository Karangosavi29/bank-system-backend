const { Router } = require("express")
const { authSystemUserMiddleware } = require("../middleware/auth.middleware.js")
const { setRole } = require("../controllers/user.controller.js")

const router = Router()

// only the system user hands out roles, so an admin cannot create more admins
router.patch("/:userId/role", authSystemUserMiddleware, setRole)

module.exports = router