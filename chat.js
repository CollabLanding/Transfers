(()=>{
  const C=window.TRANSFERS_CONFIG||{};
  const list=document.getElementById("chatList");
  const form=document.getElementById("chatForm");
  const input=document.getElementById("chatInput");
  const send=document.getElementById("chatSend");
  const note=document.getElementById("chatNote");
  const clearButton=document.getElementById("clearChat");
  const emojiToggle=document.getElementById("chatEmojiToggle");
  const emojiPicker=document.getElementById("chatEmojiPicker");
  const ADMIN_EMAIL="psaverchenko@collectfanatics.com";

  if(!list||!form||!input||!send)return;

  const resizeHandle=document.getElementById("chatResize");
  const history=document.getElementById("chatHistory");
  const setChatResizeAccount=setupChatResize();
  function setupChatResize(){
    if(!resizeHandle||!history)return ()=>{};
    const min=Number(resizeHandle.getAttribute("aria-valuemin"));
    const max=Number(resizeHandle.getAttribute("aria-valuemax"));
    const defaultHeight=Number(resizeHandle.getAttribute("aria-valuenow"));
    let accountId=null,drag;
    const storageKey=()=>"transfers-chat-height:"+accountId;
    const saveHeight=()=>{
      if(!accountId)return;
      try{localStorage.setItem(storageKey(),resizeHandle.getAttribute("aria-valuenow"))}catch{}
    };
    const setHeight=height=>{
      const pinned=list.scrollHeight-list.scrollTop-list.clientHeight<=2;
      const size=Math.min(max,Math.max(min,Math.round(height)));
      history.style.height=size+"px";
      resizeHandle.setAttribute("aria-valuenow",String(size));
      if(pinned)list.scrollTop=list.scrollHeight;
    };
    resizeHandle.addEventListener("pointerdown",event=>{
      if(!event.isPrimary||event.button!==0)return;
      drag={id:event.pointerId,y:event.clientY,height:history.offsetHeight};
      resizeHandle.setPointerCapture(event.pointerId);
    });
    resizeHandle.addEventListener("pointermove",event=>{
      if(drag?.id===event.pointerId)setHeight(drag.height+drag.y-event.clientY);
    });
    resizeHandle.addEventListener("lostpointercapture",event=>{
      if(drag?.id!==event.pointerId)return;
      if(history.offsetHeight!==drag.height)saveHeight();
      drag=null;
    });
    resizeHandle.addEventListener("keydown",event=>{
      const height=history.offsetHeight;
      const sizes={ArrowUp:height+16,ArrowDown:height-16,Home:min,End:max};
      if(!Object.hasOwn(sizes,event.key))return;
      event.preventDefault();
      setHeight(sizes[event.key]);
      saveHeight();
    });
    return id=>{
      if(accountId===id)return;
      accountId=id;
      drag=null;
      let height=defaultHeight;
      if(accountId){
        try{
          const saved=Number(localStorage.getItem(storageKey()));
          if(Number.isInteger(saved)&&saved>=min&&saved<=max)height=saved;
        }catch{}
      }
      setHeight(height);
    };
  }

  function esc(s){
    return String(s??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]));
  }
  function emailName(email){
    return String(email||"User").split("@")[0]||"User";
  }

  if(!C.supabaseUrl||!C.supabaseAnonKey||!window.supabase){
    list.innerHTML='<div class="chat-empty">Chat is available in Live mode.</div>';
    form.classList.add("hidden");
    clearButton?.classList.add("hidden");
    return;
  }

  const sb=window.supabase.createClient(C.supabaseUrl,C.supabaseAnonKey);
  let currentUser=null,displayName="User",messages=[],channel=null,audioCtx=null;
  const jobDialog=document.getElementById("jobMessageDialog");
  const jobForm=document.getElementById("jobMessageForm");
  const jobText=document.getElementById("jobMessageText");
  const jobFeedback=document.getElementById("jobMessageFeedback");
  const jobSend=jobForm?.querySelector('button[type="submit"]');
  let jobRecipient=null;
  if(jobDialog&&jobForm&&jobText&&jobFeedback&&jobSend){
    document.getElementById("jobMessages").onclick=()=>{
      if(!currentUser||!window.TransfersAccess.can("chat")||!window.TransfersAccess.can("view_board"))return;
      const id=document.getElementById("editId").value;
      const driver=document.getElementById("driver").value;
      if(!id||!driver)return;
      jobRecipient={id,driver};
      jobText.value="";
      jobFeedback.textContent="";
      document.getElementById("jobMessageRecipient").textContent=
        document.getElementById("formTitle").textContent+" · "+driver;
      jobDialog.showModal();
      jobText.focus();
    };
    document.getElementById("jobMessageClose").onclick=()=>jobDialog.close();
    jobForm.onsubmit=async event=>{
      event.preventDefault();
      const content=jobText.value.trim();
      if(!content||!jobRecipient||jobSend.disabled)return;
      const recipient=jobRecipient;
      jobSend.disabled=true;
      jobText.disabled=true;
      jobFeedback.textContent="Sending…";
      try{
        const {error}=await sb.rpc("send_driver_job_message",{p_job:recipient.id,p_driver:recipient.driver,p_message:content});
        if(error)throw error;
        if(jobRecipient===recipient){
          jobText.value="";
          jobFeedback.textContent="Sent to "+recipient.driver+".";
        }
      }catch(error){
        if(jobRecipient===recipient)jobFeedback.textContent=error.message||"Could not send message.";
      }finally{
        jobSend.disabled=false;
        jobText.disabled=false;
      }
    };
  }
  const typing=window.ChatTyping.create({client:sb,input,form,anchor:note,getUser:()=>currentUser,canChat:()=>window.TransfersAccess.can("chat"),name:()=>displayName,channelName:"transfers-chat-typing"});

  function unlockAudio(){
    try{
      const AC=window.AudioContext||window.webkitAudioContext;
      if(!AC)return;
      if(!audioCtx)audioCtx=new AC();
      if(audioCtx.state==="suspended")audioCtx.resume();
    }catch(_err){}
  }

  function playIncomingDing(){
    const volume=(window.TransferPageSettings?.get("volume",currentUser?.id)??100)/100;
    if(!volume)return;
    try{
      unlockAudio();
      if(!audioCtx||audioCtx.state!=="running")return;
      const now=audioCtx.currentTime;
      for(const [frequency,level,duration] of [[880,.14,.30],[1320,.055,.22]]){
        const tone=audioCtx.createOscillator();
        const gain=audioCtx.createGain();
        tone.frequency.value=frequency;
        gain.gain.setValueAtTime(.0001,now);
        gain.gain.linearRampToValueAtTime(level*volume,now+.012);
        gain.gain.exponentialRampToValueAtTime(.0001,now+duration);
        tone.connect(gain);
        gain.connect(audioCtx.destination);
        tone.start(now);
        tone.stop(now+duration);
      }
    }catch(_err){}
  }

  document.addEventListener("pointerdown",unlockAudio,{once:true});
  document.addEventListener("keydown",unlockAudio,{once:true});

  let driverReply=null;
  const replyBanner=document.createElement("div");
  replyBanner.hidden=true;
  const replyLabel=document.createElement("span");
  const cancelReply=document.createElement("button");
  cancelReply.type="button";
  cancelReply.textContent="Cancel";
  cancelReply.className="chat-reply-cancel";
  replyBanner.append(replyLabel," ",cancelReply);
  form.before(replyBanner);
  function setDriverReply(row){
    driverReply=row;
    replyBanner.hidden=!row;
    replyLabel.textContent=row?"Replying to "+(row.user_name||"driver")+" · "+row.message.split(" · ")[0]:"";
  }
  cancelReply.onclick=()=>setDriverReply(null);
  list.addEventListener("click",event=>{
    const action=event.target.closest("[data-reply-driver]");
    if(!action||send.disabled)return;
    const row=messages.find(item=>String(item.id)===action.dataset.replyDriver);
    if(row){setDriverReply(row);input.focus()}
  });

  function render(){
    if(!messages.length){
      list.innerHTML='<div class="chat-empty">No messages yet.<br>Start the conversation.</div>';
      return;
    }
    list.innerHTML=messages.map(row=>{
      const when=new Date(row.created_at);
      const time=Number.isFinite(when.getTime())?when.toLocaleTimeString([],{hour:"numeric",minute:"2-digit"}):"";
      const who=row.user_name||emailName(row.user_email);
      const move=!row.user_email&&!row.driver_reply_to&&row.message.match(/^(Move #[0-9]+) · /);
      const text=move
        ? '<strong>'+esc(move[1])+'</strong> <button type="button" class="chat-driver-reply" data-reply-driver="'+esc(row.id)+'" aria-label="Reply to driver for '+esc(move[1])+'"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6 4 11l5 5M4 11h9a6 6 0 0 1 6 6v1"/></svg></button> · '+esc(row.message.slice(move[0].length))
        : (row.driver_reply_move?'<strong>'+esc(row.driver_reply_move)+'</strong> · ':"")+esc(row.message);
      return '<div class="chat-message" data-chat-id="'+esc(row.id)+'"><div class="chat-meta"><span class="chat-user">'+esc(who)+'</span><span class="chat-time">'+esc(time)+'</span></div><div class="chat-text">'+text+'</div></div>';
    }).join("");
    requestAnimationFrame(()=>{list.scrollTop=list.scrollHeight});
  }

  function upsert(row){
    if(!row||row.id==null)return;
    const i=messages.findIndex(m=>String(m.id)===String(row.id));
    if(i>=0)messages[i]=row;else messages.push(row);
    messages.sort((a,b)=>Date.parse(a.created_at||0)-Date.parse(b.created_at||0));
    if(messages.length>100)messages=messages.slice(-100);
    render();
  }

  function removeMessage(row){
    if(!row||row.id==null)return;
    messages=messages.filter(m=>String(m.id)!==String(row.id));
    render();
  }

  async function load(){
    const {data,error}=await sb.from("transfer_chat_messages")
      .select("id,user_id,user_name,user_email,message,created_at,driver_reply_to,driver_reply_move")
      .order("created_at",{ascending:false})
      .limit(100);
    if(error){
      messages=[];
      render();
      note.textContent="Chat needs the latest Supabase migration.";
      return false;
    }
    note.textContent="";
    messages=(data||[]).slice().reverse();
    render();
    return true;
  }

  async function start(session){
    await window.TransfersAccess.ready;
    await window.TransfersAccess.refresh(session);
    if(!window.TransfersAccess.can("chat"))session=null;
    if(currentUser?.id!==session?.user?.id)setDriverReply(null);
    currentUser=session?.user||null;
    setChatResizeAccount(currentUser?.id??null);
    if(!currentUser){
      jobDialog?.close();
      jobRecipient=null;
      await typing.stop();
      list.innerHTML='<div class="chat-empty">Sign in to use Team Chat.</div>';
      form.classList.add("hidden");
      clearButton?.classList.add("hidden");
      if(channel){await sb.removeChannel(channel);channel=null}
      return;
    }

    form.classList.remove("hidden");
    const isAdmin=window.TransfersAccess.can("clear_chat");
    clearButton?.classList.toggle("hidden",!isAdmin);

    displayName=emailName(currentUser.email);
    const profile=await sb.from("profiles").select("display_name").eq("id",currentUser.id).maybeSingle();
    if(!profile.error&&profile.data?.display_name)displayName=profile.data.display_name;

    await typing.start(currentUser);
    const ok=await load();
    if(!ok)return;

    if(channel)await sb.removeChannel(channel);
    channel=sb.channel("transfers-team-chat")
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"transfer_chat_messages"},payload=>{
        const row=payload.new;
        const fromSomeoneElse=String(row?.user_id||"")!==String(currentUser?.id||"");
        upsert(row);
        if(fromSomeoneElse)playIncomingDing();
      })
      .on("postgres_changes",{event:"DELETE",schema:"public",table:"transfer_chat_messages"},payload=>removeMessage(payload.old))
      .subscribe();
  }

  const CHAT_EMOJIS=["😀","😂","🤣","😅","😊","😍","😘","😎","🤔","😐","🙄","😢","😡","😱","👍","👎","👏","🙌","🙏","💪","✅","❌","⚠️","🔥","❤️","💯","🎉","🚚","📦","🛻","👀","⭐","💥","⏰","🟢","🟡","🔴"];

  let emojiStart=0,emojiEnd=0;
  function closeEmojiPicker(){
    emojiPicker?.classList.add("hidden");
    emojiToggle?.setAttribute("aria-expanded","false");
  }
  function insertEmoji(emoji){
    if(!emojiPicker||!emojiToggle)return;
    const start=Math.max(0,Number.isFinite(emojiStart)?emojiStart:input.selectionStart||0);
    const end=Math.max(start,Number.isFinite(emojiEnd)?emojiEnd:input.selectionEnd||start);
    const next=input.value.slice(0,start)+emoji+input.value.slice(end);
    if(next.length>500)return;
    input.value=next;
    typing.activity();
    const caret=start+emoji.length;
    input.focus();
    input.setSelectionRange(caret,caret);
    emojiStart=caret;emojiEnd=caret;
    closeEmojiPicker();
  }
  if(emojiToggle&&emojiPicker){
    CHAT_EMOJIS.forEach(emoji=>{
      const button=document.createElement("button");
      button.type="button";
      button.className="chat-emoji";
      button.textContent=emoji;
      button.setAttribute("role","menuitem");
      button.setAttribute("aria-label",emoji);
      button.addEventListener("mousedown",e=>e.preventDefault());
      button.addEventListener("click",()=>insertEmoji(emoji));
      emojiPicker.appendChild(button);
    });
    emojiToggle.addEventListener("click",()=>{
      emojiStart=input.selectionStart||input.value.length;
      emojiEnd=input.selectionEnd||emojiStart;
      const opening=emojiPicker.classList.toggle("hidden");
      emojiToggle.setAttribute("aria-expanded",String(!opening));
      if(!opening)input.focus();
    });
    ["select","input"].forEach(event=>{
      input.addEventListener(event,()=>{
        emojiStart=input.selectionStart||0;
        emojiEnd=input.selectionEnd||emojiStart;
      });
    });
    document.addEventListener("pointerdown",e=>{
      if(!emojiPicker.contains(e.target)&&e.target!==emojiToggle)closeEmojiPicker();
    });
    document.addEventListener("keydown",e=>{
      if(e.key==="Escape"&&!emojiPicker.classList.contains("hidden"))closeEmojiPicker();
    });
  }

  form.addEventListener("submit",async e=>{
    e.preventDefault();
    const message=input.value.trim();
    if(!message||!currentUser)return;

    send.disabled=true;
    input.disabled=true;
    note.textContent="Sending…";

    const {data,error}=await sb.from("transfer_chat_messages").insert({
      user_id:currentUser.id,
      user_name:displayName,
      user_email:currentUser.email||"",
      message,
      driver_reply_to:driverReply?.id??null
    }).select("id,user_id,user_name,user_email,message,created_at,driver_reply_to,driver_reply_move").single();

    send.disabled=false;
    input.disabled=false;

    if(error){
      note.textContent="Could not send: "+error.message;
      input.focus();
      return;
    }

    input.value="";
    setDriverReply(null);
    note.textContent="";
    upsert(data);
    input.focus();
  });

  clearButton?.addEventListener("click",async()=>{
    if(!currentUser||!window.TransfersAccess.can("clear_chat"))return;
    if(!confirm("Clear all Team Chat messages? This cannot be undone."))return;

    clearButton.disabled=true;
    note.textContent="Clearing chat…";
    const {error}=await sb.rpc("clear_transfer_chat");
    clearButton.disabled=false;

    if(error){
      note.textContent="Could not clear chat: "+error.message;
      return;
    }

    messages=[];
    render();
    note.textContent="";
  });

  input.addEventListener("keydown",e=>{
    if(e.key==="Enter"&&!e.shiftKey){
      e.preventDefault();
      form.requestSubmit();
    }
  });

  document.addEventListener("transfer-access-changed",()=>{if(!window.TransfersAccess.can("chat")){currentRoleLost()} });
  function currentRoleLost(){typing.stop();currentUser=null;setChatResizeAccount(null);if(channel){sb.removeChannel(channel);channel=null}list.innerHTML="";}
  sb.auth.getSession().then(({data})=>start(data?.session||null));
  sb.auth.onAuthStateChange((_event,session)=>start(session));
})();