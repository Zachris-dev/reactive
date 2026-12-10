import test from "node:test";
import assert from "node:assert/strict";
import {ReliablePeer} from "../../packages/communications/reliable-peer.mjs";

function pair(){
 let time=1000,blocked=false,dropAck=false,dropEvent=false;
 const aDisk={value:null},bDisk={value:null};
 const saved=disk=>({load:()=>disk.value?structuredClone(disk.value):null,
   save:v=>{disk.value=structuredClone(v);}});
 let seenA=[],seenB=[],a,b;
 const init=()=>{
  a=new ReliablePeer({store:saved(aDisk),now:()=>time,retryMs:100,
   send:raw=>{if(!blocked&&!dropEvent)b.receive(raw);},
   onEvent:event=>{if(!seenA.some(x=>x.id===event.id))seenA.push(event);}});
  b=new ReliablePeer({store:saved(bDisk),now:()=>time,retryMs:100,
   send:raw=>{if(!blocked&&!(dropAck&&JSON.parse(raw).type==="ack"))a.receive(raw);},
   onEvent:event=>{if(!seenB.some(x=>x.id===event.id))seenB.push(event);}});
  a.setOnline(!blocked);b.setOnline(!blocked);
 };
 init();
 return {get a(){return a},get b(){return b},get seenA(){return seenA},
 get seenB(){return seenB},setDropAck:v=>dropAck=v,setDropEvent:v=>dropEvent=v,
 setBlocked:v=>{blocked=v;a.setOnline(!v);b.setOnline(!v);},
 tick:()=>{time+=150;a.tick();b.tick();},restart:()=>{a.setOnline(false);b.setOnline(false);init();}};
}
test("a delivered opposed roll is acknowledged and accepted exactly once",()=>{
 const p=pair();
 p.a.enqueue({id:"dice",dice:[4,5,6]},"roll-1");
 assert.equal(p.seenB.length,1);
 assert.equal(p.a.status().pending,0);
});
test("lost roll packet retries same immutable dice values",()=>{
 const p=pair();p.setDropEvent(true);
 p.a.enqueue({id:"dice",dice:[3,3,5]},"roll-2");
 assert.equal(p.seenB.length,0);assert.equal(p.a.status().pending,1);
 p.setDropEvent(false);p.tick();
 assert.deepEqual(p.seenB[0].dice,[3,3,5]);
 assert.equal(p.a.status().pending,0);
});
test("lost acknowledgement does not replay the roll as a new event",()=>{
 const p=pair();p.setDropAck(true);
 p.a.enqueue({id:"dice",dice:[4,5,6]},"roll-3");
 assert.equal(p.seenB.length,1);assert.equal(p.a.status().pending,1);
 p.setDropAck(false);p.tick();
 assert.equal(p.seenB.length,1);assert.equal(p.a.status().pending,0);
});
test("network loss and application restart retain pending roll",()=>{
 const p=pair();p.setBlocked(true);
 p.a.enqueue({id:"dice",dice:[1,6,2]},"roll-4");
 p.restart();assert.equal(p.a.status().pending,1);
 p.setBlocked(false);p.tick();
 assert.equal(p.seenB.length,1);assert.equal(p.a.status().pending,0);
});
test("restart of receiver preserves IDs for lost-ack retries",()=>{
 const p=pair();p.setDropAck(true);
 p.a.enqueue({id:"dice",dice:[1,1,1]},"roll-5");
 p.restart();p.setDropAck(false);p.tick();
 assert.equal(p.seenB.length,1);assert.equal(p.a.status().pending,0);
});
test("bidirectional messages have independent acknowledgments",()=>{
 const p=pair();
 p.a.enqueue({id:"a",dice:[1,2,3]},"player-a-roll");
 p.b.enqueue({id:"b",dice:[4,5,6]},"player-b-roll");
 assert.equal(p.seenA.length,1);assert.equal(p.seenB.length,1);
 assert.equal(p.a.status().pending,0);assert.equal(p.b.status().pending,0);
});
test("multiple peers use separate queues, including two GM app simulations",()=>{
 const games=[pair(),pair()];
 for(let i=0;i<games.length;i++){
  games[i].a.enqueue({kind:"monster",dice:[i+1,3,6]},"gm-"+i+"-roll");
 }
 assert.deepEqual(games.map(g=>g.seenB.length),[1,1]);
 assert.deepEqual(games.map(g=>g.a.status().pending),[0,0]);
});
test("an event cannot be acknowledged if receiver refuses to persist it",()=>{
 let sent=[],state;
 const p=new ReliablePeer({store:{load:()=>state,save:s=>{state=structuredClone(s)}},
  send:x=>sent.push(JSON.parse(x)),onEvent:()=>{throw Error("disk full")}});
 p.setOnline(true);
 p.receive(JSON.stringify({version:1,type:"event",id:"x",event:{roll:1}}));
 assert.equal(sent.length,0);assert.equal(p.state.inbox.length,0);
});
