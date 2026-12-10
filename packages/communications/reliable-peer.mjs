// Reliable, application-acknowledged messaging over an arbitrary ordered or
// unordered peer transport. Delivery is at least once; accepted IDs are
// processed once. The receiver persists its seen IDs before acknowledging.
// A production adapter must replace localStorage with transactional durable
// storage for events whose effects cannot be replayed safely.
export class ReliablePeer {
  constructor({store,send,onEvent,onState=()=>{},now=()=>Date.now(),retryMs=1500}){
    this.store=store;this.send=send;this.onEvent=onEvent;this.onState=onState;
    this.now=now;this.retryMs=retryMs;this.online=false;
    this.state=this.store.load();
    if(!this.state||!Array.isArray(this.state.outbox)||!Array.isArray(this.state.inbox))
      this.state={outbox:[],inbox:[]};
    this.ticks=0;
  }
  save(){this.store.save(this.state);this.onState(this.status());}
  status(){return {online:this.online,pending:this.state.outbox.length};}
  setOnline(value){
    this.online=!!value;
    for(const entry of this.state.outbox)entry.lastSent=0;
    this.onState(this.status());
    if(value)this.tick();
  }
  enqueue(event,id){
    if(typeof id!=="string"||!id||id.length>128)throw Error("Invalid operation ID");
    if(this.state.outbox.some(x=>x.id===id))throw Error("Operation ID already queued");
    if(this.state.outbox.length>=256)throw Error("Pending queue full");
    const entry={id,event,lastSent:0,attempts:0};
    this.state.outbox.push(entry);this.save();this.tick();return id;
  }
  tick(){
    if(!this.online)return;
    const time=this.now();
    for(const entry of this.state.outbox){
      if(entry.lastSent!==0&&time-entry.lastSent<this.retryMs)continue;
      // Save before calling transport, including synchronous test transports.
      entry.lastSent=time||1;entry.attempts++;
      this.save();
      try{this.send(JSON.stringify({version:1,type:"event",id:entry.id,event:entry.event}));}
      catch{this.online=false;this.onState(this.status());return;}
    }
  }
  receive(raw){
    let frame;
    try{frame=JSON.parse(raw);}catch{return;}
    if(!frame||frame.version!==1||typeof frame.id!=="string"||!frame.id||
       frame.id.length>128)return;
    if(frame.type==="ack"){
      const i=this.state.outbox.findIndex(x=>x.id===frame.id);
      if(i!==-1){this.state.outbox.splice(i,1);this.save();}
      return;
    }
    if(frame.type!=="event"||!frame.event||typeof frame.event!=="object"||
       Array.isArray(frame.event))return;
    if(!this.state.inbox.includes(frame.id)){
      // The application event handler must validate and durably persist its
      // resulting state before returning. Throws cause no acknowledgement.
      try{this.onEvent(frame.event,frame.id);}catch{return;}
      this.state.inbox.push(frame.id);
      // Prototype bounded dedupe history; do NOT use this for unlimited
      // campaign lifetimes without a durable per-contest event database.
      if(this.state.inbox.length>4096)this.state.inbox.shift();
      this.save();
    }
    if(this.online){
      try{this.send(JSON.stringify({version:1,type:"ack",id:frame.id}));}
      catch{this.online=false;this.onState(this.status());}
    }
  }
}
