const userModel=require("../models/user.Model.js")
const revokedTokenModel=require("../models/revokedToken.model.js")
const jwt =require("jsonwebtoken")
const emailservices =require("../services/email.services.js")
const { HttpError } = require("../utils/http.js")

// rejects missing values and objects such as {"$ne": null}
function requireStrings(body, fields) {
    for (const field of fields) {
        if (typeof body[field] !== "string" || !body[field]) {
            throw new HttpError(400, `${field} is required and must be a string`)
        }
    }
}

function sendToken(res, status, user) {
    const token=jwt.sign({ userId:user._id},process.env.JWT_SECRET,{expiresIn: "3d"})

    res.cookie("token",token, { httpOnly: true })

    res
    .status(status)
    .json({
        user:{
            _id:user._id,
            email:user.email,
            name:user.name
        },
        token
    })
}

async function userRegisterController(req,res){
    const body = req.body ?? {}
    requireStrings(body, ["email", "name", "password"])
    const {email,name,password}=body;

    const isExist=await userModel.findOne({
        email:email 
    })
    if(isExist){
        return res
        .status(422)
        .json({message:"user Already Exists", status:"failed"})
    }


    const user= await userModel.create({
        email,password,name
    })
    // not awaited: a slow or failing mail server must not affect registration
    emailservices.sendRegistrationEmail(user.email,user.name)
        .catch(err => console.error("registration email failed:", err.message))

    sendToken(res, 201, user)
}
/* 
-User Login controller
/api/auth/login
*/
async function userLoginController(req,res) {
    const body = req.body ?? {}
    requireStrings(body, ["email", "password"])

    const user=await userModel.findOne({email: body.email}).select("+password");
    if(!user || !user.password || !(await user.comparepassword(body.password))){
        throw new HttpError(401, "Email or password is Invalid")
    }

    sendToken(res, 200, user)
}

// POST /api/auth/logout
async function userLogoutController(req, res) {
    const { tokenHash, expiresAt } = req.auth
    await revokedTokenModel.updateOne({ tokenHash }, { tokenHash, expiresAt }, { upsert: true })
    res.clearCookie("token")
    res.status(200).json({ message: "Logged out" })
}

module.exports ={
    userRegisterController,
    userLoginController,
    userLogoutController,
}