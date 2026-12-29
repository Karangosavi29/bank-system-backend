const mongoose =require ("mongoose")


const transactionSchema =new mongoose.Schema({

    fromAccount:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"account",
        required:  [true, "transaction must be associated with a from account"],
        index: true
    },
    toAccount:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"account",
        required:[true, "transaction must be asscociated with a to account"],
        index:true
    },
    status:{
        type:String,
        enum:{
            values: ["PENDING","HELD","COMPLETED","FAILED","REVERSED"],
            message:"status must be PENDING, HELD, COMPLETED, FAILED or REVERSED",
        },
        default:"PENDING"
    },
    amount:{
        type:Number,
        required:[true,"Amount is required for a creating a transaction"],
        min:[1, "Amount must be at least 1 paisa"],
        validate:{ validator:Number.isSafeInteger, message:"Amount must be an integer number of paise" }
    },
    idempotencyKey:{
        type:String,
        required: [true,"Idempotency Key is reuired for creating a transaction"],
        index:true,
        unique:true
    },
    // set only on a reversal; unique, so a transaction is reversed at most once
    reversalOf:{ type:mongoose.Schema.Types.ObjectId, ref:"transaction", unique:true, sparse:true },
    reason:{ type:String },
    holdReasons:{ type:[String], default:undefined },
    reviewedBy:{ type:mongoose.Schema.Types.ObjectId, ref:"user" }


},{   timestamps:true
})



const trancationModel = mongoose.model("transaction",transactionSchema)

module.exports = trancationModel