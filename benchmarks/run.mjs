import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {once} from 'node:events'
import os from 'node:os'
const key=randomUUID(),children=new Set()
if(!process.env.DATABASE_URL)throw Error('Use isolated DATABASE_URL')
function launch(name,...args){
 const p=spawn('./.tools/'+name+(process.platform==='win32'?'.exe':''),args,{windowsHide:true,stdio:['ignore','ignore','inherit'],env:{...process.env,DEMO_MODE:'true',RPM:'50000',API_KEYS:JSON.stringify({[key]:{Tenant:key,Role:'operator'}})}})
 children.add(p);p.once('exit',()=>children.delete(p));return p
}
async function stop(p){if(children.has(p)){const end=once(p,'exit');p.kill();await end}}
async function api(path='',tasks){
 const r=await fetch('http://127.0.0.1:8787/v1/runs'+path,{headers:{Authorization:'Bearer '+key},method:tasks?'POST':'GET',body:tasks&&JSON.stringify({id:'bench',version:1,tasks})})
 if(!r.ok)throw Error(r.status);return r.json()
}
async function until(fn){for(let i=0;i<300;i++){const value=await fn();if(value)return value;await wait(50)}throw Error('deadline')}
async function server(){const p=launch('coordinator');await until(()=>api().catch(()=>false));return p}
const task={id:'root',type:'delay',delay:100,retries:2}
async function complete(id){return until(async()=>{const r=await api('/'+id);if(r.State==='FAILED')throw Error(JSON.stringify(r.Events));return r.State==='SUCCEEDED'&&r})}
try{
console.log(os.release(),os.cpus()[0].model,os.cpus().length,os.totalmem())
let s=await server(),w=launch('worker')
const {ID}=await api('',[{...task,delay:1200},{id:'retry',type:'transient',retries:1,depends:['root']}])
await until(async()=> (await api('/'+ID)).Slots.root.State==='RUNNING')
await stop(w);let start=performance.now();await stop(s);s=await server();w=launch('worker')
const recovered=await complete(ID)
if(recovered.Slots.root.Attempt!==2||recovered.Slots.retry.Attempt!==2)throw Error('recovery')
console.log('crash + restart to completion ms',performance.now()-start)
await stop(w)
for(const count of [1,2,4]){
 const workers=Array.from({length:count},()=>launch('worker','-slots=2','-poll=20ms'))
 await wait(500)
 for(const size of [12,36]){
 const times=[],at=performance.now()
 const ids=await Promise.all(Array.from({length:size},async()=>{const t=performance.now(),r=await api('',[task]);times.push(performance.now()-t);return r.ID}))
 const submit=performance.now()-at
 const results=await Promise.all(ids.map(complete))
 const elapsed=performance.now()-at
 times.sort((a,b)=>a-b)
 console.log(JSON.stringify({count,size,elapsed,submitPerSec:size*1000/submit,tasksPerSec:size*1000/elapsed,apiMs:[.5,.95,.99].map(q=>times[Math.ceil(q*size)-1]),meanCompletionMs:results.reduce((s,r)=>s+Date.parse(r.Updated)-Date.parse(r.Created),0)/size,workersUsed:new Set(results.map(r=>r.Slots.root.Worker)).size}))
 }
 await Promise.all(workers.map(stop))
}
}finally{await Promise.all([...children].map(stop))}
