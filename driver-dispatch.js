(async()=>{
  const {supabaseUrl,supabaseAnonKey}=window.TRANSFERS_CONFIG;
  const sb=window.supabase.createClient(supabaseUrl,supabaseAnonKey);
  window.watchLatestBoardSession?.(sb);
  const preview=new URLSearchParams(location.search).get("preview")==="1";
  const get=id=>document.getElementById(id);
  const schedule=get("driverJobs"), feedback=get("driverFeedback"), dateLabel=get("driverDate");
  const dialog=get("dispatchMessage"), message=get("driverMessageText");
  const messageFeedback=get("driverMessageFeedback"), messageForm=dialog.querySelector("form");
  const send=messageForm.querySelector('[type="submit"]'), cancel=get("driverMessageCancel");
  const historyList=get("driverMessageHistory");
  const olderMessages=get("driverMessageOlder"), historyFeedback=get("driverHistoryFeedback");
  const messageTime=new Intl.DateTimeFormat("en-US",{dateStyle:"medium",timeStyle:"short",timeZone:"America/Chicago"});
  let historyRequest=0, historyCursor=null, unreadRequest=0, unreadByMove={};

  function updateUnreadBadges(){
    for(const node of schedule.querySelectorAll("[data-message-move]")){
      const unread=Number(unreadByMove[node.dataset.messageMove]||0);
      const badge=node.querySelector(".driver-message-unread");
      badge.hidden=unread===0;
      badge.textContent=unread?String(unread):"";
      node.setAttribute("aria-label",unread?"Messages, "+unread+" unread":"Messages");
    }
  }

  async function refreshUnread(){
    if(preview&&!previewSlot.value)return;
    const token=++unreadRequest;
    const result=await sb.rpc("get_driver_move_unread",preview?{p_slot:previewSlot.value}:{});
    if(token!==unreadRequest||result.error)return;
    unreadByMove=result.data||{};
    updateUnreadBadges();
  }
  const stages=["Planned","Waiting","Loading","Loaded","In Transit","On Site","Delivered"];
  const driverStatuses=[
    ["At Pickup","Waiting"],["Loading","Loading"],["Loaded","Loaded"],["In Transit","In Transit"],
    ["At Drop","On Site"],["Delivered","Delivered"]
  ];
  let selection=null, busy=false, request=0, previous=null;
  let presence=null, presenceReady=false, presenceUserId=null, driverName=null;
  let pageOpen=true, publishedName=null, presencePending=false;

  let chatAudio=null, chatMarker=null, chatCheckPending=false, chatVisibilityVersion=0;

  function unlockChatAudio(){
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio)return;
    try{
      chatAudio??=new Audio();
      if(chatAudio.state!=="running")chatAudio.resume().catch(()=>{});
    }catch{}
  }

  function playChatChime(){
    if(chatAudio?.state!=="running")return;
    const start=chatAudio.currentTime;
    for(const [frequency,volume,delay] of [[880,.12,0],[1175,.08,.09]]){
      const time=start+delay;
      const tone=chatAudio.createOscillator();
      const gain=chatAudio.createGain();
      tone.frequency.value=frequency;
      gain.gain.setValueAtTime(.0001,time);
      gain.gain.linearRampToValueAtTime(volume,time+.015);
      gain.gain.exponentialRampToValueAtTime(.0001,time+.22);
      tone.connect(gain).connect(chatAudio.destination);
      tone.start(time);
      tone.stop(time+.22);
    }
  }

  function resetChatMarker(){
    chatVisibilityVersion++;
    chatMarker=null;
  }

  async function checkTeamChat(){
    if(!pageOpen||document.hidden||chatCheckPending)return;
    chatCheckPending=true;
    const version=chatVisibilityVersion;
    try{
      const {data,error}=await sb.rpc("get_driver_team_chat_marker");
      if(error||data==null||version!==chatVisibilityVersion||!pageOpen||document.hidden)return;
      const next=BigInt(data);
      const incoming=chatMarker!==null&&next>chatMarker;
      if(chatMarker===null||incoming)chatMarker=next;
      if(incoming){
        playChatChime();
        if(dialog.open)loadMessages();
        refreshUnread();
      }
    }finally{chatCheckPending=false}
  }

  const pushButton=get("driverPush");
  let pushRegistration=null, pushReady=null, pushActive=false;

  async function savePushSubscription(subscription,remove=false){
    const {data,error}=await sb.rpc("manage_driver_push",{
      p_subscription:subscription?.toJSON()??null,p_remove:remove
    });
    if(error)throw error;
    return data;
  }

  function setupPush(){
    if(pushReady||!window.PushManager||!window.Notification||!navigator.serviceWorker)return;
    pushReady=(async()=>{
      pushRegistration=await navigator.serviceWorker.register("./driver-push-worker.js");
      const subscription=await pushRegistration.pushManager.getSubscription();
      pushActive=!!subscription&&Notification.permission==="granted";
      pushButton.textContent=pushActive?"Disable notifications":"Enable notifications";
      pushButton.hidden=false;
    })().catch(()=>{pushReady=null});
  }

  async function disablePush(){
    const subscription=await pushRegistration?.pushManager.getSubscription();
    if(!subscription)return;
    // Stop delivery on this device even if the database is temporarily unavailable.
    if(!await subscription.unsubscribe())throw new Error("Could not unsubscribe");
    pushActive=false;
    pushButton.textContent="Enable notifications";
    await savePushSubscription(subscription,true);
  }

  pushButton.onclick=async()=>{
    pushButton.disabled=true;
    let subscription;
    try{
      if(pushActive){
        await disablePush();
        feedback.textContent="Team Chat notifications disabled.";
        return;
      }
      if(await Notification.requestPermission()!=="granted"){
        feedback.textContent="Allow notifications in your device settings to enable Team Chat alerts.";
        return;
      }
      const key=await savePushSubscription(null);
      if(!key)throw new Error("Push setup is unavailable");
      const applicationServerKey=Uint8Array.from(atob(key.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
      const registration=await navigator.serviceWorker.ready;
      subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
      await savePushSubscription(subscription);
      pushActive=true;
      pushButton.textContent="Disable notifications";
      feedback.textContent="Team Chat notifications enabled.";
    }catch{
      if(!pushActive)await subscription?.unsubscribe().catch(()=>{});
      feedback.textContent="Could not update Team Chat notifications. Try again.";
    }finally{pushButton.disabled=false}
  };

  const teamButton=get("driverTeamChat"),teamDialog=get("driverTeamDialog");
  const teamHistory=get("driverTeamHistory"),teamForm=get("driverTeamForm");
  const teamInput=get("driverTeamText"),teamFeedback=get("driverTeamFeedback");
  const teamSend=teamForm.querySelector('button[type="submit"]');
  let teamTimer,teamPending=false,teamSending=false,teamRevision=0,teamLatest=null;

  function renderTeamChat(rows,follow=false){
    if(!teamDialog.open)return;
    const latest=rows.at(-1)?.id??"";
    if(latest===teamLatest)return;
    const atBottom=teamHistory.scrollHeight-teamHistory.scrollTop-teamHistory.clientHeight<8;
    teamLatest=latest;
    const top=teamHistory.scrollTop;
    teamHistory.replaceChildren(...rows.map(row=>{
      const item=element("li","");
      const time=element("time",messageTime.format(new Date(row.created_at)));
      time.dateTime=row.created_at;
      item.append(element("strong",row.driver+" · "),time,element("p",row.message));
      return item;
    }));
    teamHistory.scrollTop=follow||atBottom?teamHistory.scrollHeight:top;
  }

  async function loadTeamChat(){
    if(!teamDialog.open||document.hidden||teamPending||teamSending)return;
    teamPending=true;
    const revision=teamRevision;
    try{
      const result=await sb.rpc("driver_team_chat");
      if(revision!==teamRevision||!teamDialog.open)return;
      if(result.error){teamFeedback.textContent="Could not load Team Chat: "+result.error.message;return}
      renderTeamChat(result.data);
      teamFeedback.textContent=result.data.length?"":"No messages yet.";
    }finally{teamPending=false}
  }

  teamButton.onclick=()=>{
    if(teamButton.hidden||(!preview&&!driverName))return;
    teamLatest=null;
    teamHistory.replaceChildren();
    teamFeedback.textContent="Loading Team Chat…";
    teamDialog.showModal();
    if(preview){
      teamInput.readOnly=true;
      teamSend.disabled=true;
      teamFeedback.textContent="Read-only preview. Team Chat history is visible to drivers.";
      return;
    }
    loadTeamChat();
    teamTimer=setInterval(loadTeamChat,4000);
  };
  get("driverTeamClose").onclick=()=>teamDialog.close();
  teamDialog.addEventListener("close",()=>{clearInterval(teamTimer);teamRevision++});
  teamForm.onsubmit=async event=>{
    event.preventDefault();
    const content=teamInput.value.trim();
    if(!content||preview||!driverName||teamSending||!teamDialog.open)return;
    teamSending=true;
    const revision=++teamRevision;
    teamSend.disabled=true;
    teamInput.disabled=true;
    teamFeedback.textContent="Sending…";
    try{
      const result=await sb.rpc("driver_team_chat",{p_message:content});
      if(result.error)throw result.error;
      teamInput.value="";
      if(revision===teamRevision){
        renderTeamChat(result.data,true);
        teamFeedback.textContent="";
      }
    }catch(error){
      if(revision===teamRevision)teamFeedback.textContent="Could not send: "+error.message;
    }finally{
      teamSending=false;
      teamSend.disabled=false;
      teamInput.disabled=false;
    }
  };

  async function syncPresence(){
    if(!presenceReady||presencePending)return;
    const next=pageOpen&&!document.hidden?driverName:null;
    if(next===publishedName)return;
    const channel=presence;
    presencePending=true;
    try{
      const result=next
        ? await channel.track({user_id:presenceUserId,display_name:next})
        : await channel.untrack();
      if(result==="ok"&&presenceReady)publishedName=next;
    }catch{
      // The next refresh or reconnect retries presence.
    }finally{
      presencePending=false;
    }
    if(publishedName===next)syncPresence();
  }

  function setDriverPresence(name){
    driverName=name;
    if(name&&!presence){
      presence=sb.channel("transfers-active",{config:{presence:{key:presenceUserId}}});
      presence.subscribe(status=>{
        presenceReady=status==="SUBSCRIBED";
        publishedName=null;
        syncPresence();
      });
    }
    syncPresence();
  }

  function element(tag,text,className){
    const result=document.createElement(tag);
    result.textContent=text;
    if(className)result.className=className;
    return result;
  }

  function timeLabel(value){
    const [hours,minutes]=value.split(":").map(Number);
    return (hours%12||12)+":"+String(minutes).padStart(2,"0")+(hours<12?" AM":" PM");
  }

  function minuteLabel(minutes){
    return timeLabel(Math.floor(minutes/60)%24+":"+minutes%60);
  }

  function statusCard(box){
    const card=element("article","","schedule-status");
    const heading=element("div","","job-heading");
    heading.append(element("h2",box.title),element("span",
      minuteLabel(box.start_minutes)+" – "+minuteLabel(box.end_minutes),"detail"));
    card.append(heading);
    if(box.notes)card.append(element("p",box.notes,"notes"));
    return card;
  }

  function button(label,handler,className,{readOnly=false}={}){
    const node=element("button",label,className);
    node.type="button";
    node.disabled=preview&&!readOnly;
    if(!node.disabled)node.onclick=handler;
    return node;
  }

  const locationDialog=get("driverLocationDialog");
  const locationDetails=get("driverLocationDetails");
  let locationRequest=0;

  function locationButton(job,name,dock){
    return button(dock?name+" · "+window.TransferDocks.describe(name,dock):name,
      ()=>openLocation(job,name),"driver-location-link",{readOnly:true});
  }

  async function openLocation(job,name){
    const token=++locationRequest;
    get("driverLocationTitle").textContent=name;
    locationDetails.textContent="Loading location details…";
    locationDialog.showModal();
    const args={p_move_id:job.id,p_location:name};
    if(preview)args.p_preview_slot=previewSlot.value;
    const {data,error}=await sb.rpc("get_driver_location_details",args);
    if(token!==locationRequest||!locationDialog.open)return;
    if(error){locationDetails.textContent="Could not load location details.";return}
    const locality=[data?.city,data?.state].filter(Boolean).join(", ");
    const fields=[
      ["Address",[data?.address,locality].filter(Boolean).join("\n")],
      ["Contact",data?.contact_name],
      ["Phone",data?.contact_number]
    ].filter(([,value])=>value);
    if(!fields.length){locationDetails.textContent="No address or contact details are saved for this location.";return}
    const list=element("dl","");
    for(const [label,value] of fields)list.append(element("dt",label),element("dd",value));
    locationDetails.replaceChildren(list);
  }

  const driverTrailerDialog=get("driverTrailerDialog");
  const trailerFeedback=get("driverTrailerFeedback"),trailerSave=get("driverTrailerSave"),trailerCancel=get("driverTrailerCancel");
  const driverTrailerPicker=window.createTransferTrailerPicker(get("driverTrailerPicker"),async()=>{
    const {data,error}=await sb.rpc("get_transfer_trailer_catalog");
    if(error)throw error;
    return data;
  });
  let trailerJob=null,trailerSaving=false;
  function openDriverTrailer(job){
    if(busy||trailerSaving)return;
    trailerJob=job;
    get("driverTrailerTitle").textContent="Trailer · Move #"+(job.move_number??"—");
    trailerFeedback.textContent=preview?"Read-only preview.":"";
    trailerSave.disabled=preview;
    driverTrailerPicker.load(job.trailer_number,true);
    driverTrailerDialog.showModal();
    get("driverTrailerInput").focus();
  }
  trailerCancel.onclick=()=>driverTrailerDialog.close();
  driverTrailerDialog.addEventListener("cancel",event=>{if(trailerSaving)event.preventDefault()});
  get("driverTrailerForm").onsubmit=async event=>{
    event.preventDefault();
    if(preview||trailerSaving||!trailerJob)return;
    const job=trailerJob,selected=driverTrailerPicker.value();
    trailerSaving=true;
    trailerSave.disabled=trailerCancel.disabled=true;
    trailerFeedback.textContent="Saving trailer…";
    try{
      const {error}=await sb.rpc("set_my_driver_trailer",{
        p_id:job.id,p_trailer_number:selected,p_previous_trailer:job.trailer_number??null
      });
      if(error)throw error;
      driverTrailerDialog.close();
      feedback.textContent=selected?"Trailer "+selected+" saved.":"Trailer cleared.";
      await refresh();
    }catch(error){trailerFeedback.textContent=error.message||"Unable to save trailer.";}
    finally{trailerSaving=false;trailerSave.disabled=trailerCancel.disabled=false;}
  };
  function render(data){
    const serialized=JSON.stringify(data);
    if(serialized===previous)return;
    previous=serialized;
    const date=new Date(data.date+"T12:00:00Z").toLocaleDateString("en-US",{
      weekday:"long",month:"long",day:"numeric",timeZone:"UTC"
    });
    dateLabel.textContent=[data.driver,date].filter(Boolean).join(" · ");
    schedule.replaceChildren();
    const entries=[
      ...(data.status_boxes||[]).map(box=>({time:box.start_minutes,box})),
      ...data.jobs.map(job=>{
        const [hours,minutes]=job.time.split(":").map(Number);
        return {time:hours*60+minutes,job};
      })
    ].sort((a,b)=>a.time-b.time);
    for(const {box,job} of entries){
      if(box){
        schedule.append(statusCard(box));
        continue;
      }
      const card=element("article","",job.status==="Cancelled"?"job-cancelled":"");
      const heading=element("div","","job-heading");
      heading.append(element("h2","Move #"+(job.move_number??"—")+" · "+timeLabel(job.time)),
        element("span",job.status,"job-status"));
      const route=[
        [job.origin,job.origin_dock],[job.stop1],[job.stop2],[job.stop3],[job.stop4],[job.destination,job.destination_dock]
      ].filter(([location])=>location);
      const routeLine=element("p","","route");
      route.forEach(([name,dock],index)=>{
        if(index)routeLine.append(" → ");
        routeLine.append(locationButton(job,name,dock));
      });
      card.append(heading,routeLine,
        element("p",job.pallets+(Number(job.pallets)===1?" pallet":" pallets"),"detail"));
      if(!["Delivered","Cancelled"].includes(job.status)){
        card.append(button(job.trailer_number?"Trailer "+job.trailer_number:"Select trailer",()=>openDriverTrailer(job),"driver-trailer-button",{readOnly:true}));
      }else if(job.trailer_number){
        card.append(element("p","Trailer "+job.trailer_number,"detail"));
      }
      if(job.urgent)card.append(element("p","Urgent","urgent"));
      if(job.notes)card.append(element("p",job.notes,"notes"));

      const stops=[[job.stop1,job.stop_type],[job.stop2,job.stop_type_2],[job.stop3,job.stop_type_3],[job.stop4,job.stop_type_4]]
        .filter(([location])=>location?.trim());
      const completed=job.status==="Delivered"?stops.length:Number(job.stops_delivered||0);
      if(stops.length){
        const inTransitThisLeg=job.status==="In Transit"&&job.eta_leg_index===completed;
        const onSiteThisLeg=job.status==="On Site"&&(job.eta_leg_index===completed||completed===0);
        const canArrive=inTransitThisLeg||["Planned","Waiting","Loading","Loaded"].includes(job.status)
          ||(job.status==="In Transit"&&completed===0);
        const canDepart=["Planned","Waiting","Loading","Loaded","In Transit"].includes(job.status)
          ||(job.status==="On Site"&&completed>0&&job.eta_leg_index!==completed);
        const progress=element("ol","","delivery-stops");
        progress.setAttribute("aria-label","Delivery stops");
        for(const [index,[stop,type]] of [...stops,[job.destination,"Drop"]].entries()){
          const final=index===stops.length,done=final?job.status==="Delivered":index<completed;
          const row=element("li","");
          const pickup=type==="Pickup";
          const label=final?"Final drop":type||"Stop "+(index+1);
          const stopLabel=element("span",label+" · ");
          if(stop)stopLabel.append(locationButton(job,stop));
          row.append(stopLabel);
          if(!done&&index===completed){
            if(inTransitThisLeg)row.append(element("span","In Transit","detail"));
            else if(onSiteThisLeg)row.append(element("span","On Site","detail"));
            else if(canDepart)row.append(button("In Transit",()=>departLeg(job,completed,stop),"primary"));
            if(canArrive)row.append(button("On Site",()=>updateStatus(job,"On Site"),"primary"));
          }
          if(done)row.append(element("span",pickup?"Picked up":"Delivered","stop-done"));
          else if(!final&&index===completed&&stages.includes(job.status)){
            row.append(button(pickup?"Mark picked up":"Mark delivered",()=>deliverStop(job,index+1,stop,pickup),"primary"));
          }else if(job.status==="Cancelled")row.append(element("span","Cancelled","detail"));
          else if(index!==completed)row.append(element("span","Pending","detail"));
          progress.append(row);
        }
        card.append(progress);
      }

      const actions=element("div","","actions");
      const current=stages.indexOf(job.status);
      for(const [label,status] of driverStatuses){
        if(stops.length&&(status==="In Transit"||status==="On Site"))continue;
        if(status==="Delivered"&&completed<stops.length)continue;
        if(current>=0&&stages.indexOf(status)>current){
          actions.append(button(status==="Delivered"&&stops.length?"Deliver final stop":label,()=>updateStatus(job,status),"primary"));
        }
      }
      const jobMessages=button("Messages",()=>openMessages(job),"driver-job-messages",{readOnly:true});
      if(job.move_number!=null){
        jobMessages.dataset.messageMove=String(job.move_number);
        const badge=element("span","","driver-message-unread");
        badge.hidden=true;
        badge.setAttribute("aria-hidden","true");
        jobMessages.append(badge);
      }else jobMessages.disabled=true;
      actions.append(jobMessages);
      card.append(actions);
      schedule.append(card);
    }
    updateUnreadBadges();
    if(!data.driver)schedule.append(element("p","Ask dispatch to link your login to a driver column."));
    else if(!entries.length)schedule.append(element("p","You have nothing scheduled today."));
  }

  function setBusy(value){
    busy=value;
    schedule.querySelectorAll("button").forEach(node=>{node.disabled=value});
    send.disabled=value;
    cancel.disabled=value;
    get("driverRefresh").disabled=value;
  }

  const previewSlot=get("driverPreviewSlot");
  const boardDate=new Intl.DateTimeFormat("en-CA",{
    timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"
  });

  async function loadPreview(){
    const slot=previewSlot.value;
    const date=boardDate.format(new Date());
    const [jobs,statuses]=await Promise.all([
      sb.from("transfers")
        .select("id,move_number,time:scheduled_time,status:order_status,origin,origin_dock:dock_number,stop1:additional_stop,stop2:additional_stop_2,stop3:additional_stop_3,stop4:additional_stop_4,stop_type,stop_type_2,stop_type_3,stop_type_4,destination,destination_dock:destination_dock_number,trailer_number,pallets:pallet_count,notes:job_number,urgent,stops_delivered:driver_stops_delivered,revision:edit_revision,eta_leg_index")
        .eq("driver",slot).eq("scheduled_date",date).order("scheduled_time").order("move_number").order("id"),
      sb.from("transfer_slot_statuses")
        .select("start_minutes,end_minutes,status,custom_title,notes")
        .eq("driver",slot).eq("scheduled_date",date).order("start_minutes").order("end_minutes").order("id")
    ]);
    const error=jobs.error||statuses.error;
    if(error)return {error};
    return {data:{
      driver:slot,date,jobs:jobs.data,
      status_boxes:statuses.data.map(box=>({
        ...box,title:box.status==="Custom"?(box.custom_title?.trim()||"Custom"):box.status
      }))
    }};
  }

  async function startPreview(session){
    const previewPanel=get("driverPreview");
    previewPanel.hidden=false;
    document.documentElement.dataset.driverPreview="";
    if(!session){feedback.textContent="Sign in on Transfers to preview Driver View.";return}
    const access=await sb.rpc("get_transfer_access");
    const role=access.data?.role,permissions=access.data?.permissions;
    if(role!=="Owner"&&(role!=="Admin"||!permissions?.view_board||!permissions?.manage_users)){
      feedback.textContent="Driver View preview requires an Owner or an Admin with board and user access.";
      return;
    }
    teamButton.hidden=false;
    const options=await sb.rpc("get_driver_account_options");
    if(options.error){feedback.textContent=options.error.message;return}
    for(const slot of options.data.slots)previewSlot.append(new Option(slot,slot));
    previewSlot.disabled=!options.data.slots.length;
    feedback.textContent=previewSlot.disabled?"No active drivers are available.":"";
    previewSlot.onchange=()=>{
      if(dialog.open)dialog.close();
      historyRequest++;
      unreadRequest++;
      unreadByMove={};
      previous=null;
      schedule.replaceChildren();
      dateLabel.textContent="";
      feedback.textContent=previewSlot.value?"Loading dispatches…":"";
      refresh(true);
    };
    sb.auth.onAuthStateChange(event=>{
      if(event==="SIGNED_OUT"){request++;location.reload()}
    });
    window.addEventListener("focus",()=>refresh());
    setInterval(()=>{if(!document.hidden)refresh()},15000);
  }

  async function refresh(clearFeedback=false){
    const generation=++request;
    if(preview&&!previewSlot.value)return;
    const result=await (preview?loadPreview():sb.rpc("get_my_driver_dispatches"));
    if(generation!==request)return;
    if(result.error){
      if(!preview&&result.error.code==="42501"){
        setDriverPresence(null);
        pushButton.hidden=true;
        teamButton.hidden=true;
        if(teamDialog.open)teamDialog.close();
      }
      previous=null;
      schedule.replaceChildren();
      dateLabel.textContent="";
      feedback.textContent=!preview&&result.error.code==="42501"
        ? "Sign in with a Driver account. Ask dispatch to check your account if you need access."
        : result.error.message;
      return;
    }
    if(!preview){setDriverPresence(result.data.driver);teamButton.hidden=!result.data.driver;setupPush();}
    render(result.data);
    refreshUnread();
    if(clearFeedback||feedback.textContent==="Loading dispatches…")feedback.textContent="";
  }

  async function updateStatus(job,status){
    if(preview||busy)return;
    setBusy(true);
    try{
      const result=await sb.rpc("update_my_driver_dispatch",{
        p_id:job.id,p_status:status,p_expected_status:job.status,p_message:null
      });
      feedback.textContent=result.error?.message||"Move #"+(job.move_number??"—")+" updated to "+status+".";
      await refresh();
    }finally{setBusy(false)}
  }

  async function departLeg(job,completed,destination){
    if(preview||busy)return;
    setBusy(true);
    try{
      const result=await sb.rpc("depart_my_driver_leg",{
        p_id:job.id,p_completed:completed,p_expected_status:job.status,p_expected_revision:job.revision
      });
      feedback.textContent=result.error?.message||"In Transit to "+destination+".";
      await refresh();
    }finally{setBusy(false)}
  }

  async function deliverStop(job,stop,location,pickup){
    if(preview||busy)return;
    setBusy(true);
    try{
      const result=await sb.rpc("deliver_my_driver_stop",{
        p_id:job.id,p_stop:stop,p_expected_revision:job.revision
      });
      feedback.textContent=result.error?.message||(pickup?"Picked up at ":"Delivered at ")+location+".";
      await refresh();
    }finally{setBusy(false)}
  }

  async function loadMessages(append=false){
    const moveNumber=selection?.move_number;
    if(moveNumber==null)return;
    const token=++historyRequest;
    olderMessages.disabled=true;
    historyFeedback.textContent="Loading messages…";
    const result=await sb.rpc(preview?"get_driver_preview_messages":"get_my_driver_messages",{
      ...(preview?{p_slot:previewSlot.value}:{}),
      p_before:append?historyCursor:null,p_move_number:moveNumber
    });
    if(token!==historyRequest||!dialog.open)return;
    olderMessages.disabled=false;
    if(result.error){historyFeedback.textContent=result.error.message;return}
    const rows=result.data.slice(0,50);
    const nodes=[...rows].reverse().map(row=>{
      const item=element("li","");
      const time=element("time",messageTime.format(new Date(row.created_at)));
      time.dateTime=row.created_at;
      item.append(time);
      if(row.dispatch_sender)item.append(element("strong"," From "+row.dispatch_sender));
      item.append(element("p",row.message));
      return item;
    });
    if(append){
      const height=historyList.scrollHeight,position=historyList.scrollTop;
      historyList.prepend(...nodes);
      historyList.scrollTop=position+historyList.scrollHeight-height;
    }else{
      historyList.replaceChildren(...nodes);
      historyList.scrollTop=historyList.scrollHeight;
    }
    historyCursor=rows.at(-1)?.id??null;
    olderMessages.hidden=result.data.length<=50;
    historyFeedback.textContent=historyList.children.length?"":"No messages yet.";
    const newestIncoming=rows.find(row=>row.dispatch_sender);
    if(!preview&&newestIncoming){
      const marked=await sb.rpc("mark_driver_move_read",{p_move_number:moveNumber,p_message_id:newestIncoming.id});
      if(!marked.error)refreshUnread();
    }
  }

  function openMessages(job){
    if(busy||job?.move_number==null)return;
    selection=job;
    messageForm.hidden=false;
    message.readOnly=preview;
    send.disabled=preview;
    get("driverMessageScope").textContent="Messages for Move #"+job.move_number;
    message.value="";
    messageFeedback.textContent=preview&&job?"Read-only preview.":"";
    historyList.replaceChildren();
    historyCursor=null;
    olderMessages.hidden=true;
    dialog.showModal();
    loadMessages();
  }

  olderMessages.onclick=()=>loadMessages(true);
  messageForm.onsubmit=async event=>{
    event.preventDefault();
    if(preview||busy||!selection||!message.value.trim())return;
    setBusy(true);
    messageFeedback.textContent="Sending…";
    try{
      const result=await sb.rpc("update_my_driver_dispatch",{
        p_id:selection.id,p_status:null,p_expected_status:null,p_message:message.value.trim()
      });
      if(result.error){messageFeedback.textContent=result.error.message;return}
      message.value="";
      messageFeedback.textContent="Sent to dispatch in Team Chat.";
      await loadMessages();
    }finally{setBusy(false)}
  };
  cancel.onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{historyRequest++});
  dialog.addEventListener("cancel",event=>{if(busy)event.preventDefault()});
  get("driverSignout").onclick=async()=>{
    await disablePush().catch(()=>{});
    const {error}=await sb.auth.signOut();
    if(error)feedback.textContent=error.message;
  };

  const {data:{session}}=await sb.auth.getSession();
  if(preview){await startPreview(session);return}
  const login=get("driverLogin");
  if(!session){
    feedback.textContent="";
    login.hidden=false;
    login.onsubmit=async event=>{
      event.preventDefault();
      const submit=login.querySelector('button[type="submit"]');
      submit.disabled=true;
      feedback.textContent="Signing in…";
      const {error}=await sb.auth.signInWithPassword({
        email:get("driverEmail").value.trim(),password:get("driverPassword").value
      });
      if(error){
        feedback.textContent=error.message;
        submit.disabled=false;
      }else location.reload();
    };
    return;
  }
  get("driverSignout").hidden=false;
  presenceUserId=session.user.id;
  sb.auth.onAuthStateChange((event)=>{
    if(event==="SIGNED_OUT"){
      request++;
      pageOpen=false;
      setDriverPresence(null);
      schedule.replaceChildren();
      location.reload();
    }
  });
  document.addEventListener("click",unlockChatAudio);
  document.addEventListener("keydown",unlockChatAudio);
  document.addEventListener("visibilitychange",()=>{
    resetChatMarker();
    syncPresence();
    if(!document.hidden)checkTeamChat();
  });
  window.addEventListener("pagehide",()=>{pageOpen=false;resetChatMarker();syncPresence()});
  window.addEventListener("pageshow",()=>{pageOpen=true;syncPresence();checkTeamChat()});
  checkTeamChat();
  setInterval(checkTeamChat,4000);
  await refresh(true);
  window.addEventListener("focus",()=>{if(!busy)refresh()});
  setInterval(()=>{if(!document.hidden&&!busy)refresh()},15000);
})();
