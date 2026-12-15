/* One shared link graph for job and status boxes. */
window.createBoardLinks=function({sb,grid,getDate,getUser,getJobs,getStatuses,applyMove,report,start,end,px,getPx=()=>px}){
 const storageKey='transfers-board-links-v1';let edges=[],busy=false,ready=!sb,loadToken=0,cancelDrag=null,pendingLink=null;
 const mins=t=>{const [h,m]=t.split(':').map(Number);return h*60+m};
 function nodes(){return [...getJobs().map(r=>({key:'job:'+r.id,kind:'job',id:r.id,driver:r.driver,date:r.scheduled_date,start:mins(r.scheduled_time),end:mins(r.scheduled_time)+r.duration_minutes,row:r})),...getStatuses().map(r=>({key:'status:'+r.id,kind:'status',id:r.id,driver:r.driver,date:r.scheduled_date,start:r.start_minutes,end:r.end_minutes,row:r}))]}
 function keysFor(key){const ids=new Set([key]);let changed=true;while(changed){changed=false;for(const e of edges){if(ids.has(e.source_key)||ids.has(e.target_key)){for(const k of [e.source_key,e.target_key])if(!ids.has(k)){ids.add(k);changed=true}}}}return ids}
 function group(key){const ids=keysFor(key);return nodes().filter(n=>ids.has(n.key))}
 function resizeFollowers(key,above=false){
  const all=nodes(),anchor=all.find(n=>n.key===key);if(!anchor)return [];
  // Traverse the complete component before classifying followers. Equal-start
  // boxes follow the bottom edge; upper boxes follow the top edge.
  return group(key).filter(n=>n.key!==key&&n.driver===anchor.driver&&n.date===anchor.date&&(above?n.start<anchor.start:n.start>=anchor.start));
 }
 function resizeBounds(key){
  const anchor=nodes().find(n=>n.key===key);if(!anchor)return {minStart:start,maxStart:end,minEnd:start,maxEnd:end};
  const below=resizeFollowers(key),above=resizeFollowers(key,true);
  return {minStart:Math.max(start,...above.map(n=>anchor.start+start-n.start)),maxStart:Math.min(end,...above.map(n=>anchor.start+end-n.end)),
   minEnd:Math.max(start,...below.map(n=>anchor.end+start-n.start)),maxEnd:Math.min(end,...below.map(n=>anchor.end+end-n.end))};
 }
 let resizePreview=[];
 function clearResizePreview(){for(const {el,top}of resizePreview)if(el.isConnected)el.style.top=top;resizePreview=[];window.TransferChainVisual?.renderLinks?.(grid,edges)}
 function previewResize(key,finish,begin){
  clearResizePreview();const anchor=nodes().find(n=>n.key===key);if(!anchor)return;
  const above=resizeFollowers(key,true),aboveIds=new Set(above.map(n=>n.key)),delta=finish-anchor.end,topDelta=(begin??anchor.start)-anchor.start;
  for(const n of [...above,...resizeFollowers(key)])for(const el of grid.querySelectorAll('[data-box-key],.slot-status-delete')){
   const match=el.dataset.boxKey===n.key||(n.kind==='status'&&el.dataset.statusId===n.id);
   if(match){resizePreview.push({el,top:el.style.top});el.style.top=(parseFloat(el.style.top)+(aboveIds.has(n.key)?topDelta:delta)/15*getPx())+'px'}
  }
  window.TransferChainVisual?.renderLinks?.(grid,edges);
 }
 async function resize(key,begin,finish){
  if(busy)return false;if(!ready){report('Links are still loading. Try again in a moment.','error');return false}
  const all=nodes(),anchor=all.find(n=>n.key===key);if(!anchor)return false;
  const followers=resizeFollowers(key),above=resizeFollowers(key,true),delta=finish-anchor.end,topDelta=begin-anchor.start;
  const changed=[{...anchor,start:begin,end:finish},...followers.map(n=>({...n,start:n.start+delta,end:n.end+delta})),...above.map(n=>({...n,start:n.start+topDelta,end:n.end+topDelta}))];
  if(changed.some(n=>n.start<start||n.end>end)){report('All linked boxes must fit within the board hours.','error');return false}
  const ids=new Set(changed.map(n=>n.key)),statuses=all.filter(n=>n.kind==='status'&&!ids.has(n.key)).concat(changed.filter(n=>n.kind==='status'));
  if(statuses.some((n,i)=>statuses.some((o,j)=>i<j&&n.driver===o.driver&&n.date===o.date&&n.start<o.end&&n.end>o.start&& (ids.has(n.key)||ids.has(o.key))))){report('A linked status would overlap another status.','error');return false}
  busy=true;
  try{let result;if(sb){const r=await sb.rpc('resize_board_link_group',{p_anchor:key,p_start:begin,p_end:finish,p_expected_start:anchor.start,p_expected_end:anchor.end});if(r.error)throw r.error;result=r.data}
   else{const jobs=[],statuses=[];for(const n of changed){const row={...n.row};if(n.kind==='job'){row.scheduled_time=String(Math.floor(n.start/60)).padStart(2,'0')+':'+String(n.start%60).padStart(2,'0');row.duration_minutes=n.end-n.start;row.updated_at=new Date().toISOString();jobs.push(row)}else{row.start_minutes=n.start;row.end_minutes=n.end;statuses.push(row)}}result={jobs,statuses}}
   clearResizePreview();applyMove(result);report('Box resized','ok');return true;
  }catch(e){report('Could not resize linked boxes: '+e.message,'error');return false}finally{busy=false}
 }
 function landing(key,raw){const all=nodes(),anchor=all.find(n=>n.key===key),members=group(key);if(!anchor)return raw;return Math.max(start-Math.min(...members.map(n=>n.start-anchor.start)),Math.min(end-Math.max(...members.map(n=>n.end-anchor.start)),raw))}
 function localEdges(){try{return JSON.parse(localStorage.getItem(storageKey)||'null')}catch{return null}}
 async function refresh({quiet=false}={}){
  const token=++loadToken;
  try{
   let next;
   if(sb){
    const r=await sb.from('board_box_links').select('id,source_key,target_key');
    if(r.error)throw r.error;
    if(token!==loadToken)return false;
    next=r.data||[];
    if(pendingLink&&!next.some(e=>e.source_key===pendingLink.source_key&&e.target_key===pendingLink.target_key))next.push(pendingLink);
   }else{
    next=localEdges()||getJobs().filter(r=>r.linked_next_id).map(r=>({source_key:'job:'+r.id,target_key:'job:'+r.linked_next_id}));
    localStorage.setItem(storageKey,JSON.stringify(next));
   }
   const existing=new Map(edges.map(edge=>[edge.source_key,edge.target_key]));
   const changed=!ready||next.length!==edges.length||next.some(edge=>existing.get(edge.source_key)!==edge.target_key);
   edges=next;ready=true;
   if(changed)render();
   return true;
  }catch(e){
   if(!quiet)report('Could not load box links: '+e.message,'error');
   return false;
  }
 }
 async function link(source,target){if(!window.TransfersAccess.can('link_boxes'))return;
  if(busy||!ready)return;busy=true;
  const previous=edges.slice();
  if(target){pendingLink={source_key:source,target_key:target};edges=[...edges,pendingLink];render()}
  try{if(sb){const r=await sb.rpc('set_board_box_link',{p_source:source,p_target:target});if(r.error)throw r.error}
   else{if(!target)edges=edges.filter(e=>e.source_key!==source);localStorage.setItem(storageKey,JSON.stringify(edges))}
   pendingLink=null;await refresh();report(target?'Boxes linked':'Box unlinked.','ok');
  }catch(e){pendingLink=null;edges=previous;render();report('Could not change link: '+e.message,'error')}finally{busy=false}
 }
 async function unlinkEdge(key){
  if(!window.TransfersAccess.can('link_boxes')||busy||!ready)return;
  const edge=edges.find(e=>e.source_key===key)||edges.find(e=>e.target_key===key);if(!edge)return;
  busy=true;
  try{
   if(sb){const r=await sb.rpc('unlink_board_box_connection',{p_source:edge.source_key,p_target:edge.target_key});if(r.error)throw r.error;}
   else{edges=edges.filter(e=>!(e.source_key===edge.source_key&&e.target_key===edge.target_key));localStorage.setItem(storageKey,JSON.stringify(edges));}
   await refresh();report('Boxes unlinked','ok');
  }catch(e){report('Could not unlink boxes: '+e.message,'error')}finally{busy=false}
 }
 function canLink(source,target){if(!ready||source===target||keysFor(source).has(target))return false;const all=nodes(),s=all.find(n=>n.key===source),t=all.find(n=>n.key===target);return !!(s&&t&&s.driver===t.driver&&s.date===t.date)}
 async function move(key,driver,minute){if(!window.TransfersAccess.can(key.startsWith('job:')?'move_load':'manage_status'))return;
  if(busy)return false;if(!ready){report('Links are still loading. Try again in a moment.','error');return false}
  const all=nodes(),anchor=all.find(n=>n.key===key),members=group(key),ids=keysFor(key);if(!anchor)return false;
  if(members.length!==ids.size){report('A linked box is on another day. Refresh or unlink this box before moving.','error');return false}
  const delta=minute-anchor.start;
  if(members.some(n=>n.start+delta<start||n.end+delta>end)){report('All linked boxes must fit within the board hours.','error');return false}
  if(members.some(n=>n.kind==='status'&&all.some(o=>o.kind==='status'&&!ids.has(o.key)&&o.driver===driver&&o.date===anchor.date&&n.start+delta<o.end&&n.end+delta>o.start))){report('A linked status would overlap another status.','error');return false}
  busy=true;
  try{let result;if(sb){const r=await sb.rpc('move_board_link_group',{p_anchor:key,p_driver:driver,p_start:minute});if(r.error)throw r.error;result=r.data}
   else{const jobs=[],statuses=[];for(const n of members){const row={...n.row,driver,scheduled_date:anchor.date};if(n.kind==='job'){row.scheduled_time=String(Math.floor((n.start+delta)/60)).padStart(2,'0')+':'+String((n.start+delta)%60).padStart(2,'0');jobs.push(row)}else{row.start_minutes=n.start+delta;row.end_minutes=n.end+delta;statuses.push(row)}}result={jobs,statuses}}
   applyMove(result);report(members.length>1?'Linked boxes moved.':'Box moved.','ok');return true;
  }catch(e){report('Could not move boxes: '+e.message,'error');return false}finally{busy=false}
 }
 let previewFrame=null,pendingPreview=null,previewState=null;
 function clearPreview(lane=null){
  // A late leave event from the previous lane must not erase the new target.
  if(lane&&(pendingPreview?.lane||previewState?.lane)!==lane)return;
  if(previewFrame!==null)cancelAnimationFrame(previewFrame);
  previewFrame=null;pendingPreview=null;
  if(previewState){for(const {el} of previewState.boxes)el.remove();previewState.lane?.classList.remove('dragover')}
  previewState=null;
  grid.querySelectorAll('.linked-box-dragging').forEach(n=>n.classList.remove('linked-box-dragging'));
 }
 function paintPreview(){
  previewFrame=null;const target=pendingPreview;pendingPreview=null;
  if(!target||!target.lane.isConnected)return;
  const {key,lane}=target;
  // Resolve pointer geometry only once per frame, for the newest pointer sample.
  const minute=typeof target.minute==='function'?target.minute():target.minute;
  if(!previewState||previewState.key!==key){
   clearPreview();
   const ids=keysFor(key),members=nodes().filter(n=>ids.has(n.key)),anchor=members.find(n=>n.key===key);if(!anchor)return;
   const boxes=members.map(n=>{
    const el=document.createElement('div');el.className='linked-box-preview';
    el.style.height=((n.end-n.start)/15*getPx())+'px';
    el.textContent=n.kind==='status'?(n.row.status==='Custom'?(String(n.row.custom_title||'').trim()||'Custom'):n.row.status):(members.length>1?'Linked Load':('Move '+(n.row.move_number??'')));
    return {node:n,el};
   });
   for(const el of grid.querySelectorAll('[data-box-key]'))if(ids.has(el.dataset.boxKey))el.classList.add('linked-box-dragging');
   previewState={key,anchor,boxes,lane:null};
  }
  if(previewState.lane!==lane){
   previewState.lane?.classList.remove('dragover');
   for(const {el} of previewState.boxes)lane.append(el);
   previewState.lane=lane;lane.classList.add('dragover');
  }
  const delta=minute-previewState.anchor.start;
  for(const {node,el} of previewState.boxes)el.style.top=((node.start+delta-start)/15*getPx())+'px';
 }
 function preview(key,lane,minute){
  // This is one replaceable target, never a queue of positions or saved moves.
  pendingPreview={key,lane,minute};
  if(previewFrame===null)previewFrame=requestAnimationFrame(paintPreview);
 }
 function centerChainHandle(box,handle){
  const lane=box.closest('.lane');if(!lane)return;
  handle.style.left=(lane.clientWidth/2-box.offsetLeft-box.clientLeft)+'px';
 }
 function attach(box,key){
  box.dataset.boxKey=key;let handle=box.querySelector('.load-chain');if(handle){centerChainHandle(box,handle);return;}
  handle=document.createElement('button');handle.type='button';handle.className='load-chain';handle.draggable=false;
  handle.innerHTML='<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>';
  centerChainHandle(box,handle);
  let suppressClick=0;
  handle.addEventListener('click',e=>{e.stopPropagation();if(Date.now()<suppressClick||busy)return;unlinkEdge(key)});
  handle.addEventListener('dragstart',e=>{e.preventDefault();e.stopPropagation()});
  handle.addEventListener('pointerdown',e=>{
   if(e.button!==0)return;e.preventDefault();e.stopPropagation();if(busy||!ready||!getUser())return;
   cancelDrag?.();window.TransferBoardInteraction?.begin("chain-drag",()=>cancelDrag?.());const pointer=e.pointerId,x=e.clientX,y=e.clientY;let dragging=false,target=null;
   handle.setPointerCapture(pointer);
   const find=ev=>{const el=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('[data-box-key]');return el&&canLink(key,el.dataset.boxKey)?el:null};
   const update=ev=>{if(ev.pointerId!==pointer)return;if(!dragging&&Math.hypot(ev.clientX-x,ev.clientY-y)<5)return;if(!dragging){dragging=true;window.TransferChainVisual?.start?.(handle);handle.classList.add('link-dragging')}suppressClick=Date.now()+500;target?.classList.remove('link-target');target=find(ev);target?.classList.add('link-target');window.TransferChainVisual?.move?.(ev.clientX,ev.clientY,target)};
   const cleanup=()=>{handle.removeEventListener('pointermove',update);handle.removeEventListener('pointerup',up);handle.removeEventListener('pointercancel',cancel);handle.removeEventListener('lostpointercapture',cancel);window.removeEventListener('blur',cancel);document.removeEventListener('keydown',escape);if(handle.hasPointerCapture(pointer))handle.releasePointerCapture(pointer);target?.classList.remove('link-target');handle.classList.remove('link-dragging');cancelDrag=null;window.TransferBoardInteraction?.end("chain-drag");window.TransferChainVisual?.stop?.()};
   const up=ev=>{if(ev.pointerId!==pointer)return;ev.preventDefault();ev.stopPropagation();const destination=dragging?find(ev):null;cleanup();if(dragging){suppressClick=Date.now()+500;if(destination)link(key,destination.dataset.boxKey)}};
   const cancel=()=>{if(dragging)suppressClick=Date.now()+500;cleanup()};const escape=ev=>{if(ev.key==='Escape')cancel()};cancelDrag=cancel;
   handle.addEventListener('pointermove',update);handle.addEventListener('pointerup',up);handle.addEventListener('pointercancel',cancel);handle.addEventListener('lostpointercapture',cancel);window.addEventListener('blur',cancel);document.addEventListener('keydown',escape);
  });box.append(handle);
 }
 let visualRetry=false;
 function ensureChainVisual(){
  if(window.TransferChainVisual||visualRetry)return;visualRetry=true;
  const script=document.createElement('script');script.src=new URL('chain-visual.js?v=20261110-linked-only',document.baseURI).href;script.onload=()=>render();script.onerror=()=>console.warn('Chain artwork could not load; board operations remain available.');document.head.append(script);
 }
 function render(){if(window.TransferBoardInteraction?.defer("links",render))return;ensureChainVisual();cancelDrag?.();for(const box of grid.querySelectorAll('.card,.slot-status-block')){const key=box.classList.contains('card')?'job:'+box.dataset.id:'status:'+box.dataset.statusId;attach(box,key);const h=box.querySelector('.load-chain'),linked=edges.some(e=>e.source_key===key||e.target_key===key);h.classList.toggle('is-linked',linked);h.setAttribute('aria-pressed',String(linked));h.title=linked?'Click to remove this chain connection; drag to link a box above or below':'Drag to link a box above or below';h.setAttribute('aria-label',h.title)}window.TransferChainVisual?.renderLinks?.(grid,edges)}
 return {refresh,render,group,landing,move,resize,resizeBounds,previewResize,clearResizePreview,preview,clearPreview,forget(key){edges=edges.filter(e=>e.source_key!==key&&e.target_key!==key);if(!sb)localStorage.setItem(storageKey,JSON.stringify(edges));else refresh();render()},reset(){cancelDrag?.();loadToken++;edges=[];ready=!sb;clearPreview();clearResizePreview();render()}};
};


