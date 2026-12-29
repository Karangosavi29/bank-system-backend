const mongoose =require("mongoose")
const ledgerModel =require("./ledger.model.js")

const accountSchema=new mongoose.Schema({
    user:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"user",
        required:[true,"Account must be associated with  a user "],
        index:true 
    },
    status:{
      type: String,
       enum: {
        values:["Active","Frozen","Closed"],
        message:"status must be either Active ,Frozen or closed",
       },
       default:"Active"
    },
    currency:{
        type: String,
        required:[true,"currency is required for creating an account"],
        default:"INR",
    },
    // bumped by every outgoing transfer so two of them on one account cannot commit together
    txnSeq:{
        type:Number,
        default:0,
        select:false,
    },
    // head of this account's ledger hash chain
    ledgerSeq:{ type:Number, default:0, select:false },
    ledgerHash:{ type:String, default:"", select:false },

},{
    timestamps:true
})

accountSchema.index({user:1, status:1})

// balance in paise, always derived from the ledger; beforeId limits it to older entries
accountSchema.methods.getBalance = async function (session, beforeId) {
    const [row] = await ledgerModel.aggregate([
        { $match: { account: this._id, ...(beforeId && { _id: { $lt: beforeId } }) } },
        { $group: { _id: null, balance: { $sum: {
            $cond: [{ $eq: ["$type", "CREDIT"] }, "$amount", { $multiply: ["$amount", -1] }]
        } } } },
    ]).session(session ?? null)
    return row?.balance ?? 0
}
// money reserved by outgoing transfers that are waiting for review
accountSchema.methods.getHeld = async function (session) {
    const [row] = await mongoose.model("transaction").aggregate([
        { $match: { fromAccount: this._id, status: "HELD" } },
        { $group: { _id: null, held: { $sum: "$amount" } } },
    ]).session(session ?? null)
    return row?.held ?? 0
}

const accountModel=mongoose.model("account",accountSchema)

module.exports =accountModel