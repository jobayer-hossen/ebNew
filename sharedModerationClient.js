const http=require("node:http");
const mongoose=require("mongoose");
const SOCKET=process.env.AVARON_MOD_SOCKET || "/var/lib/avaron-moderation/main.sock";
let chain=Promise.resolve();
function request(route,data){
 return new Promise((resolve,reject)=>{
  const req=http.request({socketPath:SOCKET,path:route,method:"POST",headers:{"content-type":"application/json"}},res=>{
   let body="";res.on("data",b=>body+=b);res.on("end",()=>{
    try{const result=JSON.parse(body);res.statusCode===200?resolve(result):reject(new Error(result.error||"Shared service unavailable"));}
    catch(e){reject(e);}
   });
  });
  req.setTimeout(30000,()=>req.destroy(new Error("Shared moderation timeout")));
  req.on("error",reject);req.end(JSON.stringify(data));
 });
}
function sync(){
 const pending=chain.catch(()=>{}).then(async()=>{
  if(mongoose.connection.readyState!==1) throw new Error("MongoDB is not connected");
  const collection=mongoose.connection.collection("moderationlogs");
  const docs=await collection.find({}).toArray();
  const rows=docs.map(d=>({
   id:String(d._id),case:d.caseId,guild:d.guildId,user:d.userId,moderator:d.moderatorId,
   action:String(d.action).toLowerCase(),reason:d.reason||"No reason",created:new Date(d.createdAt).getTime(),
   expires:d.expiresAt?new Date(d.expiresAt).getTime():null,active:d.active,
   resolved:d.removedAt?new Date(d.removedAt).getTime():null,resolution:d.removalReason,
   related:d.relatedCaseId,channel:d.commandChannelId,evidence:JSON.stringify(d.evidence||{})
  }));
  const result=await request("/sync",{rows});
  for(const rule of result.overrides||[]){
   const filter={guildId:rule.guild,userId:rule.user,action:"WARN",createdAt:{$lte:new Date(rule.cutoff)}};
   if(rule.kind==="delete") await collection.deleteMany(filter);
   else await collection.updateMany({...filter,active:true},{$set:{active:false,removedAt:new Date(rule.created),removedBy:rule.actor,removalReason:"Jail session completed"}});
  }
  for(const edit of result.edits||[]){
   await collection.updateOne({_id:new mongoose.Types.ObjectId(edit.source_id)},{$set:{
    active:false,removedAt:new Date(edit.at),removedBy:edit.actor,removalReason:edit.reason
   }});
  }
 });
 chain=pending;
 return pending;
}
async function showHistory(message,args){
 await sync();
 const id=String(args[0]||"").replace(/^<@!?(\d+)>$/,"$1");
 if(!/^\d{17,20}$/.test(id)) return message.reply("Use `eb modhistory @member [page]`.");
 const result=await request("/history",{guild:message.guild.id,user:id});
 const page=Math.max(1,parseInt(args[1],10)||1);
 const counts={};
 for(const r of result.rows) counts[r.action_type]=(counts[r.action_type]||0)+1;
 const summary=Object.entries(counts).map(([k,v])=>k+": "+v).join(" • ");
 const lines=result.rows.slice((page-1)*6,page*6).map(r=>{
  let meta={};try{meta=JSON.parse(r.metadata_json);}catch{}
  return `**#${r.case_id} · ${r.action_type}** — ${r.active?"Active":"Closed"}\n${meta.source||"AvaRon"}${meta.sourceCase?" #"+meta.sourceCase:""} • Moderator: <@${r.moderator_id}>\n${r.reason.slice(0,110)} • <t:${Math.floor(r.created_at/1000)}:f>`;
 });
 return message.reply({content:`**Shared moderation — <@${id}>**\nActive warnings: **${result.active}/5**\n${summary||"No cases."}\nPage ${page}\n\n`+lines.join("\n\n"),allowedMentions:{parse:[],repliedUser:false}});
}
let started=false;
function start(){
 if(started)return;started=true;
 setInterval(()=>{sync().catch(e=>console.error("Shared moderation sync:",e.message));},5000).unref();
 sync().catch(e=>console.error("Shared moderation sync:",e.message));
}
async function activeCount(guild,user){
 await sync();
 return (await request("/history",{guild,user})).active;
}
module.exports={start,sync,showHistory,activeCount};
