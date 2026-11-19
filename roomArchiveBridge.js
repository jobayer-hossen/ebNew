const fs=require("node:fs");
const path=require("node:path");
const mongoose=require("mongoose");
const PersonalChannel=require("./src/database/schemas/PersonalChannel");
const file=process.env.AVARON_ROOM_REGISTRY || "/var/lib/avaron-archives/room-owners.json";
let busy=false;
async function publish(){
    if(busy || mongoose.connection.readyState!==1) return;
    busy=true;
    try{
        const rooms=await PersonalChannel.find({}).select({channelId:1,userId:1,_id:0}).lean();
        const tmp=file+".tmp";
        fs.writeFileSync(tmp,JSON.stringify({updated:Date.now(),rooms}),{mode:0o640});
        fs.renameSync(tmp,file);
    }catch(error){console.error("Archive room registry:",error.message);}
    finally{busy=false;}
}
setInterval(publish,30000).unref();
mongoose.connection.on("connected",publish);
void publish();
