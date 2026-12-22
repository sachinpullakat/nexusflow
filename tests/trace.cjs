const {spawn}=require('node:child_process')
const {once}=require('node:events')
const wait=require('node:timers/promises').setTimeout
const key=require('node:crypto').randomUUID()
const batches=[]
const sink=require('node:http').createServer(async(req,res)=>{
 const parts=[]
 for await(const part of req)parts.push(part)
 batches.push(Buffer.concat(parts))
 res.setHeader('content-type','application/x-protobuf')
 res.end()
})
;(async()=>{
sink.listen(0,'127.0.0.1')
await once(sink,'listening')
const env={...process.env,NF_TOKEN:key,API_KEYS:JSON.stringify({[key]:{Tenant:key,Role:'operator'}}),DEMO_MODE:'false',OTEL_EXPORTER_OTLP_ENDPOINT:'http://127.0.0.1:'+sink.address().port,OTEL_BSP_SCHEDULE_DELAY:'150'}
const children=['coordinator','worker','worker'].map(name=>spawn('./.tools/'+name,[],{env,windowsHide:true}))
try{
const url='http://127.0.0.1:8787'
for(let i=0;i<80;i++){if(await fetch(url+'/ready').then(r=>r.ok).catch(()=>false))break;await wait(120)}
const smoke=spawn(process.execPath,['tests/smoke.mjs'],{env,stdio:'inherit',windowsHide:true})
if((await once(smoke,'exit'))[0]!==0)throw Error('smoke')
const [run]=await(await fetch(url+'/v1/runs',{headers:{Authorization:'Bearer '+key}})).json()
const id=Buffer.from(run.TraceParent.split('-')[1],'hex')
for(let i=0;i<80;i++){
 if(id.length===16&&['api.POST','task.execute'].every(name=>batches.some(b=>b.includes(name)&&b.includes(id)))){console.log('Cross-process trace passed');return}
 await wait(150)
}
throw Error('Missing trace')
}finally{children.forEach(c=>c.kill());sink.close()}
})()
