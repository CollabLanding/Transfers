(() => {
"use strict";
const access=window.TransfersAccess, config=window.TRANSFERS_CONFIG;
const sb=window.supabase.createClient(config.supabaseUrl,config.supabaseAnonKey);
const $=id=>document.getElementById(id);
const zone="America/Chicago", day=86400000, hour=3600000, hourlyDays=7;
const dateFmt=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"});
const zoneFmt=new Intl.DateTimeFormat("en",{timeZone:zone,timeZoneName:"longOffset"});
const timeFmt=new Intl.DateTimeFormat(undefined,{timeZone:zone,dateStyle:"medium",timeStyle:"short"});
const numberFmt=new Intl.NumberFormat(undefined,{maximumFractionDigits:1});
const palette=["#5a92c5","#44a78f","#d8a34f","#ba729b","#7f83d0","#62a7b8","#ce775e","#91a754","#aa89bd","#799298"];
const metrics={
 jobs:{unit:"jobs",category:"Status",chart:"stacked",mode:"sum"},
 pallets:{unit:"pallets",category:"Status",chart:"stacked",mode:"sum"},
 "booked-hours":{unit:"hrs",category:"Status",chart:"stacked",mode:"duration"},
 "slot-hours":{unit:"hrs",category:"Slot status",chart:"stacked",mode:"duration"},
 "status-changes":{unit:"changes",category:"New status",chart:"timeline",mode:"sum"},
 "transit-time":{unit:"min",category:"Status",chart:"line",mode:"average"}
};
const fieldIds=["metric","chartType","grain","analyticsStart","analyticsEnd","analyticsDriver","analyticsOrigin","analyticsDestination","analyticsCategory"];
const reportForm=$("analyticsFilters"),canvas=$("analyticsCanvas"),ctx=canvas.getContext("2d");
const message=text=>{$("analyticsMessage").textContent=text;};
const inRange=(row,metric,period)=>rowAmount(row,metric,period)!==null;
let user=null,request=0,report=null,periods=[],labels=[],selected=-1,selectedPie=null,recordPage=0;
const hourLabel=new Intl.DateTimeFormat("en",{timeZone:zone,hour:"numeric"});
const hourDetail=new Intl.DateTimeFormat("en",{timeZone:zone,month:"short",day:"numeric",hour:"numeric",timeZoneName:"short"});
const rangeDateFmt=new Intl.DateTimeFormat("en",{month:"short",day:"numeric",timeZone:"UTC"});
const iso=ms=>new Date(ms).toISOString().slice(0,10);
const utcDate=key=>Date.parse(key+"T00:00:00Z");
const centralDate=ms=>{const p=Object.fromEntries(dateFmt.formatToParts(ms).map(part=>[part.type,part.value]));return p.year+"-"+p.month+"-"+p.day;};
function midnight(key){
 const utc=utcDate(key);
 const zoneOffset=zoneFmt.formatToParts(utc+6*3600000).find(part=>part.type==="timeZoneName").value;
 const match=zoneOffset.match(/GMT([+-])(\d\d):(\d\d)/);
 return match?utc-(match[1]==="-"?-1:1)*(Number(match[2])*60+Number(match[3]))*60000:utc;
}
const filters=()=>Object.fromEntries(fieldIds.map(id=>[id,$(id).value]));
function setDates(days){
 const today=utcDate(centralDate(Date.now()));
 $("analyticsStart").value=iso(today-(days-1)*day);
 $("analyticsEnd").value=iso(today);
}
function categories(rows,value){
 const names=[...new Set(rows.map(row=>row.category||"Unknown"))].sort();
 $("analyticsCategory").replaceChildren(new Option("All",""),...names.map(name=>new Option(name,name)));
 if(names.includes(value))$("analyticsCategory").value=value;
 $("analyticsCategoryLabel").querySelector("span").textContent=metrics[$("metric").value].category;
}
function buildPeriods(start,end,grain){
 const result=[];
 const finish=utcDate(end)+day;
 if(grain==="hour"){
  const endAt=midnight(iso(finish));
  for(let cursor=midnight(start);cursor<endAt;cursor+=hour){
   result.push({label:hourLabel.format(cursor),detail:hourDetail.format(cursor),
    start:cursor,end:cursor+hour,items:[],values:new Map()});
  }
  return result;
 }
 for(let cursor=utcDate(start);cursor<finish;){
  const date=new Date(cursor);
  const boundary=grain==="month"?Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1)
   :grain==="week"?cursor+((8-date.getUTCDay())%7||7)*day:cursor+day;
  const next=Math.min(finish,boundary);
  result.push({label:rangeDateFmt.format(cursor),start:midnight(iso(cursor)),end:midnight(iso(next)),items:[],values:new Map()});
  cursor=next;
 }
 return result;
}
function rowAmount(row,metric,period){
 const start=Date.parse(row.started_at);
 if(metrics[metric].mode==="duration"){
  const amount=(Math.min(Date.parse(row.ended_at),period.end)-Math.max(start,period.start))/3600000;
  return amount>0?amount:null;
 }
 return start>=period.start&&start<period.end?Number(row.measure):null;
}
function periodValues(rows,period,metric){
 const amounts=new Map();
 for(const row of rows){
  const amount=rowAmount(row,metric,period);
  if(amount===null)continue;
  period.items.push({row,amount});
  const name=row.category||"Unknown",group=amounts.get(name)||{total:0,count:0};
  group.total+=amount;group.count++;
  amounts.set(name,group);
 }
 period.values=new Map([...amounts].map(([name,group])=>[name,metric==="transit-time"?group.total/group.count:group.total]));
 period.total=metric==="transit-time"?(period.items.length?period.items.reduce((s,item)=>s+item.amount,0)/period.items.length:null)
  :[...period.values.values()].reduce((sum,value)=>sum+value,0);
}
function exceedsHourlyRange(grain,start,end){
 return grain==="hour"&&utcDate(end)-utcDate(start)>=(hourlyDays*day);
}
const hourlyRangeMessage="Choose up to "+hourlyDays+" days for hourly grouping.";
function renderReport(){
 if(!report)return;
 const current=filters(),metric=report.filters.metric;
 const pie=current.chartType==="pie";
 if(!pie&&exceedsHourlyRange(current.grain,report.filters.analyticsStart,report.filters.analyticsEnd)){
  message(hourlyRangeMessage);return;
 }
 message(metric==="transit-time"?"Average time from the last In Transit update to Delivered, grouped by delivery time."
   :metric==="booked-hours"?"Booked hours come from the scheduled job duration."
   :metric==="slot-hours"?"Hours come from scheduled driver status blocks.":"");
 const range={start:midnight(report.filters.analyticsStart),end:midnight(iso(utcDate(report.filters.analyticsEnd)+day))};
 const rows=report.rows.filter(row=>inRange(row,metric,range)
   &&(!current.analyticsCategory||(row.category||"Unknown")===current.analyticsCategory));
 report.visible=rows;
 periods=pie?[{start:midnight(report.filters.analyticsStart),end:midnight(iso(utcDate(report.filters.analyticsEnd)+day)),items:[]}]
  :buildPeriods(report.filters.analyticsStart,report.filters.analyticsEnd,current.grain);
 for(const period of periods)periodValues(rows,period,metric);
 labels=[...new Set(rows.map(row=>row.category||"Unknown"))].sort();
 const total=metric==="transit-time"?(rows.length?rows.reduce((sum,row)=>sum+Number(row.measure),0)/rows.length:null)
  :periods.reduce((sum,period)=>sum+period.total,0);
 $("analyticsTitle").textContent=$("metric").selectedOptions[0].textContent;
 $("analyticsTotal").textContent=rows.length&&total!==null?numberFmt.format(total)+" "+(metric==="transit-time"?"min avg":metrics[metric].unit):"—";
 $("analyticsLegend").replaceChildren();
 if((current.chartType==="stacked"&&metric!=="transit-time")||current.chartType==="timeline")labels.forEach((label,index)=>{
  const span=document.createElement("span"),swatch=document.createElement("i");
  swatch.dataset.seriesIndex=String(index);span.append(swatch,label);$("analyticsLegend").append(span);
 });
 selected=-1;selectedPie=null;recordPage=0;drawChart();renderRecords();
}
const slotStatuses=["Driving","Yard Moves","Loading","Standby","Job Pushed","Custom"];
let boardColors=[];
function readBoardColors(metric){
 const probe=document.createElement("div");
 probe.hidden=true;probe.setAttribute("aria-hidden","true");
 document.body.append(probe);
 const colors=labels.map((label,index)=>{
  if(label==="Unknown")return "#82909e";
  const slotIndex=slotStatuses.indexOf(label);
  if(metric==="slot-hours"&&slotIndex<0)return palette[index%palette.length];
  probe.className=metric==="slot-hours"?"slot-status-block slot-status-"+slotIndex
   :"card status-"+label.toLowerCase().replace(/\s+/g,"-");
  return getComputedStyle(probe).backgroundColor;
 });
 probe.remove();
 return colors;
}
function color(_label,index){return boardColors[index]||palette[index%palette.length];}
function drawPieChart(){
 $("analyticsAxis").hidden=true;
 const width=Math.max(1,$("analyticsPlot").parentElement.clientWidth),height=310;
 const ratio=window.devicePixelRatio||1,cx=width/2,cy=height/2,radius=Math.max(1,Math.min(cx-12,cy-12));
 $("analyticsPlot").style.width=width+"px";
 canvas.style.width=width+"px";canvas.style.height=height+"px";
 canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
 ctx.setTransform(ratio,0,0,ratio,0,0);
 const bucket=periods[0],total=bucket.total,turn=2*Math.PI;
 let angle=0;
 const slices=labels.flatMap((label,index)=>{
  const value=bucket.values.get(label)||0;
  if(value<=0||!total)return [];
  const start=angle,end=angle+turn*value/total;
  angle=end;
  return [{label,index,value,start,end}];
 });
 for(const slice of slices){
  ctx.globalAlpha=selectedPie===null||selectedPie===slice.label?1:.35;
  ctx.fillStyle=color(slice.label,slice.index);
  ctx.beginPath();ctx.moveTo(cx,cy);
  ctx.arc(cx,cy,radius,slice.start-Math.PI/2,slice.end-Math.PI/2);
  ctx.closePath();ctx.fill();
 }
 ctx.globalAlpha=1;
 function choose(label,focus=false){
  selectedPie=selectedPie===label?null:label;
  recordPage=0;drawPieChart();renderRecords();
  if(focus)[...$("analyticsLegend").children].find(button=>button.dataset.category===label)?.focus();
 }
 $("analyticsBuckets").replaceChildren();
 $("analyticsLegend").replaceChildren(...slices.map(slice=>{
  const button=document.createElement("button"),swatch=document.createElement("i");
  button.type="button";button.className="analytics-pie-key";button.dataset.category=slice.label;
  button.setAttribute("aria-pressed",String(selectedPie===slice.label));
  swatch.style.background=color(slice.label,slice.index);swatch.setAttribute("aria-hidden","true");
  button.append(swatch,slice.label+" · "+numberFmt.format(slice.value)+" "+metrics[report.filters.metric].unit+" ("+numberFmt.format(slice.value/total*100)+"%)");
  button.onclick=()=>choose(slice.label,true);
  return button;
 }));
 canvas.onclick=event=>{
  const rect=canvas.getBoundingClientRect(),x=event.clientX-rect.left-cx,y=event.clientY-rect.top-cy;
  if(Math.hypot(x,y)>radius)return;
  const theta=(Math.atan2(y,x)+Math.PI/2+turn)%turn;
  const slice=slices.find(segment=>theta>=segment.start&&theta<segment.end);
  if(slice)choose(slice.label);
 };
}
function drawChart(){
 if(!report||!periods.length)return;
 boardColors=readBoardColors(report.filters.metric);
 for(const swatch of $("analyticsLegend").querySelectorAll("[data-series-index]")){
  swatch.style.background=boardColors[Number(swatch.dataset.seriesIndex)];
 }
 if($("chartType").value==="pie"){drawPieChart();return;}
 const width=68+periods.length*56;
 const timeline=$("chartType").value==="timeline",height=timeline?Math.max(265,labels.length*22+40):265;
 const left=58, right=10, bottom=height-30, top=15, step=(width-left-right)/periods.length;
 const ratio=Math.min(window.devicePixelRatio||1,16384/width);
 $("analyticsPlot").style.width=width+"px";
 canvas.style.width=width+"px";canvas.style.height=height+"px";
 canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
 ctx.setTransform(ratio,0,0,ratio,0,0);
 const style=getComputedStyle(canvas);
 const border=style.getPropertyValue("--line").trim()||"#53637566";
 const maximum=Math.max(1,...periods.map(period=>period.total??0));
 const y=n=>bottom-(bottom-top)*n/maximum;
 const chart=$("chartType").value,stacked=chart==="stacked"&&report.filters.metric!=="transit-time";
 const axis=$("analyticsAxis"),ticks=document.createElement("div");
 axis.hidden=timeline;
 ticks.className="analytics-axis-labels";ticks.style.height=bottom+8+"px";
 const seriesColors=labels.map((label,index)=>color(label,index));
 const aggregateColor=seriesColors.length===1?seriesColors[0]:palette[0];
 for(let i=0;!timeline&&i<=4;i++){
  const value=maximum*i/4;
  ctx.strokeStyle=border;ctx.beginPath();ctx.moveTo(left,y(value));ctx.lineTo(width-right,y(value));ctx.stroke();
  const tick=document.createElement("span");
  tick.textContent=numberFmt.format(value);tick.style.top=y(value)+"px";ticks.append(tick);
 }
 axis.replaceChildren(ticks);
 const points=[];
 periods.forEach((period,index)=>{
  const x=left+step*(index+.5),barWidth=Math.min(38,step*.66);
  if(index===selected){ctx.fillStyle="#71aafb26";ctx.fillRect(x-step/2,top,step,bottom-top);}
  if(timeline){
   const laneHeight=(bottom-top)/Math.max(1,labels.length);
   for(const {row} of period.items){
    const lane=labels.indexOf(row.category||"Unknown");
    const offset=(Date.parse(row.started_at)-period.start)/(period.end-period.start);
    ctx.fillStyle=seriesColors[lane];
    ctx.fillRect(x-step/2+offset*step,top+(lane+.5)*laneHeight-4,2,8);
   }
  }else if(chart==="line"){
   points.push(period.items.length?[x,y(period.total)]:null);
  }else if(period.items.length&&stacked){
   let base=0;
   labels.forEach((label,i)=>{
    const value=period.values.get(label)||0;ctx.fillStyle=seriesColors[i];
    ctx.fillRect(x-barWidth/2,y(base+value),barWidth,y(base)-y(base+value));base+=value;
   });
  }else if(period.items.length){
   ctx.fillStyle=aggregateColor;ctx.fillRect(x-barWidth/2,y(period.total),barWidth,bottom-y(period.total));
  }
 });
 if(chart==="line"){
  ctx.strokeStyle=aggregateColor;ctx.lineWidth=2;ctx.beginPath();
  points.forEach((point,index)=>{if(point)index&&points[index-1]?ctx.lineTo(...point):ctx.moveTo(...point);});
  ctx.stroke();ctx.fillStyle=aggregateColor;for(const point of points)if(point){ctx.beginPath();ctx.arc(...point,3,0,2*Math.PI);ctx.fill();}
 }
 $("analyticsBuckets").style.gridTemplateColumns="repeat("+periods.length+",minmax(0,1fr))";
 $("analyticsBuckets").replaceChildren(...periods.map((period,index)=>{
  const button=document.createElement("button");button.type="button";button.textContent=period.label;
  button.setAttribute("aria-pressed",String(index===selected));
  button.title=(period.detail||period.label)+": "+(period.items.length?numberFmt.format(period.total)+" "+metrics[report.filters.metric].unit:"No records");
  button.setAttribute("aria-label",button.title);button.onclick=()=>selectPeriod(index,true);return button;
 }));
 canvas.onclick=event=>{
  const x=event.clientX-canvas.getBoundingClientRect().left;
  const index=Math.floor((x-left)/step);
  if(index>=0&&index<periods.length)selectPeriod(index,false);
 };
}
function selectPeriod(index,focus){
 selected=index===selected?-1:index;recordPage=0;drawChart();renderRecords();
 if(focus&&index>=0)$("analyticsBuckets").children[index]?.focus();
}
function renderRecords(){
 const metric=report.filters.metric;
 const period=periods[selected];
 const range={start:midnight(report.filters.analyticsStart),end:midnight(iso(utcDate(report.filters.analyticsEnd)+day))};
 const items=period?period.items:report.visible.filter(row=>selectedPie===null||(row.category||"Unknown")===selectedPie)
   .map(row=>({row,amount:rowAmount(row,metric,range)}));
 const size=50,start=recordPage*size;
 $("analyticsRecords").replaceChildren(...items.slice(start,start+size).map(({row,amount})=>{
  const tr=document.createElement("tr");
  const timestamp=metrics[metric].mode==="duration"?Math.max((period||range).start,Date.parse(row.started_at)):Date.parse(row.started_at);
  tr.insertCell().textContent=timeFmt.format(timestamp);
  const move=tr.insertCell(),moveLabel=row.move_number==null?"—":"#"+row.move_number;
  if(row.move_number!=null&&["jobs","pallets","booked-hours"].includes(metric)){
   const link=document.createElement("a");link.href="index.html?job="+encodeURIComponent(row.record_id);link.textContent=moveLabel;move.append(link);
  }else move.textContent=moveLabel;
  for(const value of [row.driver,row.origin,row.destination,row.category,
    numberFmt.format(amount)+" "+metrics[metric].unit,row.detail,row.username])tr.insertCell().textContent=value||"—";
  return tr;
 }));
 $("analyticsRecordsTitle").textContent=period?"Records · "+(period.detail||period.label):selectedPie===null?"Records":"Records · "+selectedPie;
 $("analyticsRecordCount").textContent=items.length?(start+1)+"–"+Math.min(start+size,items.length)+" of "+items.length:"No records";
 $("analyticsPrevious").disabled=recordPage===0;
 $("analyticsNext").disabled=start+size>=items.length;
 $("analyticsClear").hidden=!period&&selectedPie===null;
 $("analyticsClear").textContent=selectedPie===null?"Show all periods":"Show all categories";
}
async function loadReport(){
 if(!user)return;
 const options=filters(),token=++request;
 if(!options.analyticsStart||!options.analyticsEnd||options.analyticsEnd<options.analyticsStart
    ||utcDate(options.analyticsEnd)-utcDate(options.analyticsStart)>365*day){message("Choose a date range of up to 366 days.");return;}
 if(options.chartType!=="pie"&&exceedsHourlyRange(options.grain,options.analyticsStart,options.analyticsEnd)){message(hourlyRangeMessage);return;}
 message("Loading records…");
 try{
  const rows=[];
  for(let offset=0;;offset+=500){
   const {data,error}=await sb.rpc("get_transfer_analytics",{
    p_metric:options.metric,p_start:options.analyticsStart,p_end:options.analyticsEnd,
    p_driver:options.analyticsDriver||null,
    p_origin:options.metric==="slot-hours"?null:options.analyticsOrigin.trim()||null,
    p_destination:options.metric==="slot-hours"?null:options.analyticsDestination.trim()||null,p_offset:offset
   });
   if(token!==request)return;
   if(error)throw error;
   rows.push(...data);
   if(data.length<500)break;
  }
  report={filters:options,rows};
  updateCatalog(rows);categories(rows,options.analyticsCategory);renderReport();
 }catch(error){if(token===request)message("Could not load Analytics: "+error.message);}
}
function syncChartOptions(){
 const metric=$("metric").value;
 $("analyticsOrigin").disabled=$("analyticsDestination").disabled=metric==="slot-hours";
 for(const option of $("chartType").options){
  option.disabled=(option.value==="timeline"&&metric!=="dock-changes")
   ||(["stacked","pie"].includes(option.value)&&metric==="transit-time");
 }
 if($("chartType").selectedOptions[0]?.disabled)$("chartType").value=metrics[metric].chart;
}
reportForm.onsubmit=event=>{event.preventDefault();syncChartOptions();loadReport();};
$("metric").onchange=()=>{$("chartType").value=metrics[$("metric").value].chart;syncChartOptions();$("analyticsCategory").replaceChildren(new Option("All",""));loadReport();};
for(const id of ["chartType","grain","analyticsCategory"])$(id).onchange=()=>{
 if(report&&report.filters.metric===$("metric").value)renderReport();
};
$("analyticsClear").onclick=()=>{
 selectedPie=null;
 selectPeriod(-1,false);
};
$("analyticsPrevious").onclick=()=>{recordPage--;renderRecords();};
$("analyticsNext").onclick=()=>{recordPage++;renderRecords();};
$("analyticsPreset").onchange=()=>{
 const metric=$("analyticsPreset").value;if(!metric)return;
 $("metric").value=metric;$("chartType").value=metrics[metric].chart;$("grain").value="day";
 for(const id of ["analyticsDriver","analyticsOrigin","analyticsDestination","analyticsCategory"])$(id).value="";
 syncChartOptions();setDates(["jobs","slot-hours"].includes(metric)?7:30);loadReport();
};
let savedViews=[];
function renderViews(){
 const menu=$("analyticsSaved"),index=menu.value;
 menu.replaceChildren(new Option("Choose a saved view",""),...savedViews.map((view,i)=>new Option(view.name,String(i))));
 menu.value=[...menu.options].some(option=>option.value===index)?index:"";
 $("analyticsRemove").disabled=menu.value==="";
}
function viewKey(){return "transfers-analytics-views:"+user.id;}
function storeViews(){try{localStorage.setItem(viewKey(),JSON.stringify(savedViews));return true;}catch{message("This browser could not save analytics views.");return false;}}
$("analyticsSaved").onchange=()=>{
 const index=$("analyticsSaved").value;renderViews();if(index==="")return;
 const view=savedViews[Number(index)];
 for(const id of fieldIds)if(id!=="analyticsCategory")$(id).value=view.filters[id]??"";
 if(!$("analyticsDriver").value)$("analyticsDriver").value="";
 const category=view.filters.analyticsCategory||"";
 if(category&&![...$("analyticsCategory").options].some(option=>option.value===category))$("analyticsCategory").add(new Option(category,category));
 $("analyticsCategory").value=category;syncChartOptions();loadReport();
};
$("analyticsSave").onclick=()=>{
 if(!user||!reportForm.reportValidity())return;
 const name=window.prompt("Name this view")?.trim().slice(0,80);
 if(!name)return;
 const view={name,filters:filters()},existing=savedViews.findIndex(item=>item.name.toLowerCase()===name.toLowerCase());
 if(existing<0)savedViews.push(view);else savedViews[existing]=view;
 if(storeViews()){renderViews();$("analyticsSaved").value=String(existing<0?savedViews.length-1:existing);renderViews();message("View saved in this browser.");}
};
$("analyticsRemove").onclick=()=>{
 const index=$("analyticsSaved").value;if(index==="")return;
 savedViews.splice(Number(index),1);$("analyticsSaved").value="";storeViews();renderViews();
};
new ResizeObserver(()=>{if(report)drawChart();}).observe($("analyticsPlot").parentElement);
const drivers=new Set(),locations=new Set();
function updateCatalog(rows=[]){
 for(const row of rows){
  if(row.driver)drivers.add(row.driver);
  if(row.origin)locations.add(row.origin);
  if(row.destination)locations.add(row.destination);
 }
 const options=values=>[...values].sort((a,b)=>a.localeCompare(b)).map(name=>new Option(name,name));
 const driver=$("analyticsDriver"),selectedDriver=driver.value;
 driver.replaceChildren(new Option("All drivers",""),...options(drivers));
 driver.value=drivers.has(selectedDriver)?selectedDriver:"";
 $("analyticsLocationOptions").replaceChildren(...options(locations));
}
async function session(session){
 const account=session?.user||null;
 $("login").classList.toggle("hidden",Boolean(account));
 $("signout").classList.toggle("hidden",!account);
 $("me").textContent=(account?.user_metadata?.display_name||account?.email||"").split("@")[0];
 $("email").textContent=account?.email||"";
 if(account?.id===user?.id)return;
 report=null;request++;user=account;$("analyticsPanel").hidden=true;
 if(!account)return;
 await access.ready;
 if(!access.can("summary_reports"))return;
 const history=access.any(["status_history","edit_status_history"]);
 document.querySelectorAll("[data-history-metric]").forEach(option=>{option.hidden=!history;option.disabled=!history;});
 $("analyticsPanel").hidden=false;
 try{savedViews=JSON.parse(localStorage.getItem(viewKey())||"[]");if(!Array.isArray(savedViews))savedViews=[];}catch{savedViews=[];}
 renderViews();setDates(7);syncChartOptions();loadReport();
 const catalog=await Promise.all([
  sb.from("transfer_drivers").select("name").order("name"),
  sb.from("transfer_locations").select("name").order("name")
 ]);
 if(user?.id!==account.id)return;
 for(const row of catalog[0].data||[])drivers.add(row.name);
 for(const row of catalog[1].data||[])locations.add(row.name);
 updateCatalog();
}
$("loginForm").onsubmit=async event=>{
 event.preventDefault();$("loginMsg").textContent="Signing in…";
 const {error}=await sb.auth.signInWithPassword({email:$("loginEmail").value.trim(),password:$("loginPassword").value});
 $("loginMsg").textContent=error?.message||"";
 if(!error)$("loginPassword").value="";
};
$("signout").onclick=()=>sb.auth.signOut();
document.addEventListener("transfer-access-changed",()=>{if(!access.can("summary_reports"))$("analyticsPanel").hidden=true;});
new MutationObserver(()=>{if(report)drawChart();}).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
sb.auth.onAuthStateChange((_event,value)=>setTimeout(()=>session(value).catch(error=>message(error.message)),0));
sb.auth.getSession().then(({data,error})=>{if(error)message(error.message);else return session(data.session);}).catch(error=>message(error.message));
})();
