import {startOpposedSession,advanceOpposedSession,resolveOpposedReturn,
 type OpposedRollSession,type OpposedSessionInput,type OpposedSessionRequest} from "../../../packages/rules_engine/src";
// @ts-ignore: Plain JavaScript transport module, bundled by esbuild.
import {ReliablePeer} from "../../../packages/communications/reliable-peer.mjs";

type Role="A"|"B";
type GameEvent={kind:string;contest?:string;turn?:number;request?:OpposedSessionRequest;input?:OpposedSessionInput;skill?:number;session?:OpposedRollSession};
type RecordState={
 role:Role;contest:string;stage:"pairing"|"ready"|"playing";
 ownSkill:number;peerSkill:number|null;
 session:OpposedRollSession|null;turn:number;waiting:number|null;
 lastHandled:number;answered:Record<string,OpposedSessionInput>;received:boolean;
};

const root=document.querySelector<HTMLElement>("#opposed")!;
const tabKey=sessionStorage.getItem("reactive-opposed-tab")||crypto.randomUUID();
sessionStorage.setItem("reactive-opposed-tab",tabKey);
const key="reactive-opposed-"+tabKey;
const stored=localStorage.getItem(key);
const initial:RecordState={role:"A",contest:crypto.randomUUID(),stage:"pairing",
 ownSkill:40,peerSkill:null,session:null,turn:0,waiting:null,lastHandled:-1,answered:{},received:false};
