/* Carrier invoice review. Recognition and file contents stay in the browser. */
(()=>{
'use strict';
const norm=s=>String(s||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
function dates(text){
 const out=[];const rx=/\b(?:(\d{4})[-/](\d{1,2})[-/](\d{1,2})|(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4}))\b/g;let m;
 while((m=rx.exec(text))){let y=+(m[1]||m[6]),mo=+(m[2]||m[4]),d=+(m[3]||m[5]);if(y<100)y+=2000;const dt=new Date(Date.UTC(y,mo-1,d));if(y>=2000&&y<=2100&&dt.getUTCFullYear()===y&&dt.getUTCMonth()===mo-1&&dt.getUTCDate()===d)out.push({date:`${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`,index:m.index,length:m[0].length});}
 return out;
}
function matchDriver(text,drivers){
 const par=String(text).match(/\(([^)]+)\)/);const query=norm(par?par[1]:text);const has=(q,n)=>n&&(' '+q+' ').includes(' '+n+' ');
 const exact=drivers.filter(d=>[d.name,d.full_name].some(n=>norm(n)===query));if(exact.length===1)return exact[0].name;
 const candidates=drivers.filter(d=>[d.name,d.full_name].some(n=>has(query,norm(n))||has(query,norm(n).split(' ')[0])));
 return candidates.length===1?candidates[0].name:'';
}
function invoiceWork(text){
 const yard=/\byard\b|\bterminal truck\b/i.test(text);
 const shuttle=/\btransportation\b|\bshuttle transfers?\b/i.test(text);
 return yard===shuttle?'':yard?'Terminal Truck':'Shuttle Transfers';
}
const chargeFormatter=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
function chargeCents(value){
 const text=String(value??'').trim().replace(/^\((.*)\)$/,'-$1').replace(/\$|,|\s/g,'');
 if(!/^-?\d+(?:\.\d{1,2})?$/.test(text))return null;
 const [whole,fraction='']=text.replace(/^-/,'').split('.');
 const cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
 return Number.isSafeInteger(cents)?(text.startsWith('-')?-cents:cents):null;
}
function trailingCharge(text){
 const match=String(text).match(/(?:^|[\s:])(-?\$?\s*(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}|\(\$?\s*(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}\))(?:\s+USD)?\s*$/i);
 return match?chargeCents(match[1]):null;
}
function invoiceCharge(text){
 const lines=String(text).split(/\r?\n/);
 for(const label of [/^(?:(?:grand|invoice|estimated)\s+total|total(?:\s+amount)?)\s*(?=[:$\d(-]|$)/i,/\b(?:amount due|balance due|please pay this amount)\s*(?=[:$\d(-]|$)/i]){
  for(let i=lines.length-1;i>=0;i--){
   const line=lines[i].trim(),match=line.match(label);
   if(!match)continue;
   const remainder=line.slice(match.index+match[0].length).replace(/^:\s*/,'');
   const leading=remainder.match(/^(-?\$?\s*(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}|\(\$?\s*(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}\))(?=\s|$)/);
   const amount=leading?chargeCents(leading[1]):trailingCharge(remainder||lines[i+1]||'');
   if(amount!==null)return amount;
  }
 }
 return null;
}
const chargeInput=cents=>cents==null?'':(cents/100).toFixed(2);
const displayCharge=cents=>cents==null?'—':chargeFormatter.format(cents/100);
const serviceLabel=/\b(?:service|work|shift|delivery|pickup|billed)\s+date\b|\bbill of lading\b|\bworked the following hours\b|\bdaily (?:shuttle|yard)\b/i;
const administrativeDate=/\b(?:invoice|statement|estimate|billing)\s+date\b|\b(?:payment|balance|amount|date)\s+due\b|\bdue(?:\s+date)?\s*[:#]?\s*$/i;
const monthNames='January February March April May June July August September October November December'.split(' ');
function serviceDates(line){
 const numeric=dates(line);
 const named=/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th|%)?,?\s+(\d{4})\b/gi;
 for(const match of line.matchAll(named)){
  const month=monthNames.findIndex(name=>name.toLowerCase()===match[1].toLowerCase())+1;
  const [formatted]=dates(month+'/'+match[2]+'/'+match[3]);
  if(formatted)numeric.push({...formatted,index:match.index,length:match[0].length});
 }
 return numeric.sort((a,b)=>a.index-b.index);
}
function documentDriver(lines,drivers){
 const matches=new Map();
 function consider(line,weight){
  const driver=matchDriver(line,drivers);
  if(driver)matches.set(driver,Math.max(matches.get(driver)||0,weight));
 }
 for(const [index,line] of lines.entries()){
  const explicit=line.match(/\bdriver\s*(?:name\s*)?(?:[:#]\s*|\()\s*([A-Za-z][A-Za-z .'-]{1,70}?)(?=\)|\s{2,}|\s+(?:from|worked|tractor|trailer)\b|$)/i);
  if(explicit)consider(explicit[1],4);
  if(/\bdriver(?:\s+name)?\s*:?\s*$/i.test(line)&&lines[index+1])consider(lines[index+1],4);
  if(!/\b(?:consignee reference|bill of lading)\b/i.test(line))consider(line,serviceLabel.test(line)?2:1);
 }
 const ordered=[...matches].sort((a,b)=>b[1]-a[1]);
 return ordered.length&&ordered[0][1]!==ordered[1]?.[1]?ordered[0][0]:'';
}
const supportingInvoiceText=/\b(?:bill of lading|consignee reference|worked the following hours)\b/i;
const invoiceFooter=/^(?:(?:grand|invoice|page)\s+total|subtotal|total|balance due|amount due|please pay this amount)\b/i;
function billingRows(lines,drivers,roster){
 const items=[];
 for(const [index,line] of lines.entries()){
  if(invoiceFooter.test(line)||supportingInvoiceText.test(line))continue;
  const found=serviceDates(line);
  for(const [position,date] of found.entries()){
   const before=line.slice(position?found[position-1].index+found[position-1].length:0,date.index);
   const after=line.slice(date.index+date.length,found[position+1]?.index);
   if(administrativeDate.test(before)||invoiceFooter.test(after.trim()))continue;
   const rowText=line.slice(position===0?0:date.index,found[position+1]?.index).trim();
   const parts=[rowText];
   if(found.length===1&&(serviceLabel.test(rowText)||/^\s*(?:\d|January|February|March|April|May|June|July|August|September|October|November|December)/i.test(rowText))){
    for(const continuation of lines.slice(index+1,index+3)){
     if(serviceDates(continuation).length||invoiceFooter.test(continuation)||administrativeDate.test(continuation)
        ||supportingInvoiceText.test(continuation))break;
     const needsDriver=!documentDriver(parts,roster);
     const needsCharge=!parts.some(part=>trailingCharge(part)!==null);
     if(!needsDriver&&!needsCharge)break;
     if((needsDriver&&documentDriver([continuation],roster))||(needsCharge&&trailingCharge(continuation)!==null)
        ||(!parts.some(invoiceWork)&&invoiceWork(continuation)))parts.push(continuation);
    }
   }
   const knownDriver=documentDriver(parts,roster);
   const charges=parts.map(trailingCharge).filter(value=>value!==null);
   const charge=charges[0]??null;
   if(!knownDriver&&charge===null&&!parts.some(invoiceWork))continue;
   items.push({date:date.date,driver:documentDriver(parts,drivers),source:parts.join(' · ').slice(0,1500),
     charge:chargeInput(charge)});
  }
 }
 return items;
}
function parse(text,drivers,roster=drivers){
 const lines=String(text).split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
 if(!lines.length)return [];
 const items=billingRows(lines,drivers,roster);
 if(items.length)return items;
 const candidates=new Map();
 for(const [index,line] of lines.entries()){
  const found=serviceDates(line);
  if(!found.length)continue;
  const context=lines.slice(Math.max(0,index-1),index+3).join(' ');
  for(const [position,item] of found.entries()){
   const before=line.slice(position?found[position-1].index+found[position-1].length:0,item.index);
   const after=line.slice(item.index+item.length,found[position+1]?.index);
   if(administrativeDate.test(before)||/\bplease pay this amount\b/i.test(after))continue;
   const own=before+after;
   const score=serviceLabel.test(own)?4
    :serviceLabel.test(context)&&!administrativeDate.test(line)?2
    :invoiceWork(own)?2:1;
   if(score>(candidates.get(item.date)?.score||0))candidates.set(item.date,{date:item.date,score,line});
  }
 }
 const ranked=[...candidates.values()].sort((a,b)=>b.score-a.score);
 const best=ranked[0]?.score!==ranked[1]?.score?ranked[0]:null;
 const source=[...new Set([best?.line,...lines.filter(line=>serviceLabel.test(line)||invoiceWork(line))].filter(Boolean))]
  .join(' · ').slice(0,1500)||lines.slice(0,3).join(' · ').slice(0,1500);
 const lineCharges=[...new Set(lines.filter(line=>serviceLabel.test(line)||invoiceWork(line)).map(trailingCharge).filter(value=>value!==null))];
 return [{date:best?.date||'',driver:documentDriver(lines,drivers),source,wholeDocument:true,
  charge:chargeInput(invoiceCharge(text)??(lineCharges.length===1?lineCharges[0]:null))}];
}
const minutes=s=>{if(!s)return null;const [h,m]=s.split(':').map(Number);return h*60+m;};
function hours(shift,gaps){
 if(!shift)return {scheduled:0,down:0,billable:0};const start=minutes(shift.start_time),end=minutes(shift.end_time);if(start===null||end===null)return {scheduled:0,down:0,billable:0};const span=(end-start+1440)%1440,b=start+span;
 const ranges=gaps.map(g=>[Math.max(start,g.start_minute),Math.min(b,g.end_minute)]).filter(r=>r[1]>r[0]).sort((a,b)=>a[0]-b[0]);let last=start,down=0;for(const [a,z] of ranges){down+=Math.max(0,z-Math.max(a,last));last=Math.max(last,z);}return {scheduled:span/60,down:down/60,billable:(span-down)/60};
}
const dayKey = (driver, date) => JSON.stringify([driver, date]);
const scheduleColumns = 'driver_name,schedule_date,start_time,end_time';
function scheduledWork(shift,workDays,jobTypes){
 if(!hours(shift,[]).scheduled)return '';
 // Activity blocks describe portions of a shift. The assigned job type describes the shift.
 const type=jobTypes.get(shift.driver_name);
 if(type==='Terminal Truck')return 'Terminal Truck';
 if(type==='Shuttle'||type==='Shuttle Transfers')return 'Shuttle Transfers';
 return workDays.get(dayKey(shift.driver_name,shift.schedule_date))||'';
}
function uninvoicedDays(schedules,marks){
 const checked=new Set(marks.filter(mark=>mark.is_invoiced).map(mark=>dayKey(mark.driver_name,mark.schedule_date)));
 return schedules.filter(shift=>hours(shift,[]).scheduled>0&&!checked.has(dayKey(shift.driver_name,shift.schedule_date)));
}
function compare(rows,schedules,gaps,selected,start,end,workDays=new Map(),jobTypes=new Map()){
 const seen=new Map();rows.forEach(r=>{if(r.driver&&r.date)seen.set(r.driver+'|'+r.date,(seen.get(r.driver+'|'+r.date)||0)+1);});
 const billed=rows.map(r=>{const key=r.driver+'|'+r.date,s=schedules.find(x=>x.driver_name===r.driver&&x.schedule_date===r.date),h=hours(s,gaps.filter(x=>x.driver_name===r.driver&&x.schedule_date===r.date));let status='Verified',reason='Working shift found';
 if(!r.driver||!dates(r.date).length){status='Needs review';reason=!r.driver?'Driver not recognized':'Date not recognized';}
 else if(r.date<start||r.date>end){status='Needs review';reason='Outside selected date range';}
 else if(seen.get(key)>1){status='Needs review';reason='Duplicate driver/date charge';}
 else if(!h.billable){status='Unverified';reason=h.scheduled?'Entire shift is downtime':'No working shift recorded';}
 else if(h.down){status='Needs review';reason='Shift found; review downtime deduction';}
 const workType=scheduledWork(s,workDays,jobTypes);
 const chargedWork=invoiceWork(r.source);
 if(status==='Verified'&&chargedWork&&workType!==chargedWork){
  status='Needs review';
  reason='Invoice lists '+chargedWork+'. Scheduled work: '+(workType||'unknown');
 }
 return {...r,...h,workType,status,reason};});
 const missing=schedules.filter(s=>selected.includes(s.driver_name)&&s.schedule_date>=start&&s.schedule_date<=end&&!seen.has(s.driver_name+'|'+s.schedule_date)&&hours(s,[]).scheduled>0).map(s=>({...hours(s,gaps.filter(g=>g.driver_name===s.driver_name&&g.schedule_date===s.schedule_date)),date:s.schedule_date,driver:s.driver_name,workType:scheduledWork(s,workDays,jobTypes),status:'Not billed',reason:'Scheduled date missing from invoice',source:''}));
 return {billed,missing};
}
function invoiceNumber(text){
 const source=String(text).replace(/\u00a0/g,' ');
 // Prefer explicit number labels over a bare document heading.
 const patterns=[/\b(?:invoice|estimate)\s*(?:number|no\.?|num\.?|#|№)\s*[:#]?\s*([A-Z0-9][A-Z0-9._\/-]{0,119})/gi,/\b(?:invoice|estimate)(?:\s*:\s*|\s+)([A-Z0-9][A-Z0-9._\/-]{0,119})/gi];
 for(let i=0;i<patterns.length;i++)for(const match of source.matchAll(patterns[i])){
  const value=match[1].replace(/[.,:;]+$/,'');
  if(!/\d/.test(value))continue;
  if(i===1&&/^\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}$/.test(value))continue;
  return value;
 }
 return '';
}

const core={dates,parse,matchDriver,hours,compare,invoiceNumber,uninvoicedDays};if(typeof module!=='undefined'&&module.exports)module.exports=core;
if(typeof document==='undefined')return;
(async()=>{
 await window.TransfersAccess.ready;if(!window.TransfersAccess.can('driver_reports'))return;
 const $=id=>document.getElementById(id),button=$('invoicing');if(!button)return;
 const C=window.TRANSFERS_CONFIG||{};if(!C.supabaseUrl||!window.supabase)return;
 const sb=window.supabase.createClient(C.supabaseUrl,C.supabaseAnonKey);
 let drivers=[],rows=[],result=null,busy=false,revision=0,documents=[];
 const documentList=$('invoiceDocuments');
 const company=$('invoiceCompany'),companyForm=$('invoiceCompanyForm');
 const gps='GPS Logistics',mx='MX Solutions';
 const mxDrivers=new Set(['anthony wanguku','joseph makibia']);
 let companies=[];
 const isMx=d=>[d.name,d.full_name].some(name=>mxDrivers.has(norm(name)));
 const assignedNames=()=>new Set(companies.flatMap(item=>item.driver_names));
 function companyDrivers(){
  if(!company.value)return drivers;
  if(company.value===mx)return drivers.filter(isMx);
  const names=company.value===gps?assignedNames():new Set(companies.find(item=>item.name===company.value)?.driver_names||[]);
  return drivers.filter(d=>!isMx(d)&&(company.value===gps?!names.has(d.name):names.has(d.name)));
 }
 function renderCompanyOptions(){
  const previous=company.value;
  company.replaceChildren(new Option('All companies (optional)',''),...[gps,mx,...companies.map(item=>item.name)].map(name=>new Option(name,name)));
  if([...company.options].some(option=>option.value===previous))company.value=previous;
 }
 function renderDriverChecks(checkCompany=false){
  const checked=new Set([...$('invoiceDrivers').querySelectorAll('input:checked')].map(el=>el.value));
  $('invoiceDrivers').innerHTML=companyDrivers().map(d=>`<label><input type="checkbox" value="${escape(d.name)}" ${checkCompany||checked.has(d.name)?'checked':''}>${escape(d.name)}${d.is_active===false?' (Inactive)':''}</label>`).join('');
 }
 function changeCompany(){
  invalidate();
  const scoped=companyDrivers();
  const allowed=new Set(scoped.map(driver=>driver.name));
  for(const row of rows){
   if(row.autoDriver){
    const text=row.wholeDocument?(documents[row.documentIndex]?.parsedText||row.source):row.source.replace(/ · /g,'\n');
    row.driver=documentDriver(String(text).split(/\r?\n/).map(line=>line.trim()).filter(Boolean),scoped);
   }else if(row.driver&&!allowed.has(row.driver))row.driver='';
  }
  renderDriverChecks(Boolean(company.value));
  renderRows();
 }
 company.onchange=()=>{changeCompany();message('');};
 $('invoiceAddCompany').onclick=()=>{
  if(!companyForm.hidden){companyForm.hidden=true;return;}
  const assigned=assignedNames();
  $('invoiceCompanyDrivers').replaceChildren(...drivers.filter(d=>!isMx(d)&&!assigned.has(d.name)&&d.is_active!==false).map(d=>new Option(d.name,d.name)));
  companyForm.hidden=false;
  $('invoiceCompanyName').focus();
 };
 companyForm.onsubmit=async event=>{
  event.preventDefault();
  if(busy)return;
  const name=$('invoiceCompanyName').value.trim();
  if(!name||[gps,mx,...companies.map(item=>item.name)].some(value=>value.toLowerCase()===name.toLowerCase())){
   message('Enter a company name that is not already listed.');return;
  }
  const driver_names=[...$('invoiceCompanyDrivers').selectedOptions].map(option=>option.value);
  setBusy(true);
  try{
   const {data,error}=await sb.from('invoice_companies').insert({name,driver_names}).select('name,driver_names').single();
   if(error)throw error;
   companies.push(data);renderCompanyOptions();company.value=name;
   companyForm.reset();companyForm.hidden=true;changeCompany();
   message(name+' added.');
  }catch(error){message('Could not add company: '+error.message);}
  finally{setBusy(false);}
 };

 function renderDocuments(){
  documentList.innerHTML=documents.map((doc,index)=>`<section class="invoice-document">
   <strong>${escape(doc.file?.name||'Manual invoice')}</strong>
   <label>Invoice / Estimate number<input data-number="${index}" type="text" maxlength="120" autocomplete="off" value="${escape(doc.number)}"></label>
   <label>Invoice total ($)<input data-invoice-charge="${index}" type="number" step="0.01" value="${escape(doc.invoiceCharge)}"></label>
   <p role="status">${escape(doc.error||(doc.read?'Ready for review':doc.file?'Waiting to be read':''))}</p>
   <details><summary>Recognized text / Paste invoice text</summary>
    <textarea data-text="${index}" rows="5" aria-label="Invoice text for document ${index+1}">${escape(doc.text)}</textarea>
    <button type="button" data-parse="${index}">Read Text</button>
   </details>
   <button type="button" data-add="${index}">Add Billed Date</button>
  </section>`).join('');
 }
 function resetDocuments(files=[]){
  documents=(files.length?files:[null]).map(file=>({file,number:'',text:'',read:false,error:'',invoiceCharge:''}));
  $('invoiceFile').value='';
  for(const id of ['invoiceStart','invoiceEnd'])$(id).value='';
  $('invoiceDrivers').querySelectorAll('input').forEach(el=>el.checked=false);
  rows=[];
  invalidate();
  renderDocuments();
  renderRows();
 }

 $('invoiceChoose').onclick=()=>$('invoiceFile').click();
 $('invoiceFile').addEventListener('change',()=>{
  const files=[...$('invoiceFile').files];
  if(!files.length||busy)return;
  resetDocuments(files);
  message(`${files.length} ${files.length===1?'file':'files'} selected. Select Read Invoices to extract the batch.`);
 });
 documentList.oninput=event=>{
  const {number:index,text,invoiceCharge:chargeIndex}=event.target.dataset;
  if(chargeIndex!==undefined){documents[chargeIndex].invoiceCharge=event.target.value;renderChargeTotals();}
  if(text!==undefined)documents[text].text=event.target.value;
  if(index!==undefined){
   documents[index].number=event.target.value;
   invalidate();
   renderRows();
  }
 };
 documentList.onclick=event=>{
  const {parse:parseIndex,add}=event.target.dataset;
  if(parseIndex!==undefined){
   const text=event.target.closest('section').querySelector('textarea').value;
   if(!text.trim()){message('Enter invoice text first.');return;}
   acceptText(Number(parseIndex),text);
   refreshExtractedRows();
  }
  if(add!==undefined){
   rows.push({documentIndex:Number(add),date:'',driver:'',source:'Manual entry',charge:''});
   invalidate();
   renderRows();
  }
 };
 const message=s=>{$('invoiceMsg').textContent=s;};
 const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function invalidate(){revision++;result=null;$('invoiceResults').replaceChildren();$('invoiceExport').disabled=true;}
 function setBusy(v){
  busy=v;
  ['invoiceChoose','invoiceRead','invoiceUninvoiced','invoiceCheck','invoiceFile','invoiceStart','invoiceEnd','invoiceDone','invoiceReset','invoiceCancel','invoiceCompany','invoiceAddCompany','invoiceCompanyName','invoiceCompanyDrivers','invoiceSaveCompany'].forEach(id=>$(id).disabled=v);
  for(const id of ['invoiceRows','invoiceDrivers','invoiceDocuments','invoiceResults']){
   $(id).querySelectorAll('input,select,textarea,button').forEach(node=>node.disabled=v);
  }
 }
 function renderChargeTotals(){
  const totals=documents.map((doc,index)=>{
   const itemCharges=rows.filter(row=>row.documentIndex===index).map(row=>chargeCents(row.charge));
   const charged=itemCharges.filter(value=>value!==null);
   const invoiceTotal=chargeCents(doc.invoiceCharge);
   const total=invoiceTotal??(charged.length?charged.reduce((sum,value)=>sum+value,0):null);
   return {label:doc.number||doc.file?.name||'Manual invoice',total,
    basis:invoiceTotal!==null?'Invoice total':charged.length===itemCharges.length?'Line items':'Known line items',
    incomplete:invoiceTotal===null&&(!charged.length||charged.length!==itemCharges.length)};
  });
  const entered=totals.filter(item=>item.total!==null);
  const total=entered.length?entered.reduce((sum,item)=>sum+item.total,0):null;
  $('invoiceChargeTotals').innerHTML=totals.map(item=>`<div><span>${escape(item.label)}${item.total===null?'':` <small>(${item.basis})</small>`}</span><span>${displayCharge(item.total)}</span></div>`).join('')
   +`<div><strong>${totals.some(item=>item.incomplete)&&entered.length?'Total of known charges':'Total charges'}</strong><strong>${displayCharge(total)}</strong></div>`;
 }
 function renderRows(){
 $('invoiceRows').innerHTML=rows.map((r,i)=>`<tr><td>${escape(documents[r.documentIndex].number||"Missing")}<br><small>${escape(documents[r.documentIndex].file?.name||"")}</small></td><td><input type="date" aria-label="Billed date ${i+1}" data-row="${i}" data-field="date" value="${escape(r.date)}"></td><td><select aria-label="Driver ${i+1}" data-row="${i}" data-field="driver"><option value="">Select driver</option>${r.driver&&!companyDrivers().some(d=>d.name===r.driver)?`<option value="${escape(r.driver)}" selected>${escape(r.driver)} (outside company)</option>`:''}${companyDrivers().map(d=>`<option value="${escape(d.name)}" ${d.name===r.driver?'selected':''}>${escape(d.name)}${d.is_active===false?' (Inactive)':''}</option>`).join('')}</select></td><td class="invoice-source">${escape(r.source)}</td><td><input type="number" step="0.01" aria-label="Charge for row ${i+1}" data-row="${i}" data-field="charge" value="${escape(r.charge||'')}"></td><td><button type="button" data-remove="${i}" aria-label="Remove billed row ${i+1}">×</button></td></tr>`).join('');
 renderChargeTotals();
 }
 $('invoiceRows').onchange=e=>{const {row,field}=e.target.dataset;if(row!==undefined){rows[+row][field]=e.target.value;if(field==='driver')rows[+row].autoDriver=false;invalidate();if(field==='charge')renderChargeTotals();}};
 $('invoiceRows').onclick=e=>{const b=e.target.closest('[data-remove]');if(b){rows.splice(+b.dataset.remove,1);invalidate();renderRows();}};
 function acceptText(index,text){
  const doc=documents[index];
  doc.number=invoiceNumber(text)||doc.number;
  doc.text=text;
  doc.parsedText=text;
  doc.invoiceCharge=chargeInput(invoiceCharge(text));
  doc.read=true;
  doc.error='';
  rows=rows.filter(row=>row.documentIndex!==index).concat(parse(text,companyDrivers(),drivers).map(row=>({...row,documentIndex:index,autoDriver:true})));
 }
 function refreshExtractedRows(){
  rows.sort((a,b)=>a.documentIndex-b.documentIndex);
  invalidate();
  renderDocuments();
  renderRows();
  const ds=rows.map(r=>r.date).filter(Boolean).sort();
  $('invoiceStart').value=ds[0]||'';
  $('invoiceEnd').value=ds.at(-1)||'';
  const matched=new Set(rows.map(r=>r.driver).filter(Boolean));
  $('invoiceDrivers').querySelectorAll('input').forEach(el=>el.checked=Boolean(company.value)||matched.has(el.value));
  const failed=documents.filter(doc=>doc.error).length;
  message(`${rows.length} extracted rows. Review invoice numbers, drivers, and dates.`+(failed?` ${failed} ${failed===1?'file could':'files could'} not be read. See the file details above.`:''));
 }
 ['invoiceStart','invoiceEnd','invoiceDrivers'].forEach(id=>$(id).addEventListener('input',invalidate));
 resetDocuments();
 button.onclick=async()=>{
 $('invoiceModal').classList.remove('hidden');if(busy)return;message('Loading drivers…');
 try{
  const [roster,companyList]=await Promise.all([
   sb.from('transfer_drivers').select('name,full_name,is_active,job_type').neq('name','Planning').order('name'),
   sb.from('invoice_companies').select('name,driver_names').order('name')
  ]);
  if(roster.error)throw roster.error;
  drivers=roster.data||[];
  if(!companyList.error)companies=companyList.data||[];
  renderCompanyOptions();renderDriverChecks(Boolean(company.value));renderRows();
  if(companyList.error)message('Could not load added companies: '+companyList.error.message);
  else if(!documents.some(doc=>doc.file))message('Upload one or more invoices to begin.');
 }catch(error){message('Could not load drivers: '+error.message);}
 };
 function resetInvoiceReview(){
  company.value='';
  companyForm.reset();
  companyForm.hidden=true;
  resetDocuments();
  renderDriverChecks();
  message('Upload one or more invoices to begin.');
 }
 $('invoiceReset').onclick=()=>{
  if(busy)return;
  resetInvoiceReview();
  $('invoiceChoose').focus();
 };
 $('invoiceCancel').onclick=()=>{
  if(busy)return;
  resetInvoiceReview();
  close();
 };
 const close=()=>{if(!busy)$('invoiceModal').classList.add('hidden');};$('invoiceClose').onclick=close;$('invoiceDone').onclick=async()=>{
 if(busy)return;
 const approved=(result?.reviewRows||[]).filter(row=>row.reviewDecision==='Approve');
 if(!approved.length){message('Select Approve for the dates you want marked Invoiced, then select Save Approved Dates.');return;}
 if(approved.some(row=>!row.driver||!row.date||!row.scheduled)){
  message('An approved row has no matching scheduled shift. Correct the driver or date and rerun the check, or choose Hold or Reject.');
  return;
 }
 const token=revision;
 setBusy(true);
 message('Saving approved dates…');
 try{
  const marks=await markInvoiced(approved);
  if(token===revision){
   invalidate();
   $('invoiceModal').classList.add('hidden');
   window.dispatchEvent(new CustomEvent('invoice-marks-changed',{detail:marks}));
  }
 }catch(error){if(token===revision)message(error.message);}
 finally{setBusy(false);}
 };$('invoiceModal').addEventListener('click',e=>{if(e.target===$('invoiceModal'))close();});
 document.addEventListener('keydown',e=>{if(e.key==='Escape')close();});
 const scriptPromises=new Map();function script(url,test){if(test())return Promise.resolve();if(!scriptPromises.has(url)){scriptPromises.set(url,new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=url;s.onload=()=>test()?resolve():reject(new Error('Reader did not load'));s.onerror=()=>reject(new Error('Could not download the invoice reader. Check your connection and retry.'));document.head.append(s);}).catch(e=>{scriptPromises.delete(url);throw e;}));}return scriptPromises.get(url);}
 async function readerPdf(){if(!window.invoicePdf)window.invoicePdf=import('https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs').catch(e=>{window.invoicePdf=null;throw e;});const p=await window.invoicePdf;p.GlobalWorkerOptions.workerSrc='https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';return p;}
 function pageText(items){const lines=[];for(const item of items){if(!item.str?.trim())continue;const y=item.transform[5];let line=lines.find(l=>Math.abs(l.y-y)<3);if(!line){line={y,items:[]};lines.push(line);}line.items.push(item);}return lines.sort((a,b)=>b.y-a.y).map(l=>l.items.sort((a,b)=>a.transform[4]-b.transform[4]).map(i=>i.str).join(' ')).join('\n');}
 async function readDocument(file,token,progress){
 if(file.size>25*1024*1024)throw new Error('Choose a file smaller than 25 MB.');
 let worker=null,pdf=null;
 try{
 const ocr=async image=>{if(!worker){await script('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',()=>!!window.Tesseract);worker=await Tesseract.createWorker('eng',1,{logger:m=>{if(token===revision&&m.status)progress(m.status+(m.progress?' '+Math.round(m.progress*100)+'%':''));}});}return (await worker.recognize(image)).data.text;};
 let text='';if(file.type==='application/pdf'||/\.pdf$/i.test(file.name)){
 const lib=await readerPdf();pdf=await lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false}).promise;
 if(pdf.numPages>30)throw new Error('Please split invoices longer than 30 pages.');
 for(let n=1;n<=pdf.numPages;n++){if(token!==revision)return;progress(`page ${n} of ${pdf.numPages}`);const page=await pdf.getPage(n);let txt=pageText((await page.getTextContent()).items);
 const needsBodyOCR=!dates(txt).length||!parse(txt,companyDrivers(),drivers).some(r=>r.driver&&r.date);
 if(needsBodyOCR||(n===1&&!invoiceNumber(txt))){const v=page.getViewport({scale:2}),canvas=document.createElement('canvas');if(v.width*v.height>20000000)throw new Error('PDF page is too large. Upload a smaller copy.');canvas.width=v.width;canvas.height=v.height;await page.render({canvasContext:canvas.getContext('2d'),viewport:v}).promise;const scanned=await ocr(canvas);if(needsBodyOCR){const existingNumber=invoiceNumber(txt);txt=scanned;if(existingNumber&&!invoiceNumber(scanned))txt='Invoice #: '+existingNumber+'\n'+txt;}else{const number=invoiceNumber(scanned);if(number)txt='Invoice #: '+number+'\n'+txt;}canvas.width=canvas.height=0;}
 text+=txt+'\n';page.cleanup();}
 }else if(file.type.startsWith('image/'))text=await ocr(file);else throw new Error('Upload a PDF, PNG, JPEG, or WebP image.');
 if(!text.trim())throw new Error('No text was recognized. Try a clearer image or paste invoice text.');
 return text;
 }finally{
  if(worker)await worker.terminate().catch(()=>{});
  if(pdf)await pdf.destroy().catch(()=>{});
 }
 }
 $('invoiceRead').onclick=async()=>{
  if(busy)return;
  const pending=documents.map((doc,index)=>({doc,index})).filter(({doc})=>doc.file&&!doc.read);
  if(!pending.length){message('Choose new files or review the extracted rows below.');return;}
  invalidate();
  const token=revision;
  setBusy(true);
  try{
   for(const [position,{doc,index}] of pending.entries()){
    const progress=detail=>message(`Reading ${position+1} of ${pending.length} · ${doc.file.name}${detail?' · '+detail:''}`);
    progress('');
    try{
     const text=await readDocument(doc.file,token,progress);
     if(token!==revision)return;
     acceptText(index,text);
    }catch(error){
     if(token!==revision)return;
     doc.error=error.message;
    }
   }
   refreshExtractedRows();
  }finally{setBusy(false);}
 };
 async function markInvoiced(billedRows){
 const byDay=new Map();
 for(const row of billedRows){
  const key=dayKey(row.driver,row.date),existing=byDay.get(key);
  if(existing&&existing.invoice_number!==row.invoiceNumber){
   throw new Error('Choose one invoice to approve for '+row.driver+' on '+row.date+'. A driver day can store one invoice number.');
  }
  byDay.set(key,{driver_name:row.driver,schedule_date:row.date,is_invoiced:true,source:'Invoice',invoice_number:row.invoiceNumber});
 }
 const matches=[...byDay.values()];
 if(!matches.length)return [];
 const response=await sb.from('driver_invoice_marks').upsert(matches,{onConflict:'driver_name,schedule_date'}).select('driver_name,schedule_date,is_invoiced,invoice_number');
 if(response.error)throw new Error('Dates checked, but invoice marks could not be saved: '+response.error.message);
 const saved=new Map((response.data||[]).map(row=>[dayKey(row.driver_name,row.schedule_date),row]));
 if(matches.some(row=>{
  const mark=saved.get(dayKey(row.driver_name,row.schedule_date));
  return !mark?.is_invoiced||mark.invoice_number!==row.invoice_number;
 }))throw new Error('The saved invoice marks could not be confirmed. Check the Drivers page before retrying.');
 return [...saved.values()];
 }
 async function allRows(table,columns,start,end){
 const yard=table==='transfer_slot_statuses';
 const dateColumn=yard?'scheduled_date':'schedule_date';
 const driverColumn=yard?'driver':'driver_name';
 let out=[];
 for(let offset=0;;offset+=1000){
  let query=sb.from(table).select(columns).gte(dateColumn,start).lte(dateColumn,end).order(dateColumn).order(driverColumn);
  if(yard)query=query.in('status',['Yard Moves','Driving']).order('id');
  const r=await query.range(offset,offset+999);if(r.error)throw r.error;out.push(...r.data);if(r.data.length<1000)return out;}}
 function resultIcon(r){
 const noMatch=r.status==='Unverified',attention=!noMatch&&(r.status!=='Verified'||r.down>0);
 const label=noMatch?'No match found':attention?'Needs attention':'Verified match';
 const color=noMatch?'#dc3545':attention?'#eab308':'#22c55e';
 const symbol=noMatch?'✕':attention?'●':'✓';
 return '<span role="img" aria-label="'+label+'" title="'+escape(r.reason)+'" style="display:inline-block;color:'+color+';font-size:22px;font-weight:700;line-height:1;vertical-align:middle">'+symbol+'</span>';
 }
 const reviewChoices=['Approve','Hold','Reject'];
 function resultTable(title,list,review=false){
 const columns=review?reviewChoices.map(choice=>`<th scope="col" class="invoice-review-choice">${choice}<br><button type="button" data-review-all="${choice}" aria-label="Select all ${choice}">Select all</button></th>`).join(''):'';
 const checks=(row,index)=>review?reviewChoices.map(choice=>`<td class="invoice-review-choice"><input type="checkbox" data-review-row="${index}" value="${choice}" aria-label="${escape(choice+' '+(row.driver||'unknown driver')+' '+(row.date||'undated row')+' (row '+(index+1)+')')}"></td>`).join(''):'';
 return `<h3>${escape(title)} (${list.length})</h3>`+(list.length
  ?`<div class="invoice-scroll"><table class="invoice-table"><thead><tr><th>Invoice / Estimate</th><th>Date</th><th>Driver</th><th>Scheduled work</th><th>Scheduled hrs</th><th>Downtime hrs</th><th>Billable hrs</th><th>Charge</th><th>Result</th><th>Details</th>${columns}</tr></thead><tbody>${list.map((r,index)=>`<tr><td>${escape(r.invoiceNumber||"—")}<br><small>${escape(r.filename||"")}</small></td><td>${escape(r.date||'Unknown')}</td><td>${escape(r.driver||'Unknown')}</td><td>${escape(r.workType||"—")}</td><td>${r.scheduled.toFixed(2)}</td><td>${r.down.toFixed(2)}</td><td>${r.billable.toFixed(2)}</td><td>${displayCharge(chargeCents(r.charge))}</td><td>${resultIcon(r)}</td><td>${escape(r.reason)}</td>${checks(r,index)}</tr>`).join('')}</tbody></table></div>`:'<p>None</p>');
 }
 function applyReviewChoice(choice){
 const row=result?.reviewRows[choice.dataset.reviewRow];
 if(!row||!reviewChoices.includes(choice.value))return;
 row.reviewDecision=choice.checked?choice.value:'';
 if(choice.checked){
  choice.closest('tr').querySelectorAll('[data-review-row]').forEach(input=>{if(input!==choice)input.checked=false;});
 }
 }
 $('invoiceResults').addEventListener('change',event=>applyReviewChoice(event.target));
 $('invoiceResults').addEventListener('click',event=>{
 const button=event.target.closest('[data-review-all]');
 if(!button||busy||!reviewChoices.includes(button.dataset.reviewAll))return;
 button.closest('table').querySelectorAll('[data-review-row]').forEach(choice=>{
  if(choice.value!==button.dataset.reviewAll)return;
  choice.checked=true;
  applyReviewChoice(choice);
 });
 });
 $('invoiceCheck').onclick=async()=>{
 const start=$('invoiceStart').value,end=$('invoiceEnd').value,selected=[...$('invoiceDrivers').querySelectorAll('input:checked')].map(el=>el.value);
 if(documents.some(doc=>doc.file&&!doc.read&&!doc.error)){message('Read the selected invoice files before checking.');return;}
 const missingNumber=rows.find(row=>!documents[row.documentIndex].number.trim());
 if(missingNumber){
  message('Enter an invoice or estimate number for '+(documents[missingNumber.documentIndex].file?.name||'the manual invoice')+'.');
  documentList.querySelector(`[data-number="${missingNumber.documentIndex}"]`).focus();
  return;
 }
 if(!rows.length){message('Read an invoice or add billed dates first.');return;}if(!start||!end||end<start){message('Choose a valid invoice period.');return;}if((new Date(end)-new Date(start))/86400000>366){message('Check up to one year at a time.');return;}
 invalidate();const token=revision;setBusy(true);message('Checking saved schedules and downtime…');
 try{const [schedules,gaps,workSlots]=await Promise.all([
 allRows('driver_schedules',scheduleColumns,start,end),
 allRows('driver_downtime','driver_name,schedule_date,start_minute,end_minute',start,end),
 allRows('transfer_slot_statuses','driver,scheduled_date,status',start,end)
 ]);if(token!==revision)return;
 const workDays=new Map();
 for(const slot of workSlots){
  const key=dayKey(slot.driver,slot.scheduled_date);
  const type=slot.status==='Yard Moves'?'Terminal Truck':'Shuttle Transfers';
  const existing=workDays.get(key);
  workDays.set(key,existing&&existing!==type?'Terminal Truck / Shuttle Transfers':type);
 }
 const jobTypes=new Map(drivers.map(driver=>[driver.name,driver.job_type]));
 const billedRows=rows.map(row=>{
  const doc=documents[row.documentIndex];
  return {...row,invoiceNumber:doc.number.trim(),filename:doc.file?.name||''};
 });
 const scope=company.value?new Set(companyDrivers().map(driver=>driver.name)):null;
 result=compare(billedRows,scope?schedules.filter(shift=>scope.has(shift.driver_name)):schedules,gaps,selected,start,end,workDays,jobTypes);
 if(scope)for(const row of result.billed){
  if(row.driver&&!scope.has(row.driver)){row.status='Unverified';row.reason='Driver is outside '+company.value;}
 }
 result.reviewRows=result.billed.filter(row=>row.status==='Verified'||row.status==='Needs review');
 $('invoiceResults').innerHTML=resultTable('Review billed dates',result.reviewRows,true)
  +resultTable('Unverified dates',result.billed.filter(row=>row.status==='Unverified'))
  +resultTable('Scheduled dates not billed in checked invoices',result.missing);
 $('invoiceExport').disabled=false;
 message('Comparison complete. Select Approve for each date to mark Invoiced, then select Save Approved Dates.');
 }catch(e){message('Could not verify invoice: '+e.message);}finally{setBusy(false);}
 };
 $('invoiceUninvoiced').onclick=async()=>{
 let start=$('invoiceStart').value,end=$('invoiceEnd').value;
 if(!start&&!end){
  start=$('weekStart').value;
  if(start){
   const weekEnd=new Date(start+'T00:00:00Z');
   weekEnd.setUTCDate(weekEnd.getUTCDate()+6);
   end=weekEnd.toISOString().slice(0,10);
  }
 }
 if(!start||!end||end<start){message('Choose a valid invoice period.');return;}
 if((new Date(end)-new Date(start))/86400000>366){message('Check up to one year at a time.');return;}
 invalidate();const token=revision;setBusy(true);message('Checking invoice checkmarks…');
 try{
  const [schedules,marks]=await Promise.all([
   allRows('driver_schedules',scheduleColumns,start,end),
   allRows('driver_invoice_marks','driver_name,schedule_date,is_invoiced',start,end)
  ]);
  if(token!==revision)return;
  const scope=company.value?new Set(companyDrivers().map(driver=>driver.name)):null;
  const days=uninvoicedDays(scope?schedules.filter(shift=>scope.has(shift.driver_name)):schedules,marks);
  const body=days.map(shift=>'<tr><td>'+escape(shift.schedule_date)+'</td><td>'+
   escape(shift.driver_name)+'</td><td>'+hours(shift,[]).scheduled.toFixed(2)+'</td></tr>').join('');
  $('invoiceResults').innerHTML='<h3>Uninvoiced days ('+days.length+')</h3>'+
   (body?'<div class="invoice-scroll"><table class="invoice-table"><thead><tr><th>Date</th><th>Driver</th><th>Scheduled hrs</th></tr></thead><tbody>'+body+'</tbody></table></div>':'<p>None</p>');
  message('Checked '+(company.value||'all drivers')+' from '+start+' through '+end+'.');
 }catch(e){if(token===revision)message('Could not check uninvoiced days: '+e.message);}
 finally{setBusy(false);}
 };
 $('invoiceExport').onclick=()=>{if(!result)return;const cell=v=>'"'+String(v??'').replace(/^[=+@\-]/,"'"+'$&').replace(/"/g,'""')+'"';const header=['Result','Invoice / Estimate','Document','Date','Driver','Scheduled work','Scheduled hours','Downtime hours','Billable hours','Charge (USD)','Details','Review decision'];const lines=[header,...[...result.billed,...result.missing].map(r=>[r.status,r.invoiceNumber||'',r.filename||'',r.date,r.driver,r.workType,r.scheduled.toFixed(2),r.down.toFixed(2),r.billable.toFixed(2),chargeInput(chargeCents(r.charge)),r.reason,r.reviewDecision||''])];const url=URL.createObjectURL(new Blob(['\ufeff'+lines.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download='invoice-review.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 sb.auth.onAuthStateChange((event)=>{if(event==='SIGNED_OUT'){
 resetDocuments();
 message('');
 $('invoiceModal').classList.add('hidden');
 }});
})();
})();


