const { Router } = require("express")
const { authMiddleware } = require("../middleware/auth.middleware.js")
const { addBeneficiary, listBeneficiaries, removeBeneficiary } = require("../controllers/beneficiary.controller.js")

const router = Router()

router.post("/", authMiddleware, addBeneficiary)
router.get("/", authMiddleware, listBeneficiaries)
router.delete("/:id", authMiddleware, removeBeneficiary)

module.exports = router