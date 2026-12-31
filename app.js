(()=>{
const C=window.TRANSFERS_CONFIG||{},live=!!(C.supabaseUrl&&C.supabaseAnonKey),sb=live?window.supabase.createClient(C.supabaseUrl,C.supabaseAnonKey):null;
let editorPresenceReady=false;
const editorTabId=crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random();
let user=null,profile=null,items=[],drivers=[],locations=[],driverSchedule=[],driverDowntime=[],driverCatalog=[],presence=null,dataChannel=null,optionContext=null,ignoreClickUntil=0,draggedDriver=null,draggedTransferId=null,dragGrabOffsetPx=0,audioCtx=null,lastPlanningDing=0,transferInfoBaseline=null;
let transferAutoScrollFrame=0,transferAutoScrollX=0,transferAutoScrollY=0,transferAutoScrollUpdated=0;
const $=id=>document.getElementById(id),E={form:$("form"),edit:$("editId"),date:$("date"),time:$("time"),duration:$("duration"),driver:$("driver"),origin:$("origin"),destination:$("destination"),dock:$("dock"),destinationDock:$("destinationDock"),additionalStop:$("additionalStop"),additionalStop2:$("additionalStop2"),pallet:$("pallet"),job:$("job"),status:$("status"),urgent:$("urgent"),save:$("save"),del:$("delete"),cancel:$("cancel"),jobMessages:$("jobMessages"),msg:$("msg"),slotStatusEditor:$("slotStatusEditor"),slotStatusTitle:$("slotStatusTitle"),slotStatusMeta:$("slotStatusMeta"),slotStatusNotes:$("slotStatusNotes"),slotStatusSave:$("slotStatusSave"),slotStatusCancel:$("slotStatusCancel"),slotStatusClose:$("slotStatusClose"),slotStatusMsg:$("slotStatusMsg"),boardDate:$("boardDate"),grid:$("grid"),title:$("title"),currentTime:$("scheduleCurrentTime"),mode:$("mode"),me:$("me"),email:$("email"),active:$("active"),login:$("login"),loginForm:$("loginForm"),loginEmail:$("loginEmail"),loginPassword:$("loginPassword"),loginMsg:$("loginMsg"),signout:$("signout"),formTitle:$("formTitle"),optionModal:$("optionModal"),optionForm:$("optionForm"),optionTitle:$("optionTitle"),optionLabel:$("optionLabel"),optionName:$("optionName"),optionMsg:$("optionMsg"),optionClose:$("optionClose"),optionCancel:$("optionCancel"),statusHistory:$("statusHistory"),statusHistoryScreen:$("statusHistoryScreen"),statusHistoryBack:$("statusHistoryBack")};
const key="transfers-demo-v2",driverKey="transfers-demo-drivers-v1",locationKey="transfers-demo-locations-v1",GRID_START=210,GRID_END=1320;
let PX15=20,GRID_HEIGHT=((GRID_END-GRID_START)/15)*PX15;
const today=()=>{let d=new Date();d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,10)},add=(iso,n)=>{let d=new Date(iso+"T12:00:00");d.setDate(d.getDate()+n);return d.toISOString().slice(0,10)},fmt=t=>{let [h,m]=String(t).slice(0,5).split(":").map(Number);return (h%12||12)+":"+String(m).padStart(2,"0")+" "+(h>=12?"PM":"AM")};
const minToTime=m=>String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0"),timeToMin=t=>{let [h,m]=String(t).slice(0,5).split(":").map(Number);return h*60+m};
function startTransferAutoScroll(clientX,clientY){
  transferAutoScrollX=clientX;transferAutoScrollY=clientY;transferAutoScrollUpdated=Date.now();
  if(transferAutoScrollFrame)return;
  const tick=()=>{
    if(Date.now()-transferAutoScrollUpdated>1000){stopTransferAutoScroll();return}
    const wrap=document.getElementById("gridWrap");
    if(!wrap){transferAutoScrollFrame=0;return}
    const rect=wrap.getBoundingClientRect(),edge=70,maxStep=24;
    const y=transferAutoScrollY,x=transferAutoScrollX;
    let dx=0,dy=0;
    if(y<rect.top+edge)dy=-Math.ceil((rect.top+edge-y)/edge*maxStep);
    else if(y>rect.bottom-edge)dy=Math.ceil((y-(rect.bottom-edge))/edge*maxStep);
    if(x<rect.left+edge)dx=-Math.ceil((rect.left+edge-x)/edge*maxStep);
    else if(x>rect.right-edge)dx=Math.ceil((x-(rect.right-edge))/edge*maxStep);
    if(wrap.scrollHeight>wrap.clientHeight&&dy)wrap.scrollTop=Math.max(0,Math.min(wrap.scrollHeight-wrap.clientHeight,wrap.scrollTop+dy));
    if(wrap.scrollWidth>wrap.clientWidth&&dx)wrap.scrollLeft=Math.max(0,Math.min(wrap.scrollWidth-wrap.clientWidth,wrap.scrollLeft+dx));
    transferAutoScrollFrame=requestAnimationFrame(tick);
  };
  transferAutoScrollFrame=requestAnimationFrame(tick);
}
function stopTransferAutoScroll(){
  if(transferAutoScrollFrame)cancelAnimationFrame(transferAutoScrollFrame);
  transferAutoScrollFrame=0;
}
window.startTransferAutoScroll=startTransferAutoScroll;
window.stopTransferAutoScroll=stopTransferAutoScroll;
function scrollBoardQuarter(event){
 // Convert the user's selected minutes into the 15-minute grid's pixel height.
 // Keep zoom and horizontal gestures independent of the selected wheel size.
 if(event.ctrlKey||event.metaKey||event.shiftKey||!event.deltaY||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
 if(event.target?.closest?.('textarea,select,input,[contenteditable]:not([contenteditable="false"]),.transfer-editor-marker'))return;
 const wrap=event.currentTarget,max=wrap.scrollHeight-wrap.clientHeight;
 if(max<=0)return;
 event.preventDefault();
 const minutes=window.BoardScroll?.get(user?.id)||30;
 wrap.scrollTop=Math.max(0,Math.min(max,wrap.scrollTop+Math.sign(event.deltaY)*PX15*minutes/15));
}
$("gridWrap").addEventListener("wheel",scrollBoardQuarter,{passive:false});
// End edge scrolling even if the dragged element is removed during a drop.
["drop","dragend","pointerup","pointercancel"].forEach(type=>document.addEventListener(type,stopTransferAutoScroll,true));
window.addEventListener("blur",stopTransferAutoScroll);
window.addEventListener("resize",stopTransferAutoScroll);
document.addEventListener("visibilitychange",()=>{if(document.hidden)stopTransferAutoScroll()});

function cardBaseTopPx(x){return ((timeToMin(x.scheduled_time)-GRID_START)/15)*PX15}
function cardHeightPx(x){return Math.max(22,(Number(x.duration_minutes||60)/15)*PX15)}
function cardSortStamp(x){
  const stamp=Date.parse(x.updated_at||x.created_at||"");
  return Number.isFinite(stamp)?stamp:0
}
function layoutLaneCards(laneItems,activeLastId=null){
  const ordered=[...laneItems].sort((a,b)=>{
    const am=timeToMin(a.scheduled_time),bm=timeToMin(b.scheduled_time);
    if(am!==bm)return am-bm;
    if(activeLastId&&String(a.id)!==String(b.id)){
      if(String(a.id)===String(activeLastId))return 1;
      if(String(b.id)===String(activeLastId))return -1
    }
    const at=cardSortStamp(a),bt=cardSortStamp(b);
    if(at!==bt)return at-bt;
    const an=Number(a.move_number||0),bn=Number(b.move_number||0);
    if(an!==bn)return an-bn;
    return String(a.id||"").localeCompare(String(b.id||""))
  });
  const placed=[];
  return ordered.map(x=>{
    const base=cardBaseTopPx(x),height=cardHeightPx(x);
    let top=base;
    for(const prior of placed){
      const overlap=Math.max(0,Math.min(top+height,prior.top+prior.height)-Math.max(top,prior.top));
      const maxOverlap=height*0.5;
      if(overlap>maxOverlap)top=prior.top+prior.height-maxOverlap
    }
    const entry={x,top,height,stacked:top>base+0.1};
    placed.push(entry);
    return entry
  })
}
function candidateVisualTop(x,driver,date,minutes){
  const candidate={...x,driver,scheduled_date:date,scheduled_time:minToTime(minutes),updated_at:new Date().toISOString()};
  const siblings=items.filter(other=>String(other.id)!==String(x.id)&&other.driver===driver&&other.scheduled_date===date&&timeToMin(other.scheduled_time)>=GRID_START&&timeToMin(other.scheduled_time)<GRID_END);
  const layout=layoutLaneCards([...siblings,candidate],candidate.id);
  return layout.find(entry=>String(entry.x.id)===String(candidate.id))?.top??cardBaseTopPx(candidate)
}
function name(){return profile?.display_name||user?.user_metadata?.display_name||user?.email?.split("@")[0]||"User"}

function publishEditorPresence(){
 const payload=user?{user_id:user.id,display_name:name(),bubble_color:profile?.bubble_color||"#1d5c8f",editing_transfer:!E.form.classList.contains("hidden")&&E.edit.value?String(E.edit.value):null,editor_tab_id:editorTabId}:null;
 window.TransferEditors?.setLocal(payload);
 if(presence&&editorPresenceReady&&payload)presence.track(payload).catch(()=>{});
}
document.addEventListener("user-bubble-color-changed",event=>{
 if(user?.id!==event.detail?.userId)return;
 profile={...profile,bubble_color:event.detail.color};publishEditorPresence();
});
window.addEventListener("pagehide",()=>{presence?.untrack()});
window.addEventListener("pageshow",event=>{if(event.persisted)publishEditorPresence()});

function msg(s,c){E.msg.textContent=s||"";E.msg.style.color=c==="error"?"#a43c3c":c==="ok"?"#2f6f49":""}
function createdByMessage(x){
  E.msg.innerHTML='Created by <button type="button" class="created-by-link" data-transfer-id="'+esc(x.id)+'">'+esc(x.created_by_name||"Unknown")+'</button>';
  E.msg.style.color="";
  const link=E.msg.querySelector(".created-by-link");
  link?.addEventListener("click",()=>window.focusTransferActivity?.(x.id,"Created"));
}
function optionMsg(s,c){E.optionMsg.textContent=s||"";E.optionMsg.style.color=c==="error"?"#a43c3c":c==="ok"?"#2f6f49":""}
function compactLocation(value){return String(value??"").replace(/\bSunnyvale\b/gi,"SV").replace(/\bBrodnax\b/gi,"Bnax").replace(/\bPallet\s+Logistics\b/gi,"PLA")}
function esc(s){return String(s??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]))}
function unlockAudio(){
  try{
    const AC=window.AudioContext||window.webkitAudioContext;
    if(!AC)return;
    if(!audioCtx)audioCtx=new AC();
    if(audioCtx.state==="suspended")audioCtx.resume();
  }catch(_err){}
}
function planningDing(){
  const now=Date.now();
  if(now-lastPlanningDing<900)return;
  lastPlanningDing=now;
  try{
    unlockAudio();
    if(!audioCtx||audioCtx.state!=="running")return;

    const volume=(window.TransferPageSettings?.get("volume",user?.id)??100)/100;
    if(!volume)return;
    const start=audioCtx.currentTime;
    const master=audioCtx.createGain();
    const compressor=audioCtx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-12,start);
    compressor.knee.setValueAtTime(18,start);
    compressor.ratio.setValueAtTime(4,start);
    compressor.attack.setValueAtTime(0.003,start);
    compressor.release.setValueAtTime(0.35,start);

    master.gain.setValueAtTime(0.9*volume,start);
    master.gain.exponentialRampToValueAtTime(0.0001,start+1.25);
    master.connect(compressor);
    compressor.connect(audioCtx.destination);

    const partials=[
      {freq:784,level:0.34,type:"sine",decay:1.15},
      {freq:1176,level:0.24,type:"sine",decay:0.95},
      {freq:1568,level:0.14,type:"triangle",decay:0.72}
    ];

    partials.forEach(p=>{
      const osc=audioCtx.createOscillator();
      const gain=audioCtx.createGain();
      osc.type=p.type;
      osc.frequency.setValueAtTime(p.freq,start);
      gain.gain.setValueAtTime(p.level,start);
      gain.gain.exponentialRampToValueAtTime(0.0001,start+p.decay);
      osc.connect(gain);
      gain.connect(master);
      osc.start(start);
      osc.stop(start+p.decay+0.05);
    });

    const echo=audioCtx.createOscillator();
    const echoGain=audioCtx.createGain();
    echo.type="sine";
    echo.frequency.setValueAtTime(1176,start+0.13);
    echoGain.gain.setValueAtTime(0.0001,start);
    echoGain.gain.setValueAtTime(0.16,start+0.13);
    echoGain.gain.exponentialRampToValueAtTime(0.0001,start+0.82);
    echo.connect(echoGain);
    echoGain.connect(master);
    echo.start(start+0.13);
    echo.stop(start+0.84);
  }catch(_err){}
}
function handleNewTransfer(payload){
  if(String(payload?.new?.driver||"").trim().toLowerCase()==="planning")planningDing();
}
const departureEtaFormat=new Intl.DateTimeFormat("en-US",{
  timeZone:"America/Chicago",hour:"numeric",minute:"2-digit"
});
function transferStatusLabel(job){
 if(job.order_status!=="In Transit")return job.order_status||"Planned";
 const eta=Date.parse(job.departure_eta);
 return "En Route ETA "+(Number.isFinite(eta)?departureEtaFormat.format(eta):"-:--");
}
function normalize(x){return{driver_stops_delivered:Number(x.driver_stops_delivered||0),eta_leg_index:x.eta_leg_index??null,departure_eta:x.departure_eta||null,packing_slip:x.packing_slip||null,additional_stop:x.additional_stop||"",additional_stop_2:x.additional_stop_2||"",additional_stop_3:x.additional_stop_3||"",additional_stop_4:x.additional_stop_4||"",stop_type:x.stop_type||"",stop_type_2:x.stop_type_2||"",stop_type_3:x.stop_type_3||"",stop_type_4:x.stop_type_4||"",edit_revision:x.edit_revision??0,linked_next_id:x.linked_next_id?String(x.linked_next_id):null,pickup_by_date:x.pickup_by_date||"",pickup_by_time:String(x.pickup_by_time||"").slice(0,5),deliver_by_date:x.deliver_by_date||"",deliver_by_time:String(x.deliver_by_time||"").slice(0,5),dock_number:x.dock_number==null?null:Number(x.dock_number),destination_dock_number:x.destination_dock_number==null?null:Number(x.destination_dock_number),trailer_number:x.trailer_number??null,id:String(x.id),scheduled_date:x.scheduled_date,scheduled_time:String(x.scheduled_time||"00:00").slice(0,5),duration_minutes:Number(x.duration_minutes||60),driver:x.driver||"Unassigned",origin:x.origin==="Building 100"?"Sunnyvale 100":x.origin==="Building 200"?"Sunnyvale 200":(x.origin||""),destination:x.destination==="Building 100"?"Sunnyvale 100":x.destination==="Building 200"?"Sunnyvale 200":(x.destination||""),pallet_count:Number(x.pallet_count||0),job_number:x.job_number||"",order_status:x.order_status||"Planned",urgent:Boolean(x.urgent),move_number:x.move_number==null?null:Number(x.move_number),created_by:x.created_by,created_by_name:x.created_by_name||"Unknown",created_at:x.created_at||"",updated_at:x.updated_at||x.created_at||""}}
function uniq(values){return [...new Set(values.filter(Boolean).map(v=>String(v).trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b))}
function orderedUniq(values){const out=[],seen=new Set();for(const raw of values){const v=String(raw||"").trim();if(v&&!seen.has(v)){seen.add(v);out.push(v)}}return out}
function saveLocal(){localStorage.setItem(key,JSON.stringify(items));localStorage.setItem(driverKey,JSON.stringify(drivers));localStorage.setItem(locationKey,JSON.stringify(locations))}
function loadLocal(){try{items=(JSON.parse(localStorage.getItem(key)||"[]")||[]).map(normalize)}catch{items=[]}try{drivers=JSON.parse(localStorage.getItem(driverKey)||"[]")||[]}catch{drivers=[]}try{locations=JSON.parse(localStorage.getItem(locationKey)||'["Sunnyvale 100","Sunnyvale 200"]')||[]}catch{locations=["Sunnyvale 100","Sunnyvale 200"]}drivers=orderedUniq(["Planning",...drivers,...items.map(x=>x.driver)]);locations=uniq([...locations,...items.flatMap(x=>[x.origin,x.destination,x.additional_stop,x.additional_stop_2,x.additional_stop_3,x.additional_stop_4]),"Sunnyvale 100","Sunnyvale 200"])}
function fillSelect(select,values,placeholder,addText,sentinel,preserve){let current=preserve??select.value;select.innerHTML='<option value="" disabled>'+esc(placeholder)+'</option>'+values.map(v=>'<option value="'+esc(v)+'">'+esc(v)+'</option>').join("")+(window.TransfersAccess.can(sentinel==="__add_driver__"?"driver_profiles":"locations")?'<option value="'+sentinel+'">＋ '+esc(addText)+'</option>':'');if(values.includes(current))select.value=current;else select.value=""}
const stopFields=["","2","3","4"].map(suffix=>({
 location:$("additionalStop"+suffix),type:$("stopType"+suffix),
 section:$("additionalStopField"+suffix),remove:$("removeStop"+suffix),status:$("stopDriverStatus"+suffix),
 locationKey:"additional_stop"+(suffix?"_"+suffix:""),typeKey:"stop_type"+(suffix?"_"+suffix:"")
}));
function routeDriverStatuses(job){
 const status=job.order_status;
 const stops=["additional_stop","additional_stop_2","additional_stop_3","additional_stop_4"]
  .map((key,index)=>({key,type:job[index?"stop_type_"+(index+1):"stop_type"]}))
  .filter(({key})=>job[key]);
 const progress=Number(job.driver_stops_delivered||0);
 const delivered=status==="Delivered";
 const activeLeg=(status==="In Transit"||status==="On Site")
  ? (job.eta_leg_index??(progress===0?0:null)) : null;
 const nextState=index=>activeLeg===index?status:"Pending";
 const states={};
 states.origin=delivered||progress>0||["In Transit","On Site"].includes(status)?"Picked up":
  status==="Waiting"?"At Pickup":["Loading","Loaded"].includes(status)?status:"Pending";
 stops.forEach(({key,type},index)=>{
  states[key]=delivered||index<progress?(type==="Pickup"?"Picked up":"Delivered"):nextState(index);
 });
 states.destination=delivered?"Delivered":nextState(stops.length);
 return states;
}

function renderRouteDriverStatuses(job=items.find(item=>item.id===E.edit.value)){
 const status=job?routeDriverStatuses(job):{};
 const update=(element,name)=>{
  element.textContent=name||"—";
  const colorStatus={"At Pickup":"Waiting","Picked up":"Delivered",Pending:"Planned"}[name]||name;
  element.className="route-status"+(colorStatus?" "+statusClass(colorStatus):"");
 };
 update($("originDriverStatus"),job?.origin===E.origin.value?status.origin:null);
 for(const {location,type,locationKey,typeKey,status:label} of stopFields){
  const sameStop=job?.[locationKey]===location.value&&(job?.[typeKey]||"")===type.value;
  update(label,sameStop?status[locationKey]:null);
 }
 update($("destinationDriverStatus"),job?.destination===E.destination.value?status.destination:null);
}

function syncDockSelect(select,location,value=select.value,keepSaved=false){
 const selected=String(value??"");
 const choices=window.TransferDocks.options(location);
 const keepExisting=keepSaved||select.dataset.location===location;
 const options=choices.map(number=>new Option(window.TransferDocks.label(location,number),String(number)));
 if(keepExisting&&selected&&!choices.includes(Number(selected))){
  options.push(new Option(window.TransferDocks.label(location,selected)+" (saved)",selected));
 }
 select.replaceChildren(new Option("—","",true),...options);
 select.value=options.some(option=>option.value===selected)?selected:"";
 select.dataset.location=location;
}
function syncDockOptions(){
 syncDockSelect(E.dock,E.origin.value);
 syncDockSelect(E.destinationDock,E.destination.value);
}
let vendorPickupLocations=null,vendorDropLocations=null;
function locationsForStop(type){
 return (type==="Drop"?vendorDropLocations:vendorPickupLocations)??locations;
}
function renderStopLocations(location,type,value=location.value){
 fillSelect(location,locationsForStop(type),"Select location","Add a Location…","__add_location__",value);
 location.options[0].disabled=false;
}
function renderOptions(){let dv=E.driver.value||"Planning",ov=E.origin.value,tv=E.destination.value;fillSelect(E.driver,drivers,"Select driver","Add a Driver…","__add_driver__",window.TransfersAccess.role==="Vendor"?"Planning":dv);E.driver.disabled=window.TransfersAccess.role==="Vendor";fillSelect(E.origin,locationsForStop("Pickup"),"Select origin","Add a Location…","__add_location__",ov);fillSelect(E.destination,locationsForStop("Drop"),"Select destination","Add a Location…","__add_location__",tv);for(const {location,type} of stopFields)renderStopLocations(location,type.value);syncDockOptions();renderRouteDriverStatuses()}
const activeUserRows=new Map();
let activeUsersSignature="",presenceRemovalTimer=null;
const PRESENCE_GRACE_MS=15000;
function renderUsers(list,clear=false){
 clearTimeout(presenceRemovalTimer);presenceRemovalTimer=null;
 if(clear){activeUserRows.clear();activeUsersSignature="";E.active.replaceChildren();const count=$("activeUsersCount");if(count)count.textContent="0";return}
 const now=Date.now(),incoming=new Map();
 for(const row of list||[]){const id=row.user_id||row.email||row.display_name;if(id)incoming.set(id,row)}
 if(user&&window.TransfersAccess.can("view_board"))incoming.set(user.id,{user_id:user.id,display_name:name()});
 for(const [id,row] of incoming)activeUserRows.set(id,{row,missingSince:null});
 for(const [id,entry] of activeUserRows){
  if(incoming.has(id))continue;
  if(entry.missingSince==null)entry.missingSince=now;
  if(now-entry.missingSince>=PRESENCE_GRACE_MS)activeUserRows.delete(id);
 }
 const rows=[...activeUserRows].sort(([a],[b])=>String(a).localeCompare(String(b)));
 const signature=JSON.stringify(rows.map(([id,{row}])=>[id,String(row.display_name||row.email||"User").split("@")[0]]));
 if(signature!==activeUsersSignature){
  activeUsersSignature=signature;
  E.active.replaceChildren(...rows.map(([,entry])=>{const d=document.createElement("div");d.className="activeRow";d.textContent=String(entry.row.display_name||entry.row.email||"User").split("@")[0];return d}));
  const count=$("activeUsersCount");if(count)count.textContent=String(rows.length);
 }
 const pending=[...activeUserRows.values()].filter(entry=>entry.missingSince!=null);
 if(pending.length)presenceRemovalTimer=setTimeout(()=>renderUsers([...incoming.values()]),Math.max(1,Math.min(...pending.map(entry=>entry.missingSince+PRESENCE_GRACE_MS-now))));
}
function scheduleOverlay(lane,top,height,kind,label=""){
  if(height<=0)return;
  const block=document.createElement("div");
  block.className="driver-schedule-overlay "+kind;
  block.style.top=Math.max(0,top)+"px";
  block.style.height=Math.max(0,height)+"px";
  if(label)block.innerHTML='<span>'+esc(label)+'</span>';
  lane.appendChild(block);
}
function applyDriverScheduleOverlay(lane,driver,date){
 if(String(driver).trim().toLowerCase()==="planning")return;
 const ranges=window.TransferScheduleCoverage.intervals(driverSchedule,driver,date).map(([a,b])=>[Math.max(GRID_START,a),Math.min(GRID_END,b)]).filter(([a,b])=>b>a);
 const px=m=>(m-GRID_START)/15*PX15;
 if(!ranges.length){lane.classList.add("driver-off-lane");scheduleOverlay(lane,0,GRID_HEIGHT,"driver-off-overlay","OFF");return}
 let cursor=GRID_START;
 for(const [a,b]of ranges){if(a>cursor)scheduleOverlay(lane,px(cursor),px(a)-px(cursor),"driver-unavailable-overlay");cursor=Math.max(cursor,b)}
 if(cursor<GRID_END)scheduleOverlay(lane,px(cursor),GRID_HEIGHT-px(cursor),"driver-unavailable-overlay");
}
function applyDriverDowntimeOverlay(lane,driver,date){
 if(String(driver).trim().toLowerCase()==="planning")return;
 const px=m=>(m-GRID_START)/15*PX15;
 for(const gap of driverDowntime){
  if(gap.driver_name!==driver)continue;
  const offset=gap.schedule_date===date?0:gap.schedule_date===add(date,-1)?-1440:null;
  if(offset===null)continue;
  const start=Math.max(GRID_START,Number(gap.start_minute)+offset),end=Math.min(GRID_END,Number(gap.end_minute)+offset);
  if(end<=start)continue;
  scheduleOverlay(lane,px(start),px(end)-px(start),"driver-downtime-overlay",gap.notes||"");
 }
}
function updateScheduleClock(){
  if(!E.currentTime)return;
  const now=new Date();
  E.currentTime.textContent=now.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"});
}
function updateCurrentTimeLine(){
  const line=E.grid?.querySelector(".current-time-line");
  if(!line)return;
  const now=new Date();
  const minutes=now.getHours()*60+now.getMinutes()+now.getSeconds()/60;
  const visible=E.boardDate.value===today()&&minutes>=GRID_START&&minutes<=GRID_END;
  line.classList.toggle("hidden",!visible);
  if(!visible)return;
  line.style.top=(((minutes-GRID_START)/15)*PX15)+"px";

  const bodyrow=line.parentElement;
  const lanes=bodyrow?.querySelectorAll(".lane");
  const rail=Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--rail"))||64;
  if(lanes?.length){
    const lastLane=lanes[lanes.length-1];
    line.style.left=rail+"px";
    line.style.right="auto";
    line.style.width=(lastLane.offsetLeft+lastLane.offsetWidth-rail)+"px";
  }else{
    line.style.left=rail+"px";
    line.style.right="0";
    line.style.width="auto";
  }
}
function driverVisibleOnDate(name,date){
 const row=driverCatalog.find(row=>row.name===name);
 return !row||(row.inactive_periods||[]).every(period=>date<period.from||(period.to&&date>=period.to));
}
function renderBoard(){
 if(window.TransferBoardInteraction?.defer("board",renderBoard))return;
 const wrap=document.getElementById("gridWrap");
 const scrollSlots=wrap.scrollTop/PX15;
 const zoom=(window.TransferPageSettings?.get("zoom",user?.id)??100)/100;
 const zoomChanged=PX15!==20*zoom;
 if(zoomChanged){
  PX15=20*zoom;
  GRID_HEIGHT=((GRID_END-GRID_START)/15)*PX15;
  E.grid.style.setProperty("--board-zoom",zoom);
 }
 const date=E.boardDate.value,day=items.filter(x=>x.scheduled_date===date),laneDrivers=orderedUniq([...drivers,...day.map(x=>x.driver)]).filter(name=>driverVisibleOnDate(name,date));
 E.title.textContent=new Date(date+"T12:00:00").toLocaleDateString(undefined,{weekday:"long",month:"long",day:"numeric",year:"numeric"});
 const planningStart=today(),planningEnd=add(planningStart,6);
 const planningTotal=items.filter(x=>{const d=String(x.scheduled_date||"");return x.order_status!=="Cancelled"&&String(x.driver||"").trim().toLowerCase()==="planning"&&d>=planningStart&&d<=planningEnd}).length;
 const planningTotalEl=document.getElementById("planningMonthTotal");if(planningTotalEl)planningTotalEl.innerHTML='Orders in Planning: <strong>'+planningTotal+'</strong>';
 renderRouteDriverStatuses();
 E.grid.innerHTML="";
 const hr=document.createElement("div");hr.className="headrow";const c=document.createElement("div");c.className="corner";c.textContent="";hr.appendChild(c);
 if(!laneDrivers.length){let d=document.createElement("div");d.className="driverhead";d.textContent="Add a driver to begin";hr.appendChild(d)}
 laneDrivers.forEach(d=>{let h=document.createElement("div");h.className="driverhead";h.textContent=d;h.draggable=window.TransfersAccess.can("reorder_drivers");h.dataset.driver=d;h.title="Drag to reorder driver columns";h.addEventListener("dragstart",driverHeaderDragStart);h.addEventListener("dragend",driverHeaderDragEnd);h.addEventListener("dragover",driverHeaderDragOver);h.addEventListener("dragleave",()=>h.classList.remove("driver-dragover"));h.addEventListener("drop",driverHeaderDrop);hr.appendChild(h)});E.grid.appendChild(hr);
 const br=document.createElement("div");br.className="bodyrow";
 const addGridLines=container=>{
   for(let m=GRID_START;m<=GRID_END;m+=15){
     const line=document.createElement("div");
     line.className="schedule-grid-line"+(m%60===0?" hour":m%30===0?" half":" quarter");
     line.style.top=(((m-GRID_START)/15)*PX15)+"px";
     line.dataset.minute=String(m);
     container.appendChild(line)
   }
 };
 const times=document.createElement("div");times.className="times";times.style.height=GRID_HEIGHT+"px";
 addGridLines(times);
 const marks=[];for(let m=240;m<=GRID_END;m+=60)marks.push(m);
 marks.forEach(m=>{let t=document.createElement("div");t.className="tick";t.dataset.minute=String(m);t.style.top=(((m-GRID_START)/15)*PX15)+"px";t.textContent=fmt(minToTime(m));times.appendChild(t)});
 br.appendChild(times);
 if(!laneDrivers.length){let empty=document.createElement("div");empty.className="emptylane";empty.style.height=GRID_HEIGHT+"px";addGridLines(empty);empty.textContent="Use the Driver dropdown to add your first driver.";br.appendChild(empty)}
 laneDrivers.forEach(d=>{
   let lane=document.createElement("div");lane.className="lane";lane.style.height=GRID_HEIGHT+"px";lane.dataset.driver=d;
   addGridLines(lane);
   lane.addEventListener("dragover",transferLaneDragOver);lane.addEventListener("dragleave",transferLaneDragLeave);lane.addEventListener("drop",dropCard);
   applyDriverScheduleOverlay(lane,d,date);
   applyDriverDowntimeOverlay(lane,d,date);
   const laneItems=day.filter(x=>x.driver===d&&timeToMin(x.scheduled_time)>=GRID_START&&timeToMin(x.scheduled_time)<GRID_END);
   layoutLaneCards(laneItems).forEach(entry=>lane.appendChild(makeCard(entry.x,entry.top,entry.height,entry.stacked)));
   br.appendChild(lane)
 });
 const nowLine=document.createElement("div");nowLine.className="current-time-line hidden";nowLine.setAttribute("aria-hidden","true");br.appendChild(nowLine);
 E.grid.appendChild(br);if(zoomChanged)wrap.scrollTop=scrollSlots*PX15;updateScheduleClock();updateCurrentTimeLine();slotStatuses.render();boxLinks.render();window.TransferEditors?.render()
}
document.addEventListener("transfer-page-setting-changed",event=>{
 if(event.detail.name==="zoom"&&event.detail.id===user?.id)renderBoard();
});
function driverHeaderDragStart(e){if(!window.TransfersAccess.can("reorder_drivers")){e.preventDefault();return}draggedDriver=e.currentTarget.dataset.driver;window.TransferBoardInteraction?.begin("driver-drag",()=>{driverHeaderDragEnd(e);renderBoard()});e.currentTarget.classList.add("dragging-driver");e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("application/x-transfer-driver",draggedDriver)}
function driverHeaderDragEnd(e){window.TransferBoardInteraction?.end("driver-drag");draggedDriver=null;e.currentTarget.classList.remove("dragging-driver");document.querySelectorAll(".driverhead.driver-dragover").forEach(x=>x.classList.remove("driver-dragover"))}
function driverHeaderDragOver(e){if(!draggedDriver||draggedDriver===e.currentTarget.dataset.driver)return;e.preventDefault();e.dataTransfer.dropEffect="move";e.currentTarget.classList.add("driver-dragover")}
async function driverHeaderDrop(e){e.preventDefault();const target=e.currentTarget.dataset.driver,source=draggedDriver||e.dataTransfer.getData("application/x-transfer-driver");e.currentTarget.classList.remove("driver-dragover");window.TransferBoardInteraction?.end("driver-drag");draggedDriver=null;if(!source||!target||source===target)return;const old=drivers.slice(),next=drivers.filter(d=>d!==source),rect=e.currentTarget.getBoundingClientRect(),after=e.clientX>rect.left+rect.width/2;let index=next.indexOf(target);if(index<0)return;if(after)index++;next.splice(index,0,source);drivers=orderedUniq(next);renderOptions();renderBoard();if(!live){saveLocal();return}const r=await sb.rpc("reorder_transfer_drivers",{p_names:drivers});if(r.error){drivers=old;renderOptions();renderBoard();msg("Could not reorder drivers: "+r.error.message,"error");return}msg("Driver column order updated.","ok")}
function clearDropPreviews(){boxLinks.clearPreview();document.querySelectorAll(".drop-preview").forEach(x=>x.remove());document.querySelectorAll(".lane.dragover").forEach(x=>x.classList.remove("dragover"))}
function transferDragOffset(x,card,clientY){
 const rect=card.getBoundingClientRect();
 const visualShift=(parseFloat(card.style.top)||0)-cardBaseTopPx(x);
 return Math.max(0,Math.min(rect.height,clientY-rect.top))+visualShift;
}
function landingMinutes(e,lane,x){const rect=lane.getBoundingClientRect(),raw=GRID_START+Math.round((e.clientY-rect.top-dragGrabOffsetPx)/PX15)*15;return boxLinks.landing('job:'+x.id,raw)}
function transferLaneDragOver(e){if(!draggedTransferId)return;e.preventDefault();window.startTransferAutoScroll?.(e.clientX,e.clientY);const lane=e.currentTarget,x=items.find(i=>i.id===draggedTransferId);if(!x)return;const point={clientY:e.clientY};boxLinks.preview('job:'+x.id,lane,()=>landingMinutes(point,lane,x))}

function transferLaneDragLeave(e){const lane=e.currentTarget;if(e.relatedTarget&&lane.contains(e.relatedTarget))return;boxLinks.clearPreview(lane);if(!draggedTransferId)window.stopTransferAutoScroll?.()}
function statusClass(s){return "status-"+String(s||"Planned").toLowerCase().replace(/\s+/g,"-")}
function deadlineText(date,time){
 const day=date?new Date(date+"T12:00:00").toLocaleDateString("en-US",{month:"numeric",day:"numeric"}):"";
 return [day,time?fmt(time):""].filter(Boolean).join(" ");
}
function makeCard(x,visualTop=null,visualHeight=null,stacked=false){
 const deadlines=[["PU",deadlineText(x.pickup_by_date,x.pickup_by_time)],["DL",deadlineText(x.deliver_by_date,x.deliver_by_time)]].filter(([,value])=>value);
 const route=[[x.origin,x.dock_number,"Pickup"],[x.additional_stop,null,x.stop_type],[x.additional_stop_2,null,x.stop_type_2],[x.additional_stop_3,null,x.stop_type_3],[x.additional_stop_4,null,x.stop_type_4],[x.destination,x.destination_dock_number,"Drop"]]
   .filter(([location])=>location);
 let b=document.createElement("div");b.setAttribute("role","button");b.tabIndex=0;
 b.className="card "+statusClass(x.order_status)+(x.urgent?" urgent":"")+(stacked?" visually-stacked":"");b.draggable=true;b.dataset.id=x.id;if(deadlines.length)b.classList.add("has-deadlines");
 b.style.top=(Number.isFinite(visualTop)?visualTop:cardBaseTopPx(x))+"px";
 b.style.height=((Number.isFinite(visualHeight)?visualHeight:cardHeightPx(x))-1)+"px";
 b.innerHTML=(x.urgent?'<span class="urgent-tape" aria-hidden="true"></span>':'')+
   '<span class="card-topline"><span class="card-status">'+esc(transferStatusLabel(x))+'</span>'+'<span class="card-move">Move #'+esc(x.move_number??"—")+'</span></span>'+
   '<small class="card-route">'+route.map(([location,dock])=>esc(compactLocation(location))+(dock==null?"":'<sup class="card-route-dock" aria-label="'+esc(window.TransferDocks.describe(location,dock))+'">'+esc(window.TransferDocks.label(location,dock))+'</sup>')).join(' <svg width=".55em" height=".65em" viewBox="0 0 8 9" role="img" aria-label="to" focusable="false"><path d="M1 4.5h6m-3-3 3 3-3 3" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg> ')+'</small>'+
   '<b class="card-job">'+esc(x.job_number)+'</b>'+
   (x.order_status==="In Transit"&&x.departure_eta?'<small class="card-maps-attribution" translate="no">Google Maps</small>':'')+
   '<span class="card-pallet"><span class="card-pallet-count'+(Number(x.pallet_count)===1?' singular':'')+'">'+esc(x.pallet_count)+'</span></span>'+
   '<small class="card-creator">'+esc(x.created_by_name)+'</small>'+
   (deadlines.length?'<span class="card-deadlines">'+deadlines.map(([label,value])=>'<span>'+label+': '+esc(value)+'</span>').join('')+'</span>':'');
 b.title=[route.map(([location,dock,type])=>(type?type+' · ':'')+location+(dock==null?'':' (Dock '+dock+')')).join(' → '),x.job_number,...deadlines.map(([label,value])=>label+': '+value)].join('\n');
 ["top","bottom"].forEach(edge=>{const h=document.createElement("span");h.className="resize-handle resize-"+edge;h.dataset.edge=edge;h.title=edge==="top"?"Drag to change start time and duration":"Drag to change duration";h.addEventListener("pointerdown",e=>beginTransferResize(e,x,b,edge));b.appendChild(h)});
 b.addEventListener("keydown",e=>{if(e.target===b&&(e.key==="Enter"||e.key===" ")){e.preventDefault();edit(x.id)}});
 b.addEventListener("dragstart",e=>{if(!window.TransfersAccess.can("move_load")){e.preventDefault();return}if(e.target.closest?.(".resize-handle,.load-chain")){e.preventDefault();return}ignoreClickUntil=Date.now()+500;draggedTransferId=x.id;window.TransferBoardInteraction?.begin("job-drag",()=>{draggedTransferId=null;dragGrabOffsetPx=0;b.classList.remove("dragging");clearDropPreviews();window.TransferBoardInteraction?.end("job-drag");renderBoard()});dragGrabOffsetPx=transferDragOffset(x,b,e.clientY);b.classList.add("dragging");e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",x.id)});
 b.addEventListener("dragend",()=>{window.TransferBoardInteraction?.end("job-drag");stopTransferAutoScroll();draggedTransferId=null;dragGrabOffsetPx=0;E.grid.querySelectorAll(".card.dragging").forEach(card=>card.classList.remove("dragging"));clearDropPreviews()});
 b.onclick=()=>{if(Date.now()<ignoreClickUntil)return;edit(x.id)};
 return b
}
function syncResizeForm(id,start,duration,persisted=false){
 if(E.edit.value!==String(id))return;
 E.duration.value=String(duration);E.time.value=minToTime(start);
 if(persisted&&transferInfoBaseline){transferInfoBaseline.duration=E.duration.value;transferInfoBaseline.time=E.time.value}
}
function syncBoardActionForm(row){
 if(E.edit.value!==String(row.id))return;
 const schedule={date:row.scheduled_date,time:String(row.scheduled_time).slice(0,5),duration:String(row.duration_minutes),driver:row.driver};
 for(const [key,value] of Object.entries(schedule)){
  E[key].value=value;
  if(transferInfoBaseline)transferInfoBaseline[key]=value;
 }
}
const trailerPicker=window.createTransferTrailerPicker($("transferTrailerPicker"),async()=>{
 if(!sb)return [];
 const {data,error}=await sb.rpc("get_transfer_trailer_catalog");
 if(error)throw error;
 return data;
});
function changedTransferPayload(payload){
 if(!transferInfoBaseline)return payload;
 const fields={scheduled_date:'date',scheduled_time:'time',duration_minutes:'duration',driver:'driver',origin:'origin',destination:'destination',additional_stop:'additional_stop',additional_stop_2:'additional_stop_2',additional_stop_3:'additional_stop_3',additional_stop_4:'additional_stop_4',stop_type:'stop_type',stop_type_2:'stop_type_2',stop_type_3:'stop_type_3',stop_type_4:'stop_type_4',dock_number:'dock',destination_dock_number:'destinationDock',trailer_number:'trailerNumber',pallet_count:'pallet',packing_slip:'packing',job_number:'job',order_status:'status',urgent:'urgent'};
 const current=transferInfoValues();
 return Object.fromEntries(Object.entries(payload).filter(([key])=>!fields[key]||current[fields[key]]!==transferInfoBaseline[fields[key]]));
}
function beginTransferResize(e,x,b,edge){
 if(!window.TransfersAccess.can("resize_load"))return;
 if(e.button!==0)return;
 e.preventDefault();e.stopPropagation();
 ignoreClickUntil=Date.now()+900;
 const handle=e.currentTarget,lane=b.parentElement;
 if(!lane?.classList.contains("lane"))return;
 const originalStart=timeToMin(x.scheduled_time),originalDuration=Number(x.duration_minutes),originalEnd=originalStart+originalDuration;
 const formBefore=E.edit.value===String(x.id)?{time:E.time.value,duration:E.duration.value}:null;
 let nextStart=originalStart,nextDuration=originalDuration,finished=false;
 b.draggable=false;b.classList.add("resizing");
 handle.setPointerCapture?.(e.pointerId);

 const initialPointer=e.clientY-lane.getBoundingClientRect().top;
 const pointerMinutes=clientY=>{
   const rect=lane.getBoundingClientRect();
   const raw=(edge==="top"?originalStart:originalEnd)+((clientY-rect.top-initialPointer)/PX15)*15;
   return Math.round(raw/15)*15
 };
 const paint=()=>{
   b.style.top=(((nextStart-GRID_START)/15)*PX15)+"px";
   b.style.height=(Math.max(22,(nextDuration/15)*PX15)-1)+"px";
   b.dataset.resizeLabel=fmt(minToTime(nextStart))+" · "+durationLabel(nextDuration);
   syncResizeForm(x.id,nextStart,nextDuration);window.TransferEditors?.render();boxLinks.previewResize('job:'+x.id,nextStart+nextDuration,nextStart)
 };
 const move=ev=>{
   if(ev.pointerId!==e.pointerId)return;
   ev.preventDefault();
   window.startTransferAutoScroll?.(ev.clientX,ev.clientY);
   const point=pointerMinutes(ev.clientY);
   if(edge==="top"){
     const bounds=boxLinks.resizeBounds('job:'+x.id),minStart=Math.max(GRID_START,originalEnd-720,bounds.minStart);
     nextStart=Math.max(minStart,Math.min(originalEnd-15,bounds.maxStart,point));
     nextDuration=originalEnd-nextStart
   }else{
     const bounds=boxLinks.resizeBounds('job:'+x.id),maxEnd=Math.min(GRID_END,originalStart+720,bounds.maxEnd);
     const nextEnd=Math.max(originalStart+15,bounds.minEnd,Math.min(maxEnd,point));
     nextStart=originalStart;nextDuration=nextEnd-originalStart
   }
   paint()
 };
 const cleanup=()=>{
   stopTransferAutoScroll();
   boxLinks.clearResizePreview();
   handle.removeEventListener("pointermove",move);
   handle.removeEventListener("pointerup",finish);
   handle.removeEventListener("pointercancel",cancel);
   handle.removeEventListener("lostpointercapture",cancel);
   window.TransferBoardInteraction?.end("job-resize");
   try{handle.releasePointerCapture?.(e.pointerId)}catch(_err){}
   b.draggable=true;b.classList.remove("resizing");delete b.dataset.resizeLabel
 };
 const finish=ev=>{
   if(finished||ev.pointerId!==e.pointerId)return;move(ev);finished=true;ev.preventDefault();ev.stopPropagation();cleanup();
   if(nextStart===originalStart&&nextDuration===originalDuration){renderBoard();return}
   resizeTransfer(x,nextStart,nextDuration,formBefore)
 };
 const cancel=ev=>{
   if(finished)return;finished=true;ev?.preventDefault?.();cleanup();if(formBefore)syncResizeForm(x.id,timeToMin(formBefore.time),Number(formBefore.duration));renderBoard()
 };
 handle.addEventListener("pointermove",move);
 handle.addEventListener("pointerup",finish);
 handle.addEventListener("pointercancel",cancel);
 handle.addEventListener("lostpointercapture",cancel);
 window.TransferBoardInteraction?.begin("job-resize",cancel);
}
async function resizeTransfer(x,newStartMinutes,newDuration,formBefore=null){
 if(!window.TransfersAccess.can("resize_load"))return;
 const resized=await boxLinks.resize('job:'+x.id,newStartMinutes,newStartMinutes+newDuration);
 if(!resized){if(formBefore)syncResizeForm(x.id,timeToMin(formBefore.time),Number(formBefore.duration));else syncResizeForm(x.id,timeToMin(x.scheduled_time),Number(x.duration_minutes));renderBoard();return}
 syncResizeForm(x.id,newStartMinutes,newDuration,true);return;
}

function durationLabel(n){if(n<60)return n+" min";let h=Math.floor(n/60),m=n%60;return h+" hr"+(h!==1?"s":"")+(m?" "+m+" min":"")}
async function dropCard(e){e.preventDefault();const lane=e.currentTarget,id=e.dataTransfer.getData("text/plain")||draggedTransferId,x=items.find(i=>i.id===id);if(!x){clearDropPreviews();return}const minutes=landingMinutes(e,lane,x),newTime=minToTime(minutes),newDriver=lane.dataset.driver;draggedTransferId=null;dragGrabOffsetPx=0;clearDropPreviews();window.TransferBoardInteraction?.end("job-drag");await moveTransfer(x,newDriver,newTime)}
async function moveTransfer(x,newDriver,newTime){await boxLinks.move('job:'+x.id,newDriver,timeToMin(newTime))}

function replaceItem(row){const n=normalize(row),i=items.findIndex(x=>x.id===n.id);if(i>=0)items[i]=n;else items.push(n)}
async function loadDriversWithFallback(){
 const r=await sb.rpc("get_transfer_board_options");
 if(!r.error)driverCatalog=r.data?.drivers||[];
 return {data:r.data?.drivers||[],error:r.error};
}
async function loadLocationsWithFallback(){
 const r=await sb.rpc("get_transfer_board_options");
 return {data:r.data?.locations||[],error:r.error};
}
let boardScheduleRequest=0;
let boardScheduleDate="";
async function loadBoardSchedule(){
 if(!window.TransfersAccess.can("view_board"))return false;
 const requestedDate=E.boardDate.value,account=user?.id,token=++boardScheduleRequest;
 if(!live){driverSchedule=[];driverDowntime=[];renderBoard();return true}
 if(boardScheduleDate!==requestedDate){
  boardScheduleDate=requestedDate;driverSchedule=[];driverDowntime=[];
  queueLiveLanes([],true);
 }
 const [r,dt]=await Promise.all([
  sb.from("driver_schedules").select("driver_name,schedule_date,start_time,end_time").gte("schedule_date",add(requestedDate,-1)).lte("schedule_date",requestedDate).order("schedule_date").order("driver_name"),
  sb.from("driver_downtime").select("id,driver_name,schedule_date,start_minute,end_minute,notes").gte("schedule_date",add(requestedDate,-1)).lte("schedule_date",requestedDate).order("id")
 ]);
 if(token!==boardScheduleRequest||requestedDate!==E.boardDate.value||user?.id!==account)return false;
 if(r.error||dt.error)return false;
 const schedules=r.data||[],downtime=dt.data||[];
 if(JSON.stringify(schedules)!==JSON.stringify(driverSchedule)||JSON.stringify(downtime)!==JSON.stringify(driverDowntime)){
  driverSchedule=schedules;driverDowntime=downtime;
  queueLiveLanes([],true);
 }
 return true;
}
async function loadData(){E.form.dataset.vendorHidden="";vendorPickupLocations=vendorDropLocations=null;if(window.TransfersAccess.role==="Vendor"||!window.TransfersAccess.can("view_board")){const r=await sb.rpc("get_transfer_board_options");E.form.dataset.vendorHidden=window.TransfersAccess.role==="Vendor"?(r.data?.hidden_fields||[]).join(" "):"";items=[];driverSchedule=[];drivers=orderedUniq(["Planning",...(r.data?.drivers||[]).map(x=>x.name)]);locations=uniq((r.data?.locations||[]).map(x=>x.name));if(window.TransfersAccess.role==="Vendor"){vendorPickupLocations=r.data?.pickup_locations||[];vendorDropLocations=r.data?.drop_locations||[];}renderOptions();if(r.error)msg("Could not load form options: "+r.error.message,"error");return}if(!live){loadLocal();driverSchedule=[];renderOptions();renderBoard();return}const [tr,dr,lr,sc,dt]=await Promise.all([sb.from("transfers").select("*").order("scheduled_date").order("scheduled_time"),loadDriversWithFallback(),loadLocationsWithFallback(),sb.from("driver_schedules").select("driver_name,schedule_date,start_time,end_time").gte("schedule_date",add(E.boardDate.value,-1)).lte("schedule_date",E.boardDate.value),sb.from("driver_downtime").select("id,driver_name,schedule_date,start_minute,end_minute,notes").gte("schedule_date",add(E.boardDate.value,-1)).lte("schedule_date",E.boardDate.value)]);if(tr.error){msg("Transfers could not load: "+tr.error.message,"error");items=[]}else items=(tr.data||[]).map(normalize);drivers=orderedUniq(["Planning",...(dr.error?[]:(dr.data||[]).map(x=>x.name)),...items.map(x=>x.driver)]);locations=uniq([...(lr.error?["Sunnyvale 100","Sunnyvale 200"]:(lr.data||[]).map(x=>x.name)),...items.flatMap(x=>[x.origin,x.destination,x.additional_stop,x.additional_stop_2,x.additional_stop_3,x.additional_stop_4]),"Sunnyvale 100","Sunnyvale 200"]);driverSchedule=sc.error?[]:(sc.data||[]);driverDowntime=dt.error?[]:(dt.data||[]);if(dt.error)msg("Could not load driver downtime: "+dt.error.message,"error");if(dr.error||lr.error){const details=[dr.error?"Drivers: "+dr.error.message:"",lr.error?"Locations: "+lr.error.message:""].filter(Boolean).join(" · ");msg("Could not load driver/location lists. "+details,"error")}renderOptions();renderBoard()}

/* Apply live row changes locally; keep full loads for initial load/recovery. */
let liveLaneTimer=null,liveFullRender=false;
const liveDirtyDrivers=new Set();
function queueLiveLanes(names,full=false){
 names.forEach(n=>{if(n)liveDirtyDrivers.add(n)});liveFullRender=liveFullRender||full;
 if(liveLaneTimer)return;
 liveLaneTimer=setTimeout(flushLiveLanes,16);
}
function flushLiveLanes(){
 liveLaneTimer=null;
 if(!user||!window.TransfersAccess.can("view_board")){liveDirtyDrivers.clear();liveFullRender=false;return}
 if(window.TransferBoardInteraction?.active||draggedTransferId||draggedDriver||E.grid.querySelector(".resizing,.dragging,.slot-status-resizing,.slot-status-dragging,.slot-selection")){
  liveLaneTimer=setTimeout(flushLiveLanes,100);return;
 }
 const names=[...liveDirtyDrivers];liveDirtyDrivers.clear();
 if(liveFullRender){liveFullRender=false;renderBoard();return}
 const date=E.boardDate.value;
 for(const lane of E.grid.querySelectorAll(".lane")){
  if(!names.includes(lane.dataset.driver))continue;
  lane.querySelectorAll(".card").forEach(n=>n.remove());
  const entries=items.filter(x=>x.scheduled_date===date&&x.driver===lane.dataset.driver&&timeToMin(x.scheduled_time)>=GRID_START&&timeToMin(x.scheduled_time)<GRID_END);
  layoutLaneCards(entries).forEach(entry=>lane.appendChild(makeCard(entry.x,entry.top,entry.height,entry.stacked)));
 }
 const start=today(),end=add(start,6),total=items.filter(x=>x.order_status!=="Cancelled"&&String(x.driver||"").trim().toLowerCase()==="planning"&&x.scheduled_date>=start&&x.scheduled_date<=end).length;
 const metric=document.getElementById("planningMonthTotal");if(metric)metric.innerHTML='Orders in Planning: <strong>'+total+'</strong>';
 boxLinks.render();window.TransferEditors?.render();
}
function handleTransferRealtime(payload){
 if(!window.TransfersAccess.can("view_board"))return;
 const row=payload.eventType==="DELETE"?payload.old:payload.new;if(!row?.id)return;
 const id=String(row.id),previous=items.find(x=>x.id===id);
 if(payload.eventType!=="DELETE"&&!row.scheduled_date){loadData();return}
 const next=payload.eventType==="DELETE"?null:normalize(row);
 if(previous&&next&&(Number(next.edit_revision)<Number(previous.edit_revision)||JSON.stringify(previous)===JSON.stringify(next)))return;
 items=items.filter(x=>x.id!==id);if(next)items.push(next);
 if(E.edit.value===id)renderRouteDriverStatuses(next);
 let optionsChanged=false,full=false;
 if(next){
  if(!drivers.includes(next.driver)){drivers=orderedUniq([...drivers,next.driver]);optionsChanged=true;full=true}
  if([next.origin,next.destination,next.additional_stop,next.additional_stop_2,next.additional_stop_3,next.additional_stop_4].some(x=>x&&!locations.includes(x))){locations=uniq([...locations,next.origin,next.destination,next.additional_stop,next.additional_stop_2,next.additional_stop_3,next.additional_stop_4]);optionsChanged=true}
  if(next.scheduled_date===E.boardDate.value&&![...E.grid.querySelectorAll(".lane")].some(l=>l.dataset.driver===next.driver))full=true;
 }
 if(optionsChanged)renderOptions();
 queueLiveLanes([previous?.driver,next?.driver],full);
}
// Reconcile the displayed day after a missed live event without resetting the editor.
let boardCatchup=null;
async function catchUpBoard(){
 if(!live||!user||document.hidden||!window.TransfersAccess.can("view_board"))return;
 const date=E.boardDate.value,account=user.id;
 if(!date||(boardCatchup?.date===date&&boardCatchup.account===account))return;
 const request={date,account};
 boardCatchup=request;
 const baseline=new Map(items.map(item=>[item.id,item]));
 const isCurrent=()=>boardCatchup===request&&E.boardDate.value===date&&user?.id===account&&window.TransfersAccess.can("view_board");
 try{
  const rows=new Map();
  const pageSize=500;
  let lastId=null;
  for(;;){
   let query=sb.from("transfers").select("*").eq("scheduled_date",date).order("id").limit(pageSize);
   if(lastId)query=query.gt("id",lastId);
   const result=await query;
   if(!isCurrent())return;
   if(result.error)throw result.error;
   for(const row of result.data)rows.set(String(row.id),row);
   if(result.data.length<pageSize)break;
   lastId=result.data.at(-1).id;
  }
  const current=new Map(items.map(item=>[item.id,item]));
  for(const [id,row] of rows){
   // A live update or save that arrived during the read takes precedence.
   const old=current.get(id);
   if(old===baseline.get(id)&&(!old||Number(row.edit_revision??0)>=Number(old.edit_revision))){
    handleTransferRealtime({eventType:"UPDATE",new:row});
   }
  }
  for(const [id,item] of baseline){
   if(item.scheduled_date===date&&!rows.has(id)&&current.get(id)===item){
    handleTransferRealtime({eventType:"DELETE",old:{id}});
   }
  }
  const parts=await Promise.all([
   loadBoardSchedule(),slotStatuses.refresh({quiet:true}),boxLinks.refresh({quiet:true}),refreshLiveOptions()
  ]);
  if(!isCurrent())return;
  if(parts.some(ok=>!ok))throw new Error("Some board data could not be refreshed.");
 }catch(error){
  console.warn("Could not refresh the transfer board:",error);
 }finally{
  if(boardCatchup===request)boardCatchup=null;
 }
}
if(live){
 setInterval(catchUpBoard,30000);
 window.addEventListener("focus",catchUpBoard);
 window.addEventListener("online",catchUpBoard);
 document.addEventListener("visibilitychange",()=>{if(!document.hidden)catchUpBoard()});
}

let optionsRequest=0;
async function refreshLiveOptions(){
 const token=++optionsRequest,account=user?.id;
 const [dr,lr]=await Promise.all([loadDriversWithFallback(),loadLocationsWithFallback()]);
 if(token!==optionsRequest||user?.id!==account||dr.error||lr.error)return false;
 const nextDrivers=orderedUniq(["Planning",...(dr.data||[]).map(x=>x.name),...items.map(x=>x.driver)]);
 const nextLocations=uniq([...(lr.data||[]).map(x=>x.name),...items.flatMap(x=>[x.origin,x.destination,x.additional_stop,x.additional_stop_2,x.additional_stop_3,x.additional_stop_4]),"Sunnyvale 100","Sunnyvale 200"]);
 if(JSON.stringify(nextDrivers)!==JSON.stringify(drivers)||JSON.stringify(nextLocations)!==JSON.stringify(locations)){
  drivers=nextDrivers;locations=nextLocations;
  renderOptions();queueLiveLanes([],true);
 }
 return true;
}

async function subscribe(){if(!window.TransfersAccess.can("view_board"))return;if(!live)return;editorPresenceReady=false;if(dataChannel)await sb.removeChannel(dataChannel);if(presence)await sb.removeChannel(presence);dataChannel=sb.channel("transfers-data").on("postgres_changes",{event:"INSERT",schema:"public",table:"transfers"},handleNewTransfer).on("postgres_changes",{event:"*",schema:"public",table:"transfers"},handleTransferRealtime).on("postgres_changes",{event:"*",schema:"public",table:"transfer_drivers"},refreshLiveOptions).on("postgres_changes",{event:"*",schema:"public",table:"transfer_locations"},refreshLiveOptions).on("postgres_changes",{event:"*",schema:"public",table:"driver_schedules"},loadBoardSchedule).on("postgres_changes",{event:"*",schema:"public",table:"driver_downtime"},loadBoardSchedule).on("postgres_changes",{event:"*",schema:"public",table:"transfer_slot_statuses"},payload=>slotStatuses.handleRealtime(payload)).on("postgres_changes",{event:"*",schema:"public",table:"board_box_links"},()=>boxLinks.refresh()).on("postgres_changes",{event:"UPDATE",schema:"public",table:"profiles",filter:"id=eq."+user.id},event=>{profile={...profile,...event.new};publishEditorPresence()}).subscribe(status=>{if(status==="SUBSCRIBED")catchUpBoard()});presence=sb.channel("transfers-active",{config:{presence:{key:user.id}}}).on("presence",{event:"sync"},()=>{const unique=new Map();Object.values(presence.presenceState()).forEach(v=>v.forEach(x=>{const id=x.user_id||x.email;if(id&&!unique.has(id))unique.set(id,x)}));renderUsers([...unique.values()]);window.TransferEditors?.sync(Object.values(presence.presenceState()).flat())}).subscribe(s=>{editorPresenceReady=s==="SUBSCRIBED";if(editorPresenceReady)publishEditorPresence();else window.TransferEditors?.sync([])})}
let statusNotesBaseline=null;
function closeStatusEditor(showTransferForm=true){
  window.EditGuard?.unpin('transfer_slot_statuses');
  statusNotesBaseline=null;
  if(E.slotStatusEditor)E.slotStatusEditor.classList.add("hidden");
  if(showTransferForm){E.form.classList.remove("hidden");document.querySelector(".urgent-toggle")?.classList.remove("hidden");}
  if(E.slotStatusNotes)E.slotStatusNotes.value="";
  if(E.slotStatusMsg)E.slotStatusMsg.textContent="";
  if(E.formTitle)E.formTitle.textContent="Build Transfer Load";
}
function openStatusEditor(row){if(!window.TransfersAccess.can("status_notes"))return;
  if(!row)return;
  row=window.EditGuard?.latest("transfer_slot_statuses",row.id)||row;
  window.EditGuard?.pin("transfer_slot_statuses",row);
  E.form.classList.add("hidden");
  document.querySelector(".urgent-toggle")?.classList.add("hidden");
  E.slotStatusEditor.classList.remove("hidden");
  E.formTitle.textContent="Time Slot Status";
  E.slotStatusTitle.textContent=row.status||"Status";
  E.slotStatusMeta.textContent=(row.driver||"")+" · "+fmt(minToTime(row.start_minutes))+" – "+fmt(minToTime(row.end_minutes));
  E.slotStatusNotes.value=row.notes||"";
  statusNotesBaseline=E.slotStatusNotes.value;
  E.slotStatusMsg.textContent="";
  E.slotStatusNotes.focus();publishEditorPresence();
}
async function saveStatusNotes(){
  const id=E.slotStatusTitle.dataset.statusId;
  const row=slotStatuses.rows().find(r=>String(r.id)===String(id));
  if(!row){E.slotStatusMsg.textContent="No status selected.";E.slotStatusMsg.style.color="#a43c3c";return false;}
  E.slotStatusSave.disabled=true;E.slotStatusMsg.textContent="Saving…";E.slotStatusMsg.style.color="";
  try {
    await slotStatuses.saveNotes(row,E.slotStatusNotes.value);
    row.notes=E.slotStatusNotes.value;statusNotesBaseline=E.slotStatusNotes.value;E.slotStatusMsg.textContent="Saved.";E.slotStatusMsg.style.color="#2f6f49";
    return true;
  } catch(e) {
    const detail=[e?.message,e?.details,e?.hint,e?.code].filter(Boolean).join(" · ")||String(e)||"Unknown database error";
    E.slotStatusMsg.textContent="Could not save notes: "+detail;
    E.slotStatusMsg.style.color="#a43c3c";
    return false;
  } finally { E.slotStatusSave.disabled=false; }
}
function selectStatusEditor(row){
  if(!window.TransfersAccess.can("status_notes"))return;
  if(!E.slotStatusEditor.classList.contains("hidden")&&E.slotStatusTitle.dataset.statusId===String(row.id))return;
  if(!confirmEditorTransition())return;
  reset();
  E.slotStatusTitle.dataset.statusId=String(row.id);
  openStatusEditor(row);
}
let additionalStopCount=0;
function setAdditionalStop(count){
 additionalStopCount=Math.max(0,Math.min(stopFields.length,Number(count)));
 $("additionalStopRow").classList.toggle("hidden",!additionalStopCount);
 stopFields.forEach(({location,type,section},index)=>{
  const visible=index<additionalStopCount;
  section.classList.toggle("hidden",!visible);
  if(!visible){location.value="";type.value="";}
 });
 for(const id of ["addPickup","addDrop"])$(id).disabled=additionalStopCount===stopFields.length;
 renderRouteDriverStatuses();
}
function addTypedStop(type){
 const stop=stopFields[additionalStopCount];
 if(!stop)return;
 setAdditionalStop(additionalStopCount+1);
 stop.type.value=type;
 renderStopLocations(stop.location,type);
 stop.location.focus();
}
function reset(){setAdditionalStop(false);window.EditGuard?.unpin('transfers');transferInfoBaseline=null;closeStatusEditor();E.form.reset();trailerPicker.load(null,false);E.origin.value="";E.destination.value="";window.PackingSlip?.load(null);E.edit.value="";E.date.value=E.boardDate.value;E.time.value="08:00";E.duration.value="60";if(E.status)E.status.value="Planned";if(E.urgent)E.urgent.checked=false;E.formTitle.textContent="Build Transfer Load";E.save.textContent="Add Transfer";E.del.classList.add("hidden");E.cancel.classList.add("hidden");E.jobMessages?.classList.add("hidden");E.statusHistory?.classList.add("hidden");window.closeStatusHistory?.();E.statusHistoryScreen?.classList.add("hidden");renderOptions();msg("");window.TransfersAccess.apply();publishEditorPresence()}
function edit(id,discardChecked=false){if(!window.TransfersAccess.can("edit_load"))return;let x=items.find(i=>i.id===String(id));if(!x)return;if(!discardChecked){if(E.edit.value===String(id)&&E.slotStatusEditor.classList.contains("hidden"))return;if(!confirmEditorTransition())return;}closeStatusEditor();window.EditGuard?.unpin("transfers");window.EditGuard?.pin("transfers",x);E.edit.value=x.id;trailerPicker.load(x.trailer_number,true);E.date.value=x.scheduled_date;E.time.value=x.scheduled_time;E.duration.value=String(x.duration_minutes);renderOptions();E.driver.value=x.driver;E.origin.value=x.origin;E.destination.value=x.destination;setAdditionalStop(stopFields.findLastIndex(({locationKey})=>x[locationKey])+1);for(const {location,type,locationKey,typeKey} of stopFields){location.value=x[locationKey]||"";type.value=x[typeKey]||"";}syncDockSelect(E.dock,x.origin,x.dock_number,true);syncDockSelect(E.destinationDock,x.destination,x.destination_dock_number,true);window.PackingSlip?window.PackingSlip.load(x.packing_slip,x.pallet_count):(E.pallet.value=x.pallet_count);E.job.value=x.job_number;E.status.value=x.order_status||"Planned";if(E.urgent)E.urgent.checked=Boolean(x.urgent);E.formTitle.replaceChildren(document.createTextNode("Transfer Info"),document.createTextNode(" Move #"+(x.move_number??"—")));E.save.textContent="Update";E.del.classList.remove("hidden");E.cancel.classList.remove("hidden");E.jobMessages?.classList.remove("hidden");E.statusHistory?.classList.remove("hidden");transferInfoBaseline=transferInfoValues();renderRouteDriverStatuses(x);createdByMessage(x);window.TransfersAccess.apply();publishEditorPresence()}
async function openTransferEditor(id,{reveal=false}={}){
  if(!window.TransfersAccess.can("view_board"))return;
  let x=items.find(i=>String(i.id)===String(id));
  if(!x&&live){
    const result=await sb.from("transfers").select("*").eq("id",id).maybeSingle();
    if(!result.error&&result.data){
      x=normalize(result.data);
      items.push(x);
      drivers=orderedUniq([...drivers,x.driver]);
      locations=uniq([...locations,x.origin,x.destination]);
    }
  }
  if(!x){if(reveal)msg("This job is unavailable or has been deleted.","error");return;}
  if(!confirmEditorTransition())return;
  window.TransferBoardInteraction?.cancel();
  const changedDay=E.boardDate.value!==x.scheduled_date;
  E.boardDate.value=x.scheduled_date;
  renderOptions();
  if(changedDay)await loadBoardSchedule();else renderBoard();
  if(E.boardDate.value!==x.scheduled_date)return;
  edit(x.id,true);
  if(reveal){
    const card=Array.from(E.grid.querySelectorAll(".card[data-id]")).find(card=>card.dataset.id===String(x.id));
    const wrap=$("gridWrap");
    if(card){
      const header=E.grid.querySelector(".headrow");
      wrap.scrollTop+=card.getBoundingClientRect().top-wrap.getBoundingClientRect().top-(header?.offsetHeight||0)-8;
      const bounds=wrap.getBoundingClientRect(),position=card.getBoundingClientRect();
      if(position.left<bounds.left||position.right>bounds.right)card.scrollIntoView({block:"nearest",inline:"center"});
    }
  }
}
window.openTransferEditor=openTransferEditor;
function urgentColumnMissing(error){
  const code=String(error?.code||"");
  const message=String(error?.message||"").toLowerCase();
  return (code==="PGRST204"||code==="42703")&&message.includes("urgent");
}
async function submit(ev){
 if(!window.TransfersAccess.can(E.edit.value?"edit_load":"create_load")){ev.preventDefault();return;}
  ev.preventDefault();
  let p={
    scheduled_date:E.date.value,
    scheduled_time:E.time.value,
    duration_minutes:Number(E.duration.value),

    driver:window.TransfersAccess.role==="Vendor"?"Planning":E.driver.value,
    origin:E.origin.value,
    destination:E.destination.value,
    ...Object.fromEntries(stopFields.flatMap(({location,type,locationKey,typeKey})=>[
      [locationKey,location.value||null],[typeKey,type.value||null]
    ])),
    dock_number:E.dock.value?Number(E.dock.value):null,
    destination_dock_number:E.destinationDock.value?Number(E.destinationDock.value):null,
    pallet_count:Number(E.pallet.value),
    ...(window.PackingSlip?{packing_slip:window.PackingSlip.value()}:{}),
    job_number:E.job.value.trim(),
    order_status:E.status?.value||"Planned",
    urgent:Boolean(E.urgent?.checked),
    created_by:user?.id||"demo-user",
    created_by_name:name()
  };
  if(!p.scheduled_date||!p.scheduled_time||!p.duration_minutes||!p.driver||p.driver.startsWith("__")||!p.origin||p.origin.startsWith("__")||!p.destination||p.destination.startsWith("__")||Number.isNaN(p.pallet_count)){
    msg("Complete all fields.","error");return
  }
  const intermediate=stopFields.map(({locationKey,typeKey})=>[p[locationKey],p[typeKey]]);
  if(intermediate.some(([location,type])=>type&&!location)){
    msg("Choose a location for every added pickup or drop.","error");return
  }
  if(intermediate.some(([,type])=>type)&&intermediate.some(([location,type])=>location&&!type)){
    msg("Choose Pickup or Drop for each intermediate location.","error");return
  }
  const scheduledMinutes=timeToMin(p.scheduled_time);
  if(scheduledMinutes<240||scheduledMinutes>1200){
    msg("Scheduled time must be between 4:00 AM and 8:00 PM.","error");return
  }
  if(p.origin.toLowerCase()===p.destination.toLowerCase()&&!intermediate.some(([stop])=>String(stop||"").trim()&&!String(stop).startsWith("__"))){
    msg("Origination and destination must be different.","error");return
  }

  if(!window.TransfersAccess.can("view_board")){
    if(E.edit.value){msg("Vendor accounts can only add new transfers.","error");return}
    if(E.save.disabled)return;
    E.save.disabled=true;
    msg("Adding transfer…");
    try{
      const r=await sb.rpc("build_vendor_transfer",{p_data:p});
      if(r.error){msg("Could not add transfer: "+r.error.message,"error");return}
      E.boardDate.value=p.scheduled_date;
      reset();
      msg("Job added","ok");
      void loadVendorMoves(0);
    }catch(error){msg("Could not confirm the transfer. Contact an administrator before trying again.","error")}
    finally{E.save.disabled=false}
    return;
  }
  let id=E.edit.value,urgentFallback=false;
  if(live){
    let r;
    if(id){
      const updatePayload=changedTransferPayload({
        scheduled_date:p.scheduled_date,
        scheduled_time:p.scheduled_time,
        duration_minutes:p.duration_minutes,

        driver:p.driver,
        origin:p.origin,
        destination:p.destination,
        ...Object.fromEntries(stopFields.flatMap(({locationKey,typeKey})=>[
          [locationKey,p[locationKey]],[typeKey,p[typeKey]]
        ])),
        dock_number:p.dock_number,
        destination_dock_number:p.destination_dock_number,
        trailer_number:trailerPicker.value(),
        pallet_count:p.pallet_count,
        ...(window.PackingSlip?{packing_slip:p.packing_slip}:{}),
        job_number:p.job_number,
        order_status:p.order_status,
        urgent:p.urgent,
        updated_at:new Date().toISOString()
      });
      r=await sb.from("transfers").update(updatePayload).eq("id",id).select("*").single();
      if(r.error&&urgentColumnMissing(r.error)){
        urgentFallback=true;
        delete updatePayload.urgent;
        r=await sb.from("transfers").update(updatePayload).eq("id",id).select("*").single()
      }
    }else{
      const insertPayload={...p};
      r=await sb.from("transfers").insert(insertPayload).select("*").single();
      if(r.error&&urgentColumnMissing(r.error)){
        urgentFallback=true;
        delete insertPayload.urgent;
        r=await sb.from("transfers").insert(insertPayload).select("*").single()
      }
    }
    if(r.error){msg("Could not save transfer: "+r.error.message,"error");return}
    replaceItem(r.data)
  }else{
    if(id){
      let i=items.findIndex(x=>x.id===id);
      if(i>=0)items[i]={...items[i],...p}
    }else{
      items.push(normalize({...p,id:crypto.randomUUID?crypto.randomUUID():String(Date.now())}))
    }
    drivers=uniq([...drivers,p.driver]);
    locations=uniq([...locations,p.origin,p.destination]);
    saveLocal()
  }

  const changedDay=E.boardDate.value!==p.scheduled_date;
  E.boardDate.value=p.scheduled_date;
  renderOptions();
  reset();
  if(changedDay)await loadBoardSchedule();else renderBoard();
  if(urgentFallback)msg("Transfer saved. Run migration-v12.sql to enable the Urgent flag.","error");
  else msg(id?"Job edited":"Job added","ok")
}
async function remove(){if(!window.TransfersAccess.can("delete_load"))return;let id=E.edit.value;if(!id||!confirm("Delete this transfer load?"))return;if(live){let r=await sb.from("transfers").delete().eq("id",id);if(r.error){msg(r.error.message,"error");return}}items=items.filter(x=>x.id!==id);boxLinks.forget('job:'+id);if(!live)saveLocal();renderBoard();reset();msg("Job deleted","ok")}
function managedChange(kind,select){if(select.value==="__add_driver__")openOption("driver",select);else if(select.value==="__add_location__")openOption("location",select)}
function openOption(kind,select){if(!window.TransfersAccess.can(kind==="driver"?"driver_profiles":"locations")){select.value="";return}optionContext={kind,select};E.optionTitle.textContent=kind==="driver"?"Add a Driver":"Add a Location";E.optionLabel.firstChild.textContent=kind==="driver"?"Driver Name":"Building / Location Name";E.optionName.value="";optionMsg("");E.optionModal.classList.remove("hidden");setTimeout(()=>E.optionName.focus(),0)}
function closeOption(){if(optionContext?.select&&optionContext.select.value.startsWith("__"))optionContext.select.value="";optionContext=null;E.optionModal.classList.add("hidden");optionMsg("")}
async function addOption(ev){ev.preventDefault();if(!optionContext)return;const value=E.optionName.value.trim(),kind=optionContext.kind,list=kind==="driver"?drivers:locations;if(!value){optionMsg("Enter a name.","error");return}const existing=list.find(x=>x.toLowerCase()===value.toLowerCase());if(existing){renderOptions();optionContext.select.value=existing;syncDockOptions();closeOption();return}if(live){const table=kind==="driver"?"transfer_drivers":"transfer_locations",payload={name:value,created_by:user.id,created_by_name:name()};if(kind==="driver")payload.sort_order=drivers.length;const r=await sb.from(table).insert(payload).select("name").single();if(r.error){optionMsg("Could not add option: "+r.error.message,"error");return}}if(kind==="driver")drivers=orderedUniq([...drivers,value]);else locations=uniq([...locations,value]);if(!live)saveLocal();const target=optionContext.select;renderOptions();target.value=value;syncDockOptions();closeOption();renderBoard()}
const teamOnline=$("teamOnline"),teamOnlineToggle=$("teamOnlineToggle"),teamChatMenu=$("teamChatMenu");
let teamOnlineAccount=null;
function updateTeamOnlineLabel(){
 teamOnlineToggle.textContent=teamOnline.open?"Collapse":"Expand";
}
function setTeamOnlineAccount(id){
 if(teamOnlineAccount===id)return;
 teamOnlineAccount=id;
 teamOnline.open=false;
 if(id)try{teamOnline.open=localStorage.getItem("transfers-online-expanded:"+id)==="true"}catch{}
 updateTeamOnlineLabel();
}
teamOnline.addEventListener("toggle",updateTeamOnlineLabel);
teamOnlineToggle.addEventListener("click",()=>{
 teamOnline.open=!teamOnline.open;
 if(teamOnlineAccount)try{localStorage.setItem("transfers-online-expanded:"+teamOnlineAccount,String(teamOnline.open))}catch{}
 updateTeamOnlineLabel();
 teamChatMenu.open=false;
 teamChatMenu.querySelector("summary").focus();
});
let initializedSessionUser=null,sessionQueue=Promise.resolve();
function session(s){
 const next=sessionQueue.then(()=>applySession(s),()=>applySession(s));
 sessionQueue=next.catch(()=>{});return next;
}
const vendorMoves=$("vendorMoves");
const vendorPageSize=50;
let vendorOffset=0,vendorRead=0,vendorSaving=false;
function hideVendorMoves(){
 vendorRead++;
 vendorOffset=0;
 vendorMoves.classList.add("hidden");
 $("vendorMovesList").replaceChildren();
 $("vendorMovesStatus").textContent="";
 $("vendorMoveSaveStatus").textContent="";
}
async function loadVendorMoves(offset=vendorOffset){
 if(vendorSaving)return;
 if(!live||!user||window.TransfersAccess.role!=="Vendor"||document.hidden)return;
 const token=++vendorRead,account=user.id;
 vendorMoves.classList.remove("hidden");
 if(!$("vendorMovesList").childElementCount)$("vendorMovesStatus").textContent="Loading moves…";
 const {data,error}=await sb.rpc("get_vendor_moves",{p_offset:offset});
 if(token!==vendorRead||user?.id!==account||window.TransfersAccess.role!=="Vendor")return;
 if(error){$("vendorMovesStatus").textContent="Could not load your moves. Retrying shortly.";return;}
 vendorOffset=offset;
 $("vendorMovesList").innerHTML=data.slice(0,vendorPageSize).map(move=>{
  const route=(move.stops||[]).map(stop=>{
   const dock=stop.dock==null?"":" · Dock "+window.TransferDocks.label(stop.location,stop.dock);
   return (stop.type?stop.type+" ":"")+stop.location+dock;
  }).join(" → ");
  const etaTime=Date.parse(move.departure_eta);
  const eta=move.manual_eta?move.manual_eta.slice(0,5)+" CT":Number.isFinite(etaTime)?departureEtaFormat.format(etaTime):"";
  const status=move.order_status==="In Transit"?"En Route":move.order_status;
  const heading=[move.move_number!=null?"Move #"+move.move_number:"",status,eta?"ETA "+eta:""].filter(Boolean).join(" · ");
  const scheduled=[move.scheduled_date,move.scheduled_time?move.scheduled_time.slice(0,5)+" CT":""].filter(Boolean).join(" · ");
  const controls=move.vendor_can_update
   ? (move.order_status==="Planned"?["Loading","Loaded"]:["Loaded"]).map(next=>
    '<button type="button" data-vendor-move="'+esc(move.id)+'" data-expected="'+esc(move.order_status)
    +'" data-next="'+next+'" aria-label="Mark '+(move.move_number==null?"move":"move "+esc(move.move_number))+' '+next+'">Mark '+next+'</button>'
   ).join(" ")
   : "";
  const details=(heading?'<strong>'+esc(heading)+'</strong>':'')+(route?'<div>'+esc(route)+'</div>':'')
   +(scheduled?'<small>'+esc(scheduled)+'</small>':'')+(controls?'<div class="transfer-actions">'+controls+'</div>':'');
  return details?'<li class="panel" style="padding:10px">'+details+'</li>':'';
 }).join("");
 $("vendorMovesStatus").textContent=$("vendorMovesList").childElementCount?"":"No moves to show.";
 $("vendorMovesNewer").disabled=offset===0;
 $("vendorMovesOlder").disabled=data.length<=vendorPageSize;
}
$("vendorMovesList").addEventListener("click",async event=>{
 const button=event.target.closest("[data-vendor-move]");
 if(!button||vendorSaving||!user||window.TransfersAccess.role!=="Vendor")return;
 const account=user.id;
 const notice=$("vendorMoveSaveStatus");
 vendorSaving=true;
 vendorRead++;
 const buttons=[$("vendorMovesNewer"),$("vendorMovesOlder"),...$("vendorMovesList").querySelectorAll("button")];
 const previous=buttons.map(control=>control.disabled);
 buttons.forEach(control=>{control.disabled=true;});
 notice.textContent="Saving status…";
 try{
  const {error}=await sb.rpc("update_vendor_move_status",{
   p_id:button.dataset.vendorMove,p_expected:button.dataset.expected,p_status:button.dataset.next
  });
  if(user?.id===account&&window.TransfersAccess.role==="Vendor")
   notice.textContent=error?"Could not update this move. Its status may have changed or passed to dispatch.":"Move marked "+button.dataset.next+".";
 }catch{
  if(user?.id===account&&window.TransfersAccess.role==="Vendor")notice.textContent="Could not confirm the status update.";
 }finally{
  vendorSaving=false;
  buttons.forEach((control,index)=>{control.disabled=previous[index];});
  await loadVendorMoves();
 }
});
$("vendorMovesNewer").onclick=()=>loadVendorMoves(Math.max(0,vendorOffset-vendorPageSize));
$("vendorMovesOlder").onclick=()=>loadVendorMoves(vendorOffset+vendorPageSize);
if(live){
 setInterval(()=>loadVendorMoves(),30000);
 document.addEventListener("visibilitychange",()=>{if(!document.hidden)loadVendorMoves();});
}
async function applySession(s){await window.TransfersAccess.ready;if(await window.TransfersAccess.refresh(s)==="Driver")return;if(!s?.user||s.user.id!==user?.id||window.TransfersAccess.role!=="Vendor")hideVendorMoves();setTeamOnlineAccount(s?.user?.id||null);if(!s?.user){boardCatchup=null;boardScheduleDate="";initializedSessionUser=null;renderUsers([],true);boxLinks.reset();slotStatuses.reset();user=null;editorPresenceReady=false;if(presence){await sb.removeChannel(presence);presence=null;}if(dataChannel){await sb.removeChannel(dataChannel);dataChannel=null;}window.TransferEditors?.setLocal(null);window.TransferEditors?.sync([]);E.login.classList.remove("hidden");return}if(initializedSessionUser===s.user.id&&user?.id===s.user.id){user=s.user;return}if(user?.id!==s.user.id)renderUsers([],true);user=s.user;E.login.classList.add("hidden");E.signout.classList.remove("hidden");let r=await sb.from("profiles").select("display_name,bubble_color").eq("id",user.id).maybeSingle();profile=r.data||{display_name:user.email?.split("@")[0]||"User"};E.me.textContent=String(name()).split("@")[0];E.email.textContent=user.email||"";await loadData();if(window.TransfersAccess.role==="Vendor")void loadVendorMoves(0);if(!window.TransfersAccess.can("view_board")){initializedSessionUser=user.id;reset();return}await slotStatuses.refresh();await boxLinks.refresh();await subscribe();initializedSessionUser=user.id;
 const job=new URLSearchParams(location.search).get("job");
 if(job)await openTransferEditor(job,{reveal:true});
}

document.addEventListener("edit-load-latest",event=>{
 if(event.detail.table==="transfers"){
  event.detail.handled=true;
  for(const row of event.detail.rows)replaceItem(row);
  const id=E.edit.value;renderBoard();if(id)edit(id,true);
 }else if(event.detail.table==="transfer_slot_statuses"){
  event.detail.handled=true;
  slotStatuses.applyRows(event.detail.rows);
  const row=event.detail.rows.find(r=>String(r.id)===String(E.slotStatusTitle.dataset.statusId));
  if(row)openStatusEditor(row);
 }
});

const slotStatuses=window.createSlotStatuses({sb,grid:E.grid,getDate:()=>E.boardDate.value,getUser:()=>user,report:msg,start:GRID_START,end:GRID_END,getPx:()=>PX15,getLinks:()=>boxLinks,onSelectStatus:selectStatusEditor});
const boxLinks=window.createBoardLinks({sb,grid:E.grid,getDate:()=>E.boardDate.value,getUser:()=>user,getJobs:()=>items,getStatuses:()=>slotStatuses.rows(),report:msg,start:GRID_START,end:GRID_END,getPx:()=>PX15,applyMove:result=>{(result.jobs||[]).forEach(row=>{syncBoardActionForm(row);replaceItem(row)});slotStatuses.applyRows(result.statuses||[]);if(!live)saveLocal();renderBoard()}});
function transferInfoValues(){
  return {
    date:E.date?.value||"",
    time:E.time?.value||"",
    duration:E.duration?.value||"",
    driver:E.driver?.value||"",
    origin:E.origin?.value||"",
    destination:E.destination?.value||"",
    additional_stop:E.additionalStop?.value||"",
    additional_stop_2:E.additionalStop2?.value||"",
    additional_stop_3:$("additionalStop3")?.value||"",
    additional_stop_4:$("additionalStop4")?.value||"",
    stop_type:$("stopType")?.value||"",
    stop_type_2:$("stopType2")?.value||"",
    stop_type_3:$("stopType3")?.value||"",
    stop_type_4:$("stopType4")?.value||"",
    dock:E.dock?.value||"",
    destinationDock:E.destinationDock?.value||"",
    trailerNumber:trailerPicker.value(),
    pallet:E.pallet?.value||"",
    packing:JSON.stringify(window.PackingSlip?.value()??null),
    job:E.job?.value||"",
    status:E.status?.value||"",
    urgent:Boolean(E.urgent?.checked)
  };
}
function transferInfoChanged(){
  if(!E.edit.value||!transferInfoBaseline)return false;
  const current=transferInfoValues();
  return Object.keys(transferInfoBaseline).some(key=>current[key]!==transferInfoBaseline[key]);
}
function confirmDiscardTransferInfo(){
  return !transferInfoChanged()||confirm("You have unsaved changes to this Transfer Info. Discard the changes?");
}
function confirmDiscardStatusNotes(){
  return statusNotesBaseline===null||E.slotStatusNotes.value===statusNotesBaseline||confirm(window.SiteLanguage?.current==="es"?"Tienes notas sin guardar. ¿Descartar los cambios?":"You have unsaved status notes. Discard the changes?");
}
function confirmEditorTransition(){
  if(E.save.disabled||E.slotStatusSave?.disabled)return false;
  return confirmDiscardStatusNotes()&&confirmDiscardTransferInfo();
}
document.addEventListener("click",e=>{
  const statusOpen=E.slotStatusEditor&&!E.slotStatusEditor.classList.contains("hidden");
  if(!E.edit.value&&!statusOpen)return;
  const pointTarget=document.elementFromPoint?.(e.clientX,e.clientY);
  const lane=e.target.closest(".lane")||pointTarget?.closest(".lane");
  if(!lane)return;
  const occupied=e.target.closest(".card,.slot-status-block,.load-chain,.slot-resize-handle,.slot-status-delete,.drop-preview")||pointTarget?.closest(".card,.slot-status-block,.load-chain,.slot-resize-handle,.slot-status-delete,.drop-preview");
  if(occupied)return;
  if(statusOpen){if(E.slotStatusSave?.disabled)return;if(!confirmDiscardStatusNotes())return}
  else if(!confirmDiscardTransferInfo())return;
  reset();
},true);
E.slotStatusNotes?.addEventListener("keydown",async e=>{if(e.key!=="Enter"||e.shiftKey)return;e.preventDefault();if(E.slotStatusSave?.disabled)return;const saved=await saveStatusNotes();if(saved)closeStatusEditor()});
document.getElementById("vendorSignout")?.addEventListener("click",()=>sb.auth.signOut());
$("addPickup").onclick=()=>addTypedStop("Pickup");
$("addDrop").onclick=()=>addTypedStop("Drop");
stopFields.forEach(({location,remove},index)=>{
 location.onchange=()=>managedChange("location",location);
 remove.onclick=()=>{
  for(let i=index;i<additionalStopCount-1;i++){
   const current=stopFields[i],next=stopFields[i+1];
   current.type.value=next.type.value;
   renderStopLocations(current.location,current.type.value,next.location.value);
  }
  setAdditionalStop(additionalStopCount-1);
 };
});
E.form.querySelector(".route-row").addEventListener("change",()=>renderRouteDriverStatuses());
E.form.onsubmit=submit;E.del.onclick=remove;E.slotStatusSave.onclick=saveStatusNotes;E.slotStatusCancel.onclick=()=>{closeStatusEditor();publishEditorPresence()};E.slotStatusClose.onclick=()=>{closeStatusEditor();publishEditorPresence()};E.cancel.onclick=reset;E.driver.onchange=()=>managedChange("driver",E.driver);E.origin.onchange=()=>{managedChange("location",E.origin);syncDockSelect(E.dock,E.origin.value,"")};E.destination.onchange=()=>{managedChange("location",E.destination);syncDockSelect(E.destinationDock,E.destination.value,"")};E.optionForm.onsubmit=addOption;E.optionClose.onclick=closeOption;E.optionCancel.onclick=closeOption;E.optionModal.addEventListener("click",e=>{if(e.target===E.optionModal)closeOption()});
E.title.addEventListener("click",()=>{
 try{if(typeof E.boardDate.showPicker==="function"){E.boardDate.showPicker();return}}catch(_err){}
 E.boardDate.classList.add("date-fallback");E.boardDate.focus();
});
E.boardDate.addEventListener("change",()=>E.boardDate.classList.remove("date-fallback"));
function navigateBoardDay(date){
 window.TransferBoardInteraction?.cancel();
 E.boardDate.value=date;
 // Navigation cancels the current edit before initializing the new day's form.
 reset();
 if(live){
  boardScheduleDate=date;driverSchedule=[];driverDowntime=[];
  queueLiveLanes([],true);catchUpBoard();
 }else loadBoardSchedule();
}
$("prev").onclick=()=>navigateBoardDay(add(E.boardDate.value,-1));
$("next").onclick=()=>navigateBoardDay(add(E.boardDate.value,1));
$("today").onclick=()=>navigateBoardDay(today());
E.boardDate.onchange=()=>navigateBoardDay(E.boardDate.value);
E.signout.onclick=()=>sb?.auth.signOut();
document.addEventListener("pointerdown",unlockAudio,{once:true});
document.addEventListener("keydown",unlockAudio,{once:true});
updateScheduleClock();
setInterval(updateScheduleClock,1000);
setInterval(updateCurrentTimeLine,30000);
const recoveryButton=document.getElementById("forgotPassword");
recoveryButton.addEventListener("click",async()=>{
  const field=document.getElementById("loginEmail"),message=document.getElementById("loginMsg");
  message.textContent="";
  if(!field.reportValidity()){field.focus();return;}
  if(!sb){message.textContent="Password recovery is unavailable in demo mode.";return;}
  recoveryButton.disabled=true;
  message.textContent="Requesting password reset…";
  try{
    const {error}=await sb.auth.resetPasswordForEmail(field.value.trim(),{
      redirectTo:new URL("password.html",location.href).href
    });
    if(error)throw error;
    message.textContent="If an account exists for that email, you’ll receive a password reset link.";
  }catch{
    message.textContent="Could not request a password reset. Try again in a few minutes.";
  }finally{
    recoveryButton.disabled=false;
  }
});
const rememberPassword=$("rememberTransferPassword");
rememberPassword.onchange=()=>{
 E.loginPassword.autocomplete=rememberPassword.checked?"current-password":"off";
};
E.loginForm.onsubmit=async e=>{
 e.preventDefault();
 const submit=E.loginForm.querySelector('button[type="submit"]');
 if(submit.disabled)return;
 submit.disabled=true;
 E.loginMsg.textContent="Signing in…";
 let previous;
 try{
  previous=window.setTransfersSessionPersistence($("staySignedInTransfers").checked);
  const email=E.loginEmail.value.trim(),password=E.loginPassword.value;
  const {error}=await sb.auth.signInWithPassword({email,password});
  if(error){
   window.setTransfersSessionPersistence(previous);
   E.loginMsg.textContent=error.message;
   return;
  }
  E.loginMsg.textContent="";
  if(rememberPassword.checked&&window.PasswordCredential&&navigator.credentials?.store){
   try{void navigator.credentials.store(new window.PasswordCredential({id:email,password})).catch(()=>{});}catch{}
  }
  E.loginPassword.value="";
 }catch(error){
  if(previous!==undefined)window.setTransfersSessionPersistence(previous);
  E.loginMsg.textContent=error.message||"Could not sign in.";
 }finally{submit.disabled=false;}
};
(async()=>{E.boardDate.value=today();E.date.value=today();E.time.value="08:00";E.duration.value="60";if(!live){E.mode.hidden=false;user={id:"demo-user",email:"Local preview mode",user_metadata:{display_name:"Demo User"}};profile={display_name:"Demo User"};renderUsers([{display_name:"Demo User"}]);loadLocal();renderOptions();renderBoard();boxLinks.refresh();return}let s=await sb.auth.getSession();await session(s.data.session);sb.auth.onAuthStateChange((_e,s)=>{setTimeout(()=>{session(s).catch(error=>msg("Could not refresh session: "+error.message,"error"))},0)})})();
})();

/* Fit the sticky schedule panel below its current viewport position. */
(() => {
  const board = document.querySelector("main > .board");
  if (!board) return;
  let frame = 0;
  function fitPanel() {
    frame = 0;
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop || 0;
    const viewportHeight = viewport?.height || window.innerHeight;
    const top = Math.max(16, board.getBoundingClientRect().top - viewportTop);
    const height = Math.max(0, Math.floor(viewportHeight - top - 16));
    board.parentElement.style.setProperty("--transfers-panel-height", height + "px");
  }
  function scheduleFit() {
    if (!frame) frame = requestAnimationFrame(fitPanel);
  }
  window.addEventListener("scroll", scheduleFit, { passive: true });
  window.addEventListener("resize", scheduleFit, { passive: true });
  window.visualViewport?.addEventListener("resize", scheduleFit, { passive: true });
  window.visualViewport?.addEventListener("scroll", scheduleFit, { passive: true });
  const header = document.querySelector("body > header");
  if (header && typeof ResizeObserver !== "undefined") {
    new ResizeObserver(scheduleFit).observe(header);
  }
  fitPanel();
})();

