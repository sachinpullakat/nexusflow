import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
const url='http://127.0.0.1:8787'
const headers={Authorization:'Bearer '+process.env.NF_TOKEN}
async function call(path,init={}){
 const response=await fetch(url+path,{headers,...init})
 assert.equal(response.status,200,path)
 return response.json()
}
assert.match((await fetch(url)).url,/console\/$/)
const submit=type=>({method:'POST',body:JSON.stringify({id:'smoke',version:1,tasks:[{id:'root',type}]})})
assert.equal((await fetch(url+'/v1/runs',{headers,...submit('fail')})).status,403)
const run=await call('/v1/runs',submit('delay'))
for(let i=0;i<60;i++){
 if((await call('/v1/workers')).filter(w=>w.healthy).length>=2&&(await call('/v1/runs/'+run.ID)).State==='SUCCEEDED')break
 await wait(250)
}
assert.equal((await call('/v1/runs/'+run.ID)).State,'SUCCEEDED')
assert.ok((await call('/v1/workers')).filter(w=>w.healthy).length>=2)
console.log('Smoke passed')