let game:RecordState=stored?JSON.parse(stored):initial;
let channel:RTCDataChannel|null=null;
let rtc:RTCPeerConnection|null=null;
let signalOut="",connectionNote="Not connected",protocolNote="";
function save(){localStorage.setItem(key,JSON.stringify(game));}
function status(){return "Connection: "+connectionNote+" · pending acknowledgments: "+peer.status().pending;}
function escape(value:unknown){
 return String(value).replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]!));
}
function rollDie(sides:number){
 const lim=Math.floor(4294967296/sides)*sides;const buf=new Uint32Array(1);
 do{crypto.getRandomValues(buf);}while(buf[0]>=lim);
 return buf[0]%sides+1;
}
const peer=new ReliablePeer({
 store:{load:()=>JSON.parse(localStorage.getItem(key+"-peer")||"null"),
 save:(value:unknown)=>localStorage.setItem(key+"-peer",JSON.stringify(value))},
 send:(message:string)=>{if(channel?.readyState!=="open")throw Error("Channel closed");channel.send(message);},
 onEvent:(event:GameEvent,id:string)=>receiveEvent(event,id),
 onState:()=>render()
});
function emit(e:GameEvent,id=crypto.randomUUID()){
 peer.enqueue(e,id);
 return id;
}
function fail(msg:string){protocolNote=msg;render();}
function onChannel(c:RTCDataChannel){
 if(channel&&channel!==c&&channel.readyState==="open")channel.close();
 channel=c;
 c.onopen=()=>{connectionNote="Connected";peer.setOnline(true);render();
   if(game.role==="B")emit({kind:"ready",skill:game.ownSkill,contest:game.contest});};
 c.onclose=()=>{connectionNote="Disconnected; pending messages preserved";
   peer.setOnline(false);render();};
 c.onerror=()=>{connectionNote="Channel error";render();};
 c.onmessage=event=>{if(typeof event.data==="string")peer.receive(event.data);};
}
async function waitIce(pc:RTCPeerConnection){
 if(pc.iceGatheringState==="complete")return;
 await new Promise<void>((resolve,reject)=>{
  const timeout=setTimeout(()=>reject(Error("ICE gathering timed out")),12000);
  const listener=()=>{if(pc.iceGatheringState==="complete"){
    clearTimeout(timeout);pc.removeEventListener("icegatheringstatechange",listener);resolve();
  }};
  pc.addEventListener("icegatheringstatechange",listener);
 });
}
function makeRTC(){
 if(rtc)rtc.close();
 // No STUN/TURN: host-only candidates, usable on suitable local networks.
 const pc=new RTCPeerConnection({iceServers:[]});
 pc.ondatachannel=e=>onChannel(e.channel);
 pc.onconnectionstatechange=()=>{
   if(pc.connectionState==="failed"||pc.connectionState==="disconnected"){
    connectionNote="Disconnected; retry pairing";peer.setOnline(false);render();
   }
 };
 rtc=pc;return pc;
}
async function hostOffer(){
 game.role="A";save();
 const pc=makeRTC();onChannel(pc.createDataChannel("reactive-rolls",{ordered:true}));
 await pc.setLocalDescription(await pc.createOffer());await waitIce(pc);
 signalOut=JSON.stringify(pc.localDescription);connectionNote="Offer ready. Send it privately to peer B.";render();
}
async function joinOffer(input:string){
 const offer=JSON.parse(input);
 if(offer.type!=="offer"||typeof offer.sdp!=="string")throw Error("Expected an SDP offer");
 const pc=makeRTC();game.role="B";game.stage="ready";save();
 await pc.setRemoteDescription(offer);
 await pc.setLocalDescription(await pc.createAnswer());await waitIce(pc);
 signalOut=JSON.stringify(pc.localDescription);connectionNote="Answer ready. Send it to peer A.";render();
}
async function acceptAnswer(input:string){
 if(!rtc||game.role!=="A")throw Error("First create an offer on this page");
 const answer=JSON.parse(input);
 if(answer.type!=="answer"||typeof answer.sdp!=="string")throw Error("Expected an SDP answer");
 await rtc.setRemoteDescription(answer);
 connectionNote="Establishing peer connection";render();
}
function requestKey(req:OpposedSessionRequest){return JSON.stringify(req);}
function respond(req:OpposedSessionRequest,turn:number){
 // B must never regenerate the result for a duplicate request.
 const k=String(turn);
 const responseId="input:"+game.contest+":"+turn;
 if(game.answered[k]){
  if(!peer.state.outbox.some((entry:any)=>entry.id===responseId))
   emit({kind:"input",contest:game.contest,turn,input:game.answered[k]},responseId);
  else peer.tick();
  return;
 }
 let input:OpposedSessionInput;
 if(req.type==="fraction-die"&&req.side==="B")input={type:"fraction-die",side:"B",value:rollDie(10)};
 else if(req.type==="roll-dice"&&req.side==="B")input={type:"roll-dice",side:"B",dice:[rollDie(6),rollDie(6),rollDie(6)]};
 else if(req.type==="edge-choice"&&req.sideWithEdge==="B")input={type:"edge-decision",use:false};
 else if(req.type==="risk-skills")input={type:"risk-skills",aSkill:0,bSkill:game.ownSkill};
 else throw Error("Unexpected request for peer B");
 game.answered[k]=input;
 save();emit({kind:"input",contest:game.contest,turn,input},responseId);
 render();
}
function receiveEvent(e:GameEvent,_id:string){
 if(!e||typeof e.kind!=="string")throw Error("Invalid event");
 if(e.kind==="ready"&&game.role==="A"&&(!game.session||game.session.request.type==="complete")){
  if(typeof e.skill!=="number"||!Number.isSafeInteger(e.skill)||e.skill<0||e.skill>999)throw Error("Invalid opponent skill");
  // A owns contest ID. A's initial invitation defines it.
  game.peerSkill=e.skill!;
  save();render();return;
 }
 if(e.kind==="request"&&game.role==="B"){
  if(!e.request||typeof e.turn!=="number"||!Number.isSafeInteger(e.turn)||e.turn<1)throw Error("Invalid request");
  if(game.contest!==e.contest){game.contest=e.contest!;game.answered={};game.lastHandled=-1;game.session=null;}
  game.stage="playing";save();respond(e.request,e.turn!);return;
 }
 if(e.kind==="input"&&game.role==="A"&&game.session){
  if(e.contest!==game.contest||e.turn!==game.waiting||!e.input)
   return; // stale messages cannot mutate a new turn
  const required=game.session.request;
  if((required.type==="roll-dice"||required.type==="fraction-die")&&
     e.input.type===required.type&&e.input.side==="B"||
     required.type==="edge-choice"&&required.sideWithEdge==="B"&&e.input.type==="edge-decision"||
     required.type==="risk-skills"&&e.input.type==="risk-skills"){
     const input=required.type==="risk-skills"&&e.input.type==="risk-skills"?
       {...e.input,aSkill:game.ownSkill}:e.input;
     game.session=advanceOpposedSession(game.session,input);
     game.waiting=null;save();drive();return;
  }
  throw Error("Unexpected opponent input");
 }
 if(e.kind==="state"&&game.role==="B"&&e.session&&e.contest===game.contest){
  // Display only; A coordinates session processing.
  if(typeof e.turn==="number"&&e.turn>=game.lastHandled &&
     !(e.turn===game.lastHandled && game.session?.request.type==="complete" &&
       e.session.request.type!=="complete")){
    game.lastHandled=e.turn!;game.session=e.session;game.stage="playing";save();render();
  }
 }
}
function drive(){
 if(game.role!=="A"||!game.session)return;
 while(game.session){
  const r=game.session.request;
  if(r.type==="complete"){game.stage="playing";save();emit({kind:"state",contest:game.contest,turn:game.turn,session:game.session});render();return;}
  if(game.waiting!==null)return;
  if(r.type==="scores"){game.session=advanceOpposedSession(game.session,{type:"scores-resolved"});save();continue;}
  if(r.type==="fraction-die"&&r.side==="A"){
    game.session=advanceOpposedSession(game.session,{type:"fraction-die",side:"A",value:rollDie(10)});
    save();continue;
  }
  if(r.type==="roll-dice"&&r.side==="A"){
    game.session=advanceOpposedSession(game.session,{type:"roll-dice",side:"A",dice:[rollDie(6),rollDie(6),rollDie(6)]});
    save();continue;
  }
  if(r.type==="edge-choice"&&r.sideWithEdge==="A"){
    game.session=advanceOpposedSession(game.session,{type:"edge-decision",use:false});
    save();continue;
  }
  // For this initial automatic prototype, Risk reuses the originally supplied
  // skills. Future UI will request a fresh skill from each side.
  game.turn++;
  game.waiting=game.turn;save();
  emit({kind:"request",contest:game.contest,turn:game.turn,request:r});
  emit({kind:"state",contest:game.contest,turn:game.turn,session:game.session});
  render();return;
 }
}
function begin(){
 if(game.role!=="A"||!peer.online||game.peerSkill===null)throw Error("Connect to peer B first");
 if(game.session&&game.session.request.type!=="complete")throw Error("Current contest is unfinished");
 if(game.session?.request.type==="complete"&&peer.status().pending)
  throw Error("Wait for outstanding acknowledgments before a new contest");
 game.contest=crypto.randomUUID();game.turn=0;game.waiting=null;
 game.session=startOpposedSession(game.ownSkill,game.peerSkill);
 game.stage="playing";save();
 drive();
}
function results(){
 if(!game.session)return "";
 const session=game.session;
 const blocks=session.frames.map(frame=>
   "<p>Depth "+frame.depth+": A "+frame.contest.a.finalTotal+
   ", B "+frame.contest.b.finalTotal+
   " · A dice "+frame.contest.a.steps.map(s=>s.dice.join("-")).join(" / ")+
   " · B dice "+frame.contest.b.steps.map(s=>s.dice.join("-")).join(" / ")+"</p>").join("");
 const returns=session.request.type==="complete"?session.returns.map(ret=>{
    const v=resolveOpposedReturn({source:ret});
    return "<p>Depth "+ret.depth+": "+escape(JSON.stringify(v.ordinary))+"</p>";
 }).join(""):"";
 return "<h3>Contest state</h3><p>"+escape(session.request.type)+
   " · "+session.frames.length+" finished frame(s)</p>"+blocks+returns;
}
function render(){
 if(!root)return;
 const active=game.session?.request.type==="complete";
 root.innerHTML="<h1>Reactive — Direct Opposed Roll</h1>"+
 "<p class='muted'>Two browser applications, one opposed contest. WebRTC direct encrypted channel; manually exchange local connection descriptions. No Character Server or cloud required. <strong>Prototype: pairing is not authenticated, and reconnect requires pairing again.</strong></p>"+
 "<section><h2>Connection</h2><p class='status'>"+escape(status())+"</p>"+
 "<p>"+escape(connectionNote)+"</p>"+
 "<div class='columns'><div><button id='offer'>A: Create offer</button>"+
 "<button id='join'>B: Accept offer and create answer</button></div>"+
 "<div><button id='accept'>A: Accept answer</button></div></div>"+
 "<label>Paste peer connection description<textarea id='incoming' spellcheck='false'></textarea></label>"+
 "<label>My description (copy to the other app)<textarea id='outgoing' readonly></textarea></label>"+
 "<button id='copy'>Copy my description</button></section>"+
 "<section><h2>Contest</h2><p>My side: <strong>"+game.role+"</strong></p>"+
 "<label>My skill in tenths (40 = 4.0) <input id='skill' type='number' min='0' max='999' value='"+game.ownSkill+"'></label>"+
 "<button id='setskill'>Save my skill</button>"+
 (game.role==="A"?"<p>Peer B skill: "+(game.peerSkill===null?"not received":escape(game.peerSkill))+"</p>"+
 "<button id='begin' "+(!peer.online||game.peerSkill===null||game.session&&!active?"disabled":"")+">Start opposed roll</button>":"<p>B automatically supplies its own dice when A requests them. Edge is declined by default; Risk reuses your saved skill.</p>")+
 (game.waiting!==null?"<p class='warn'>Waiting for B's roll · step "+game.waiting+"</p>":"")+
 results()+"</section><section><h2>Delivery</h2><p>Unacknowledged messages: "+peer.status().pending+
 "</p><p>"+(peer.online?"Connected":"Disconnected — saved messages will be retried after reconnecting")+
 "</p>"+(peer.state.outbox.some((event:any)=>event.attempts>=7)?
 "<p class='warn'>Delivery still unconfirmed after repeated retries. Check the peer connection; don't reroll.</p>":"")+
 "<p class='muted'>The original dice values are preserved on retry; no automatic reroll occurs because an acknowledgment is lost.</p></section>"+
 (protocolNote?"<p class='notice'>"+escape(protocolNote)+"</p>":"");
 (document.querySelector("#outgoing") as HTMLTextAreaElement).value=signalOut;
 (document.querySelector("#offer") as HTMLButtonElement).onclick=()=>run(hostOffer);
 (document.querySelector("#join") as HTMLButtonElement).onclick=()=>run(()=>joinOffer((document.querySelector("#incoming") as HTMLTextAreaElement).value));
 (document.querySelector("#accept") as HTMLButtonElement).onclick=()=>run(()=>acceptAnswer((document.querySelector("#incoming") as HTMLTextAreaElement).value));
 (document.querySelector("#copy") as HTMLButtonElement).onclick=()=>run(()=>navigator.clipboard.writeText(signalOut));
 (document.querySelector("#setskill") as HTMLButtonElement).onclick=()=>{
  const n=Number((document.querySelector("#skill") as HTMLInputElement).value);
  if(!Number.isSafeInteger(n)||n<0||n>999)return fail("Skill must be integer tenths 0..999");
  game.ownSkill=n;save();
  if(game.role==="B"&&peer.online)emit({kind:"ready",contest:game.contest,skill:n});
  render();
 };
 if(game.role==="A")(document.querySelector("#begin") as HTMLButtonElement).onclick=()=>run(begin);
}
async function run(fn:()=>Promise<unknown>|unknown){
 try{protocolNote="";await fn();render();}catch(e){fail(e instanceof Error?e.message:String(e));}
}
setInterval(()=>peer.tick(),750);
render();
