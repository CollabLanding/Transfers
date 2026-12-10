(()=>{
 const $=id=>document.getElementById(id),modal=$("packingSlip"),list=$("packingLines"),error=$("packingError");
 let saved=null,legacy=0,locationAddresses=[];
 const addressClient=window.supabase&&window.TRANSFERS_CONFIG?.supabaseUrl?window.supabase.createClient(window.TRANSFERS_CONFIG.supabaseUrl,window.TRANSFERS_CONFIG.supabaseAnonKey):null;
 const copy=v=>JSON.parse(JSON.stringify(v));
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const palletLabel=count=>count+(count===1?" pallet":" pallets");
 const total=lines=>lines.reduce((sum,line)=>sum+Number(line.pallets||0),0);
 const partNotes=lines=>lines.flatMap(line=>(line.parts||[]).map(part=>part.un||part.number)).filter(Boolean).join(" | ");
 const routeFields=["origin","additionalStop","additionalStop2","additionalStop3","additionalStop4","destination"];
 const routeLocation=id=>{
  const name=$(id)?.value?.trim()||"";
  return name.startsWith("__")?"":name;
 };
 const route=()=>routeFields.map(routeLocation).filter(Boolean).join(" → ");
 function legForStop(stop){
  const types=["Pickup",$("stopType")?.value||"",$("stopType2")?.value||"",$("stopType3")?.value||"",$("stopType4")?.value||"","Drop"];
  const points=routeFields.map((id,index)=>({name:routeLocation(id),type:types[index],index})).filter(point=>point.name);
  const index=points.findIndex(point=>point.index===stop);
  if(index<0)return {from:"",to:""};
  const current=points[index],next=points[index+1];
  if(!points.every(point=>point.type))return {from:current.name,to:next?.name||""};
  if(!next||(current.type==="Drop"&&next.type==="Pickup"))return {from:"",to:""};
  const from=points.slice(0,index+1).findLast(point=>point.type==="Pickup");
  const to=points.slice(index+1).find(point=>point.type==="Drop");
  return {from:from?.name||"",to:to?.name||""};
 }
 function updateButton(){const n=saved?.length?total(saved):legacy;$("pallet").value=String(n);$("packingTotal").textContent=palletLabel(n)}
 window.PackingSlip={load(lines,count=0){saved=Array.isArray(lines)&&lines.length?copy(lines):null;legacy=Number(count)||0;updateButton()},value:()=>saved?copy(saved):null};
 const printFooter="<footer class=\"packing-slip-footer\">\n <div class=\"packing-declared\"><div>Note: Where the rate is dependent on value, shippers are required to state specifically in writing the agreed or declared value of the property. The agreed or declared value of the property is hereby specifically stated by the shipper to be not exceeding: $ <span class=\"packing-blank packing-value\"></span></div><div>Per: <span class=\"packing-blank\"></span></div></div>\n <div class=\"packing-signatures\">\n  <div><div class=\"packing-sign-row\"><span>SHIPPER:</span><span class=\"packing-blank\"></span></div><div class=\"packing-sign-row\"><span>PER:</span><span class=\"packing-blank\"></span></div><div class=\"packing-sign-row\"><span>EMERGENCY RESPONSE TELEPHONE NUMBER:</span><span class=\"packing-blank\"></span></div></div>\n  <div><div class=\"packing-sign-row\"><span>CARRIER:</span><span class=\"packing-blank\"></span></div><div class=\"packing-sign-row\"><span>PER:</span><span class=\"packing-blank\"></span></div><div class=\"packing-sign-row\"><span>DATE:</span><span class=\"packing-blank\"></span></div></div>\n </div>\n <div class=\"packing-hazmat\">* Mark with “X” to designate Hazardous Material as defined in Title 49 of the Code of Federal Regulations. Monitored at all times the Hazardous Material is in transportation including storage incidental to transportation (1 72 604).</div>\n</footer>";

 function printFreightLines(lines){
  const rows=lines.flatMap(line=>line.parts.map((part,i)=>'<tr><td>'+(i===0?esc(line.pallets):'')+'</td><td><span class="freight-hm-box"></span></td><td>'+esc(part.number)+(part.pieces!=null?' — '+esc(part.pieces)+' pieces per pallet':'')+(i===0&&line.notes?'<br>'+esc(line.notes):'')+'</td><td></td><td></td><td></td></tr>'));
  while(rows.length<14)rows.push('<tr class="freight-empty"><td></td><td><span class="freight-hm-box"></span></td><td></td><td></td><td></td><td></td></tr>');
  return '<div class="packing-freight-layout"><table class="packing-freight-table"><colgroup><col style="width:8%"><col style="width:6%"><col style="width:50%"><col style="width:12%"><col style="width:14%"><col style="width:10%"></colgroup><thead><tr><th>No.<br>Pallets</th><th>*<br>HM</th><th>Description of Articles, Special Marks and Exceptions</th><th>UN<br>Number</th><th>Weight<br>(* Sub. to correction)</th><th>Class or Rate</th></tr></thead><tbody>'+rows.join('')+'</tbody><tfoot><tr><td>'+total(lines)+'</td><td></td><td colspan="4">Total pallets</td></tr></tfoot></table><aside class="packing-freight-terms"><p>Subject to Section 7 of conditions of applicable bill of lading, if this shipment is to be delivered to the consignee without recourse on the consignor, the consignor shall sign the following statement.</p><p>The carrier shall not make delivery of this shipment without payment of freight and all other lawful charges.</p><div class="freight-signature-line"></div><small>(Signature of Consignor)</small><p>FREIGHT PREPAID, except when box below is checked.</p><p><span class="freight-check"></span> Check box if charges are to be collect</p><div>Received $<span class="freight-write-line"></span></div><p>To apply in prepayment of the charges on the property described hereon.</p><div class="freight-signature-line"></div><small>Agent or Cashier</small><p class="freight-cod"><strong>COD Amt: $</strong><span class="freight-write-line"></span></p><strong>COD Remit to Address:</strong><div class="freight-address-lines"></div></aside></div>';
 }


 function printBolHeader({from,to},route){
  return '<header class="bol-header"><div class="bol-title">STRAIGHT BILL OF LADING – ORIGINAL – NOT NEGOTIABLE</div><div class="bol-received"><span>RECEIVED, subject to the classifications and tariffs in effect on the date of issue of this Original Bill of Lading.</span><strong>DATE:</strong><span class="bol-field bol-date">'+esc($("date").value)+'</span></div><div class="bol-carrier"><strong>AT:</strong><span class="bol-field">'+esc(from)+'</span><strong>Name of Carrier:</strong><span class="bol-field"></span></div><p class="bol-contract">The property described below, in apparent good order, except as noted (contents and condition of contents of packages unknown), marked, consigned, and destined as indicated below, which said carrier (the word carrier being understood throughout this contract as meaning any person or corporation in possession of the property under the contract) agrees to carry to its usual place of delivery at said destination, if on its route, otherwise to deliver to another carrier on the route to said destination. It is mutually agreed, as to each carrier of all or any of said property over all or any portion of said route to destination, and as to each party at any time interested in all or any of said property, that every service to be performed hereunder shall be subject to all the terms and conditions of the Uniform Domestic Straight Bill of Lading set forth (1) in the Uniform Freight Classification in effect on the date hereof, if this is a rail, or a rail-water shipment, or (2) in the applicable motor carrier classification or tariff if this is a motor carrier shipment. Shipper hereby certifies that he is familiar with all the terms and conditions of the said bill of lading, including those on the back thereof, set forth in the classification or tariff which governs the transportation of this shipment, and the said terms and conditions are hereby agreed to by the shipper and accepted for himself and his assigns.</p><div class="bol-addresses"><div class="bol-address"><div><strong>Consigned to:</strong><span class="bol-field">'+esc(to)+'</span></div><div><span>Street</span><span class="bol-field"></span></div><div><span>Destination</span><span class="bol-field"></span></div></div><div class="bol-address"><div><strong>From:</strong><span class="bol-field">'+esc(from)+'</span></div><div><span>Street</span><span class="bol-field"></span></div><div><span>Origin</span><span class="bol-field"></span></div></div></div><div class="bol-reference-row"><strong>Shippers Number:</strong><span class="bol-field"></span><strong>Customer Order #:</strong><span class="bol-field"></span><strong>ATC Booking #:</strong><span class="bol-field"></span></div><div class="bol-instructions"><strong>Special Instructions:</strong><span class="bol-field">'+esc($("job").value)+'</span></div><div class="bol-route"><strong>Route via:</strong><span class="bol-field">'+esc(route)+'</span></div></header>';
 }


 function valueInput(className,value,label,extra=""){
  return '<input class="'+className+'" aria-label="'+esc(label)+'" value="'+esc(value)+'" '+extra+'>';
 }
 function lineDescription(line){
  return (line.parts||[]).map(part=>part.description??(part.number+(part.pieces!=null?" — "+part.pieces+" pieces per pallet":""))).join("\n")+(line.notes?"\n"+line.notes:"");
 }
 function addLine(line={},table){
  const group=document.createElement("tbody");group.className="packing-line";
  const description=lineDescription(line);
  group.dataset.original=JSON.stringify(line);group.dataset.description=description;
  const part=line.parts?.[0]||{};
  group.innerHTML='<tr class="packing-part"><td>'+valueInput("packing-count",line.pallets||"","Number of pallets",'type="number" min="1" max="999" step="1"')+'</td>'+
   '<td><input type="checkbox" class="packing-hm" aria-label="Hazardous material" '+(line.parts?.some(p=>p.hm)?'checked':'')+'></td>'+
   '<td><textarea class="packing-number" aria-label="Description of Articles, Special Marks and Exceptions" maxlength="2000" rows="1">'+esc(description)+'</textarea></td>'+
   '<td>'+valueInput("packing-un",part.un,"UN Number",'maxlength="80"')+'</td>'+
   '<td>'+valueInput("packing-weight",part.weight,"Weight",'maxlength="80"')+'</td>'+
   '<td>'+valueInput("packing-rate",part.rate,"Class or Rate",'maxlength="80"')+'</td></tr>';
  table.insertBefore(group,table.querySelector("tfoot"));
 }
 const bolFields=section=>[...section.querySelectorAll("[data-bol-field]")];
 function readBol(section){
  return Object.fromEntries(bolFields(section).map(el=>[el.dataset.bolField,el.type==="checkbox"?el.checked:el.textContent.trim()]));
 }
 function prepareFields(section,values){
  const paper=section.querySelector(".bol-paper");
  paper.querySelectorAll(".bol-field,.packing-blank,.freight-signature-line,.freight-write-line,.freight-address-lines,.freight-check").forEach((original,i)=>{
   const key="f"+i;
   if(original.classList.contains("freight-check")){
    const check=document.createElement("input");check.type="checkbox";check.className="freight-check";check.dataset.bolField=key;check.setAttribute("aria-label","Freight charges collect");check.checked=Boolean(values?.[key]);original.replaceWith(check);
   }else{
    original.dataset.bolField=key;original.contentEditable="plaintext-only";original.setAttribute("role","textbox");
    original.setAttribute("aria-label",original.previousElementSibling?.textContent?.trim()||"BOL field "+(i+1));
    if(values&&Object.hasOwn(values,key))original.textContent=String(values[key]??"");
   }
  });
  section.dataset.baseline=JSON.stringify(readBol(section));
 }
 function defaultPalletCounts(){
  for(const group of list.querySelectorAll(".packing-line")){
   const description=group.querySelector(".packing-number").value.trim(),count=group.querySelector(".packing-count");
   if(description&&!count.value){count.value="1";count.dataset.autoPallet="true"}
   else if(!description&&count.dataset.autoPallet==="true"&&count.value==="1"){count.value="";delete count.dataset.autoPallet}
  }
 }
 function packingRowHasProduct(group){return [...group.querySelectorAll(".packing-number,.packing-un")].some(input=>input.value.trim())}
 function refresh(){
  defaultPalletCounts();
  let sum=0;
  for(const section of list.querySelectorAll(".packing-stop")){
   let n=0;
   for(const group of section.querySelectorAll(".packing-line")){
    if(packingRowHasProduct(group))n+=Number(group.querySelector(".packing-count")?.value)||0;
   }
   sum+=n;if(section.querySelector(".packing-stop-total"))section.querySelector(".packing-stop-total").textContent=palletLabel(n);
   section.querySelector(".bol-total").textContent=String(n);
  }
  $("packingDraftTotal").textContent="Total: "+palletLabel(sum||(!saved?legacy:0));error.textContent="";
 }
 function read(){
  defaultPalletCounts();
  const lines=[];
  for(const section of list.querySelectorAll(".packing-stop")){
   const stop=Number(section.dataset.stop),bol=readBol(section),stopLines=[];
   if(Object.values(bol).some(value=>typeof value==="string"&&value.length>2000))throw Error("Keep each BOL field under 2,000 characters.");
   for(const group of section.querySelectorAll(".packing-line")){
    const description=group.querySelector(".packing-number").value.trim();
    const count=group.querySelector(".packing-count"),hm=group.querySelector(".packing-hm").checked;
    const un=group.querySelector(".packing-un").value.trim(),weight=group.querySelector(".packing-weight").value.trim(),rate=group.querySelector(".packing-rate").value.trim();
    if(!description&&!count.value&&!hm&&!un&&!weight&&!rate)continue;
    if(!description&&!un)throw Error("Enter a description or part number for each filled BOL row.");
    if(!count.value||!count.checkValidity())throw Error("Enter 1 to 999 pallets for each filled BOL row.");
    const original=JSON.parse(group.dataset.original),unchanged=description===group.dataset.description;
    const parts=unchanged&&original.parts?.length?copy(original.parts):[{number:description.slice(0,120),pieces:null,description}];
    Object.assign(parts[0],{hm,un,weight,rate,...(un?{number:un}:{})});
    stopLines.push({pallets:Number(count.value),parts,notes:unchanged?(original.notes||""):"",stop});
   }
   if(stopLines.length){stopLines[0].bol=bol;lines.push(...stopLines)}
   else if(section.dataset.hasBol==="true"||JSON.stringify(bol)!==section.dataset.baseline){
    if(legacy&&!saved)throw Error("Add the existing pallets to the freight rows before saving BOL details.");
    lines.push({pallets:0,parts:[],notes:"",stop,bol});
   }
  }
  if(lines.length>100)throw Error("Use no more than 100 pallet lines across all stops.");
  if(total(lines)>999)throw Error("The packing slips cannot exceed 999 pallets.");
  return lines;
 }

 function applySheetPalletCounts(rows,warnings){
  for(const row of rows){
   if(row.pallets!=null)continue;
   if(/\d[\d,]*\s*[-–]\s*\d[\d,]*\s*sheets?\b/i.test(row.description||''))throw Error('Confirm the exact sheet quantity for '+row.un+' before importing.');
   const total=String(row.description||'').match(/(?:=|total\s*[:=]?)\s*([\d,]+)\s*sheets?\b/i);
   const quantities=[...String(row.description||'').matchAll(/\b(\d[\d,]*)\s*sheets?\b/gi)].map(m=>Number(m[1].replace(/,/g,'')));
   const unique=[...new Set(quantities)];
   if(!unique.length)continue;
   if(!total&&unique.length>1)throw Error('More than one sheet quantity was found for '+row.un+'. Confirm its total sheets before importing.');
   const sheets=total?Number(total[1].replace(/,/g,'')):unique[0],pallets=Math.ceil(sheets/2000);
   if(!Number.isSafeInteger(sheets)||sheets<1||pallets>999)throw Error('Sheet quantity for '+row.un+' must calculate to 1–999 pallets.');
   row.pallets=pallets;
  }
 }
 function pastedProductDescription(value){
  // Remove high-confidence request clauses, not individual words that might
  // also be product names (for example, Send N Seal envelopes).
  const request=/\b(?:(?:so|then)\s+)?(?:(?:can|could|would|will)\s+you\b|(?:you\s+can\s+)?(?:send|ship|deliver|bring|get)\s+(?:me|us)\b|(?:i|we)\s+(?:(?:will|still|also)\s+)?(?:need|want|would\s+like)\b|please\s+(?:send|ship|deliver|bring|provide|load|add)\b|let\s+(?:me|us)\s+know\b|actually\s+(?:make|send|ship|change)\b|(?:make\s+that|correction\s*:)\b|thank\s+you\b|thanks\b)/i;
  const lines=[];
  for(const raw of String(value||'').split(/\r?\n/)){
   let line=raw.trim(),match=request.exec(line);
   if(match)line=line.slice(0,match.index);
   line=line.replace(/^[\s,;:|–—]+|[\s,;:|–—.!?]+$/g,'').replace(/(?:\s+(?:and|so|of|for))+\s*$/i,'').trim();
   if(line&&!/^(?:hello|hi|good\s+(?:morning|afternoon|evening)|please|send|ship|deliver)[!.\s]*$/i.test(line))lines.push(line);
  }
  return lines.join('\n');
 }
 function parseConversationLoad(text){
  if(!/\b(?:hello|please|good morning|can you|send|sending|work number|part number|from number|thank|need|actually|instead|correction)\b/i.test(text))return null;
  const part='(?=[A-Z0-9-]*\\d)[A-Z0-9]+(?:-[A-Z0-9]+)+';
  const amount='(\\d[\\d,]*(?:\\.\\d+)?)\\s*(pallets?|skids?|sheets?)\\b';
  const bridge='(?:\\s+(?:of|from|for|work|job|part|number|no\\.?|paper|the|#|:)){0,10}\\s*';
  const before=new RegExp('\\b'+amount+bridge+'('+part+')\\b','gi');
  const after=new RegExp('\\b('+part+')\\b(?:\\s|[:,|]|\\b(?:is|are|needs?|requires?|qty|quantity|with)\\b){1,40}'+amount,'gi');
  const matches=[];
  for(const m of text.matchAll(before))matches.push({index:m.index,un:m[3],quantity:m[1],unit:m[2]});
  for(const m of text.matchAll(after))matches.push({index:m.index,un:m[1],quantity:m[2],unit:m[3]});
  if(!matches.length)return null;
  const warnings=[],byPart=new Map();
  for(const match of matches.sort((a,b)=>a.index-b.index)){
   const key=match.un.toUpperCase(),quantity=Number(match.quantity.replace(/,/g,'')),unit=/^sheet/i.test(match.unit)?'sheets':'pallets';
   if(!Number.isSafeInteger(quantity)||quantity<1||(unit==='pallets'&&quantity>999))throw Error('Enter a valid whole-number quantity for '+match.un+'.');
   let entry=byPart.get(key);if(!entry){entry={un:match.un,description:'',quantities:{}};byPart.set(key,entry);}
   const previous=entry.quantities[unit];
   if(previous!=null&&previous!==quantity){
    const context=text.slice(Math.max(0,match.index-65),match.index);
    if(!/\b(?:actually|instead|correction|change|make that|update)\b/i.test(context))throw Error('Different '+unit+' quantities were found for '+match.un+'. Confirm the intended quantity before importing.');
    warnings.push('Used the corrected quantity for '+match.un);
   }
   entry.quantities[unit]=quantity;
   if(unit==='pallets')entry.pallets=quantity;else entry.description=quantity.toLocaleString('en-US')+' sheets';
  }
  // Keep referenced parts without a clear quantity visible for manual review.
  for(const m of text.matchAll(new RegExp('\\b('+part+')\\b','gi'))){
   if(/^\d{4}-\d{2}-\d{2}$/.test(m[1])||/^\d{3}-\d{3}-\d{4}$/.test(m[1]))continue;
   if(!byPart.has(m[1].toUpperCase())){byPart.set(m[1].toUpperCase(),{un:m[1],description:'',quantities:{}});warnings.push('Confirm quantity for '+m[1]);}
  }
  // Keep actual product wording beside a part even when its quantity came
  // from a request sentence. Never turn the request itself into a description.
  const references=[...text.matchAll(new RegExp('\\b('+part+')\\b','gi'))];
  for(const [index,reference] of references.entries()){
   const entry=byPart.get(reference[1].toUpperCase());if(!entry)continue;
   const tail=text.slice(reference.index+reference[0].length,references[index+1]?.index??text.length).split(/\r?\n/)[0];
   const description=pastedProductDescription(tail.replace(new RegExp('\\b'+amount,'gi'),'').replace(/\s+and\s*$/i,''));
   if(description&&!/^(?:and|from|is|are|needs?|requires?|qty|quantity|with|of|for|[\s:|,])+$/i.test(description))entry.productDescription=description;
  }
  const rows=[...byPart.values()].map(({quantities,productDescription,...row})=>({...row,description:[productDescription,row.description].filter(Boolean).join('\n')}));
  if(rows.length>100)throw Error('Import no more than 100 rows at a time.');
  applySheetPalletCounts(rows,warnings);
  return {rows,warnings};
 }
 function parsePastedLoad(text){
  if(text.length>20000)throw Error("Import no more than 20,000 characters at a time.");
  if([...text.matchAll(/^(?:\d+(?:st|nd|rd|th)?\s+load|load\s*#?\s*\d+)\s*:?$/gim)].length>1)throw Error("Paste one load at a time into its matching stop.");
  const conversation=parseConversationLoad(text);if(conversation)return conversation;
  const rows=[],warnings=[];let current=null,headings=0,pendingPallets=null,tableCounts=false;
  const checkedCount=value=>{
   const count=Number(value.replace(/,/g,""));
   if(!Number.isInteger(count)||count<1||count>999)throw Error("Pallet/skid counts must be whole numbers from 1 to 999.");
   return count;
  };
  const flush=()=>{if(current){rows.push(current);current=null}};
  const attach=(row,count)=>{
   if(count==null)return;
   if(row.pallets!=null&&row.pallets!==count)throw Error("More than one pallet/skid count was found for "+row.un+". Review that row before importing.");
   row.pallets=count;
  };
  for(let raw of text.replace(/\s+and\s+(?=\d[\d,]*(?:\.\d+)?\s*(?:pallets?|skids?)\b)/gi,"\n").split(/\r?\n/)){
   let line=raw.trim();if(!line||/^\++$/.test(line))continue;
   if(/^(?:\d+(?:st|nd|rd|th)?\s+load|load\s*#?\s*\d+)\s*:?$/i.test(line)){
    headings++;if(headings>1)throw Error("Paste one load at a time into its matching stop.");continue;
   }
   if(/^(?:no\.\s*)?pallets\b.*(?:description|\bHM\b)/i.test(line)){
    tableCounts=true;
    continue;
   }
   if(tableCounts){
    const freight=line.match(/^(\d{1,3})\s+([A-Z0-9]+(?:-[A-Z0-9]+)+)(?=\s|$)(.*)$/i);
    if(freight)line=freight[2]+freight[3]+" "+freight[1]+" pallets";
   }
   let pallets=null;
   line=line.replace(/\b(\d[\d,]*(?:\.\d+)?)\s*(?:pallets?|skids?)\b|\b(?:pallets?|skids?)\b\s*[:=#]?\s*(\d[\d,]*(?:\.\d+)?)\b/gi,(_match,after,before)=>{
    const count=checkedCount(after||before);
    if(pallets!=null&&pallets!==count)throw Error("Conflicting pallet/skid counts were found on one line.");
    pallets=count;return "";
   }).replace(/^[\s,;:|+–—-]+|[\s,;:|+–—-]+$/g,"").trim();
   if(pallets!=null)line=line.replace(/^of\s+(?=[A-Z0-9]+(?:-[A-Z0-9]+)+\b)/i,"").replace(/\s+and\s*$/i,"").trim();
   if(!line){
    if(current)attach(current,pallets);
    else if(pallets!=null){if(pendingPallets!=null&&pendingPallets!==pallets)throw Error("Conflicting pallet/skid counts before a part number.");pendingPallets=pallets}
    continue;
   }
   const fill=line.match(/^fill\s+(?:remaining\s+space\s+)?with\s+([A-Z0-9]+(?:-[A-Z0-9]+)+)\s*$/i);
   if(fill){flush();const row={un:fill[1],description:"Fill remaining space"};attach(row,pendingPallets);attach(row,pallets);pendingPallets=null;rows.push(row);continue}
   if(current&&/^[\d,.]+(?:\s*[-–]\s*[\d,.]+)?\s+(?:sheets?|pieces?|pcs|units?|cases?)$/i.test(line)){
    current.description+=(current.description?"\n":"")+line;attach(current,pallets);continue;
   }
   const part=line.match(/^([A-Z0-9]+(?:-[A-Z0-9]+)+)(?:\s*[:|,\t]\s*|\s+)?(.*)$/i);
   if(part){flush();current={un:part[1],description:pastedProductDescription(part[2])};attach(current,pendingPallets);attach(current,pallets);pendingPallets=null;continue}
   if(current){const description=pastedProductDescription(line);if(description)current.description+=(current.description?"\n":"")+description;attach(current,pallets)}
   else{warnings.push(raw.trim());if(pallets!=null)pendingPallets=pallets}
  }
  flush();
  if(pendingPallets!=null)warnings.push(palletLabel(pendingPallets)+" without a part number");
  if(!rows.length)throw Error("No part numbers were found. Paste part numbers with their quantities below or beside them.");
  if(rows.length>100)throw Error("Import no more than 100 rows at a time.");
  for(const row of rows)if(row.un.length>80||row.description.length>2000)throw Error("A pasted row is too long for the BOL.");
  applySheetPalletCounts(rows,warnings);
  return {rows,warnings};
 }
 const rowHasData=group=>[...group.querySelectorAll("input,textarea")].some(input=>input.type==="checkbox"?input.checked:Boolean(input.value.trim()));
 function addLoadImporter(section,table,head,accountId){
  const toggle=document.createElement("button");toggle.type="button";toggle.textContent="Paste Data";
  const upload=document.createElement("button");upload.type="button";upload.textContent="Upload File";
  const fileInput=document.createElement("input");
  fileInput.type="file";fileInput.hidden=true;fileInput.tabIndex=-1;
  fileInput.accept=".pdf,.png,.jpg,.jpeg,.webp,.bmp,.txt,.tsv";
  upload.onclick=()=>fileInput.click();
  const panel=document.createElement("div");panel.className="bol-import-panel";panel.hidden=true;
  panel.innerHTML='<label>Paste load details<textarea class="bol-import-source" rows="7" maxlength="20000" placeholder="Paste here"></textarea></label><div class="bol-import-actions"><button type="button" class="bol-import-preview">Preview Rows</button><label>Import mode<select class="bol-import-mode"><option value="append">Add to existing rows</option><option value="replace">Replace rows</option></select></label><button type="button" class="bol-import-apply" disabled>Use These Rows</button><button type="button" class="bol-import-cancel">Cancel</button></div><p class="bol-import-message" role="status"></p><div class="bol-import-results"></div>';
  let parsed=null,readVersion=0;
  const source=panel.querySelector(".bol-import-source"),message=panel.querySelector(".bol-import-message"),results=panel.querySelector(".bol-import-results"),applyButton=panel.querySelector(".bol-import-apply");
  const previewButton=panel.querySelector(".bol-import-preview");
  const settings=window.TransferPageSettings;
  const heightSetting="packingPasteHeight";
  function openImport(){
   const height=settings?.get(heightSetting,accountId)??150;
   source.style.height=height+"px";
   panel.hidden=false;
  }
  if(accountId&&settings){
   new MutationObserver(()=>{
    const height=Math.round(parseFloat(source.style.height));
    if(height!==settings.get(heightSetting,accountId))settings.set(heightSetting,accountId,height);
   }).observe(source,{attributes:true,attributeFilter:["style"]});
  }

  const resetPreview=()=>{parsed=null;applyButton.disabled=true;results.replaceChildren();message.textContent=""};
  function cancelRead(){
   readVersion++;source.disabled=false;previewButton.disabled=false;panel.hidden=true;
  }
  toggle.onclick=()=>{
   if(!panel.hidden){cancelRead();return;}
   openImport();source.focus();
  };
  panel.querySelector(".bol-import-cancel").onclick=cancelRead;
  source.addEventListener("input",resetPreview);
  previewButton.onclick=()=>{
   try{
    parsed=parsePastedLoad(source.value);
    results.innerHTML='<table><thead><tr><th>UN Number / Part number</th><th>Description</th><th>No. Pallets</th></tr></thead><tbody>'+parsed.rows.map(row=>'<tr><td>'+esc(row.un)+'</td><td>'+esc(row.description).replace(/\n/g,"<br>")+'</td><td>'+esc(row.pallets??"Enter count")+'</td></tr>').join("")+'</tbody></table>';
    message.textContent=parsed.rows.length+" rows found. Sheets use 2,000 per pallet, rounded up. Pallet/skid counts are preserved; counts remain editable."+(parsed.warnings.length?" Unmatched text: "+parsed.warnings.join(" | "):"");
    applyButton.disabled=false;
   }catch(e){parsed=null;applyButton.disabled=true;results.replaceChildren();message.textContent=e.message}
  };
  fileInput.onchange=async()=>{
   const file=fileInput.files[0];fileInput.value="";
   if(!file)return;
   const version=++readVersion;
   const isCurrent=()=>version===readVersion&&section.isConnected&&modal.open&&!panel.hidden;
   openImport();
   resetPreview();
   source.value="";source.disabled=true;previewButton.disabled=true;
   message.textContent="Reading "+file.name+"…";
   try{
    const text=await window.PackingFileReader.read(file,progress=>{if(isCurrent())message.textContent=progress},isCurrent);
    if(!isCurrent())return;
    if(!text.trim())throw Error("No text was found in this file.");
    source.value=text;
    previewButton.onclick();
   }catch(error){if(isCurrent())message.textContent="Could not import "+file.name+": "+error.message;}
   finally{if(version===readVersion){source.disabled=false;previewButton.disabled=false;}}
  };
  applyButton.onclick=()=>{
   if(!parsed)return;
   const groups=[...table.querySelectorAll(".packing-line")],replace=panel.querySelector(".bol-import-mode").value==="replace";
   const existing=groups.filter(rowHasData),newRows=parsed.rows;
   const otherFilled=[...list.querySelectorAll(".packing-line")].filter(group=>!table.contains(group)&&rowHasData(group)).length;
   if(otherFilled+(replace?0:existing.length)+newRows.length>100){message.textContent="Use no more than 100 filled BOL rows across all stops.";return}
   if(replace&&existing.length&&!confirm("Replace the line items for this stop? Header and signature fields will be kept."))return;
   for(const group of groups)if(replace||!rowHasData(group))group.remove();
   for(const row of newRows)addLine({pallets:row.pallets??0,parts:[{number:row.un,un:row.un,description:row.description,pieces:null}]},table);
   while(table.querySelectorAll(".packing-line").length<14)addLine({},table);
   if(table.querySelectorAll(".packing-line").length<100)addLine({},table);
   panel.hidden=true;refresh();
   const inputs=table.querySelectorAll(".packing-count");inputs[replace?0:existing.length]?.focus();
  };
  head.append(toggle,upload,fileInput);section.insertBefore(panel,section.querySelector(".bol-paper"));
 }

 function populateAddresses(section,{from,to}){
  const key=name=>String(name||"").trim().toLowerCase();
  const at=section.querySelector(".bol-carrier .bol-field");
  if(at&&from)at.textContent=from;
  section.querySelectorAll(".bol-address").forEach((block,index)=>{
   const name=index===0?to:from;
   if(!name)return;
   const [heading,street,city]=[...block.children].map(row=>row.querySelector(".bol-field"));
   if(key(heading.textContent)!==key(name)){
    street.textContent="";
    city.textContent="";
   }
   heading.textContent=name;
   const location=locationAddresses.find(row=>key(row.name)===key(name));
   if(!location)return;
   if(!street.textContent.trim())street.textContent=location.address||"";
   if(!city.textContent.trim())city.textContent=[location.city,location.state].filter(Boolean).join(", ");
  });
  section.dataset.baseline=JSON.stringify(readBol(section));
 }
 $("openPackingSlip").onclick=async()=>{
  const button=$("openPackingSlip");if(button.disabled)return;button.disabled=true;
  let addressError="",accountId=null;
  try{
   if(addressClient){
    const [result,session]=await Promise.all([
     addressClient.from("transfer_locations").select("name,address,city,state"),
     addressClient.auth.getSession().catch(()=>null)
    ]);
    accountId=session?.data?.session?.user?.id??null;
    if(result.error){locationAddresses=[];addressError="Location addresses could not load. You can enter them in the BOL."}
    else locationAddresses=result.data||[];
   }
  }catch(e){locationAddresses=[];addressError="Location addresses could not load. You can enter them in the BOL."}
  finally{button.disabled=false}
  list.replaceChildren();
  for(let stop=0;stop<routeFields.length-1;stop++){
   const existing=saved?.filter(line=>(line.stop||0)===stop)||[];
   const leg=legForStop(stop);
   if(stop&&!existing.length&&(!leg.from||!leg.to))continue;
   const section=document.createElement("section");section.className="packing-stop";section.dataset.stop=String(stop);
   const head=document.createElement("div");head.className="packing-line-head";
   if(leg.from&&leg.to){
    const title=document.createElement("h3");title.textContent=leg.from+" → "+leg.to;head.append(title);
   }
   const print=document.createElement("button");print.type="button";print.textContent="Print / Save PDF";print.onclick=()=>printSlip(stop);

   const paper=document.createElement("div");paper.className="bol-paper";
   paper.innerHTML=printBolHeader(leg,route())+printFreightLines([])+printFooter;
   const table=paper.querySelector(".packing-freight-table");table.querySelector("tbody").remove();
   table.querySelector("tfoot td").className="bol-total";
   section.append(head,paper);list.append(section);
   const form=existing.find(line=>line.bol)?.bol;
   section.dataset.hasBol=String(Boolean(form));prepareFields(section,form);populateAddresses(section,leg);
   const content=existing.filter(line=>line.parts?.length);
   for(const line of content)addLine(line,table);
   while(table.querySelectorAll(".packing-line").length<14)addLine({},table);
   addLoadImporter(section,table,head,accountId);
   const actions=document.createElement("div");actions.className="bol-form-actions";
   const clear=document.createElement("button");clear.type="button";clear.textContent="Clear Form";
   clear.onclick=()=>{
    table.querySelectorAll(".packing-line").forEach(group=>group.remove());
    for(let i=0;i<14;i++)addLine({},table);
    refresh();resizeDescriptions();
   };
   actions.append(clear,print);section.append(actions);

  }
  refresh();modal.showModal();resizeDescriptions();if(addressError)error.textContent=addressError;
 };
 function apply(lines){
  const previous=partNotes(saved||[]),notes=$("job"),next=partNotes(lines);
  if(next||(previous&&notes.value===previous)){notes.value=next;notes.dispatchEvent(new Event("input",{bubbles:true}))}
  if(!lines.length&&saved)legacy=0;saved=lines.length?copy(lines):null;updateButton();
 }
 function finish(saveTransfer=false){
  try{apply(read());modal.close();if(saveTransfer&&$("editId").value)$("form").requestSubmit($("save"))}catch(e){error.textContent=e.message}
 }
 $("packingDone").onclick=()=>finish(true);$("packingDoneTop").onclick=()=>finish(true);$("packingClose").onclick=()=>finish();
 $("packingCancel").onclick=()=>modal.close();modal.addEventListener("cancel",e=>{e.preventDefault();finish()});
 function resizeDescription(field){
  field.style.setProperty("height","0px","important");field.style.setProperty("height",Math.max(20,field.scrollHeight)+"px","important");
 }
 function resizeDescriptions(){for(const field of list.querySelectorAll("textarea.packing-number"))resizeDescription(field)}
 window.addEventListener("resize",()=>{if(modal.open)resizeDescriptions()});
 list.addEventListener("input",event=>{
  if(event.target.matches(".packing-count"))delete event.target.dataset.autoPallet;
  if(event.target.matches("textarea.packing-number"))resizeDescription(event.target);
  const table=event.target.closest(".packing-freight-table");
  if(table&&event.target.closest(".packing-line")===table.querySelector(".packing-line:last-of-type")){
   if(table.querySelectorAll(".packing-line").length<100)addLine({},table);
  }else if(table){
   const groups=[...table.querySelectorAll(".packing-line")];
   if(event.target.closest(".packing-line")===groups.at(-1)&&groups.length<100)addLine({},table);
  }
  refresh();
 });
 function printSlip(stop){
  try{
   const lines=read(),selected=lines.filter(line=>(line.stop||0)===stop);
   if(!selected.length)throw Error("Fill in the BOL before printing.");
   apply(lines);
   const original=[...list.querySelectorAll(".packing-stop")].find(section=>Number(section.dataset.stop)===stop).querySelector(".bol-paper");
   const paper=original.cloneNode(true);
   paper.querySelector(".bol-pad")?.remove();
   for(const group of paper.querySelectorAll(".packing-line")){
    if(!packingRowHasProduct(group)){group.remove();continue}

   }
   const table=paper.querySelector(".packing-freight-table");
   const blanks=document.createElement("tbody");
   for(let i=paper.querySelectorAll(".packing-part").length;i<14;i++){const row=document.createElement("tr");row.className="freight-empty";row.innerHTML="<td></td><td></td><td></td><td></td><td></td><td></td>";blanks.append(row)}
   table.insertBefore(blanks,table.querySelector("tfoot"));
   paper.querySelectorAll(".bol-editor-control").forEach(el=>el.remove());
   for(const input of paper.querySelectorAll("input,textarea")){
    const span=document.createElement("span");span.className="bol-printed-value";span.textContent=input.type==="checkbox"?(input.checked?"X":""):input.value;input.replaceWith(span);
   }
   paper.querySelectorAll("[contenteditable]").forEach(el=>{el.removeAttribute("contenteditable");el.removeAttribute("role")});
   // Blank freight entry rows and empty line-note labels are editing aids.

   $("packingPrintSheet").replaceChildren(...paper.childNodes);
   document.body.classList.add("printing-packing-slip");
   try{window.print()}finally{document.body.classList.remove("printing-packing-slip")}
  }catch(e){error.textContent=e.message}
 }
 updateButton();
})();

