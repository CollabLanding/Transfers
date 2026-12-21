window.createTransferTrailerPicker=(root,loadCatalog)=>{
  const input=root.querySelector("input"),list=root.querySelector('[role="listbox"]');
  const message=root.querySelector('[role="status"]');
  let selected="",catalog=[],loadedAt=0,request=null,query="",active=-1,failed=false;
  const isOpen=()=>!list.hidden;
  function close(){
    list.hidden=true;
    input.setAttribute("aria-expanded","false");
    input.removeAttribute("aria-activedescendant");
    input.value=selected;
    active=-1;
    message.textContent="";
  }
  function choose(value){
    selected=value;
    close();
  }
  function matchingTrailer(){
    return query&&catalog.find(number=>number.toLowerCase()===query.toLowerCase());
  }
  function render(){
    if(!isOpen())return;
    const matches=catalog.filter(number=>number.toLowerCase().includes(query.toLowerCase()));
    const values=query?matches:["",...matches];
    if(active>=values.length)active=-1;
    list.replaceChildren(...values.map((value,index)=>{
      const option=document.createElement("li");
      option.id="transferTrailerOption"+index;
      option.dataset.value=value;
      option.setAttribute("role","option");
      option.setAttribute("aria-selected",String(index===active));
      option.textContent=value||"No trailer";
      return option;
    }));
    if(active<0)input.removeAttribute("aria-activedescendant");
    else{
      const option=list.children[active];
      input.setAttribute("aria-activedescendant",option.id);
      option.scrollIntoView({block:"nearest"});
    }
    message.textContent=request?"Loading trailers…":failed?"Could not load trailers. Close and reopen to retry.":matches.length?"":"No matching trailers.";
  }
  function open(){
    if(isOpen())return;
    query="";
    active=-1;
    list.hidden=false;
    input.setAttribute("aria-expanded","true");
    if(!request&&Date.now()-loadedAt>30000){
      failed=false;
      request=Promise.resolve().then(loadCatalog).then(data=>{
        catalog=Array.isArray(data)?data.filter(number=>typeof number==="string"):[];
        loadedAt=Date.now();
      }).catch(()=>{failed=true}).finally(()=>{request=null;render()});
    }
    render();
  }
  input.addEventListener("focus",()=>{input.select();open()});
  input.addEventListener("click",open);
  input.addEventListener("input",()=>{open();query=input.value.trim();active=-1;render()});
  input.addEventListener("keydown",event=>{
    if(event.key==="Escape"&&isOpen()){event.preventDefault();event.stopPropagation();close();return}
    if(event.key==="ArrowDown"||event.key==="ArrowUp"){
      event.preventDefault();
      open();
      if(!list.children.length)return;
      active=event.key==="ArrowDown"?Math.min(active+1,list.children.length-1):active<0?list.children.length-1:Math.max(active-1,0);
      render();
    }else if(event.key==="Enter"&&isOpen()){
      event.preventDefault();
      const option=list.children[active];
      const exact=matchingTrailer();
      if(option)choose(option.dataset.value);
      else if(exact)choose(exact);
    }
  });
  list.addEventListener("pointerdown",event=>{
    if(event.target.closest('[role="option"]'))event.preventDefault();
  });
  list.addEventListener("click",event=>{
    const option=event.target.closest('[role="option"]');
    if(option)choose(option.dataset.value);
  });
  input.addEventListener("blur",()=>{
    const exact=isOpen()&&matchingTrailer();
    if(exact)choose(exact);
    else close();
  });
  return {load(value,visible){selected=value||"";root.hidden=!visible;close()},value:()=>selected||null};
};
