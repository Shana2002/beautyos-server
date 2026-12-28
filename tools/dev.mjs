import {localCluster} from './cluster.mjs'
import {server} from '../apps/api/server.mjs'
import {bootstrap,issueOperator,reserve,provision} from '../apps/worker/provision.mjs'
import {locked} from '../apps/worker/migrate.mjs'
import {one,tx} from '../packages/db/runtime.mjs'
import {catcher} from '../apps/worker/mail.mjs'
import {worker} from '../apps/worker/main.mjs'
import {staticWeb} from './local-web.mjs'
import {build} from 'vite'
await build({root:'apps/admin'})
const {cfg,stop}=localCluster(false)
const mail=await catcher(cfg)
await bootstrap(cfg)
const app=staticWeb(server(cfg),cfg)
async function seed(){
 for(const [name,slug] of [['Flash Studio','flash'],['Neshe Beauty','neshe']]){
 const job=crypto.randomUUID()
 const created=await locked(cfg,async c=>{
 if(await one(c,'select 1 from registry where slug=$1',[slug]))return false
 return tx(c,()=>reserve(c,cfg,job,{name,slug,owner:'owner@example.test',environment:'local',action:'create',region:'primary'}))
 })
 if(created)await provision(cfg,job)
 }
}
await seed()
await app.listen({host:'127.0.0.1',port:5173})
const halt=worker(cfg)
console.log('http://admin.localhost:5173 • Local demo or one-time token',await locked(cfg,issueOperator))
console.log('Shop invitations and password resets are captured under .local/dev/inbox')
for(const sig of ['SIGINT','SIGTERM'])process.once(sig,async()=>{halt();mail.close();await app.close();stop()})

