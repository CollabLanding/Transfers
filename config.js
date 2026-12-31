window.TRANSFERS_CONFIG = {
  supabaseUrl: "https://nqdadzlvtmsybcnntkny.supabase.co",
  supabaseAnonKey: "sb_publishable_1p6DHlwjQ2Wn7tVDCJYMsg_hW7sx5tP"
};

window.watchLatestBoardSession=function(client,clearDeviceSession){
  if(!client)return;
  let checking=false;
  async function check(){
    if(checking||document.hidden)return;
    checking=true;
    try{
      const {data:{session}}=await client.auth.getSession();
      if(!session)return;
      const result=await client.rpc("is_latest_board_session");
      const replaced=result.error?.code==="PT403"&&result.error.message==="Board session replaced";
      if(!replaced&&(result.error||result.data!==false))return;
      const {data:{session:current}}=await client.auth.getSession();
      if(current?.access_token!==session.access_token)return;
      clearDeviceSession?.();
      await client.removeAllChannels();
      await client.auth.signOut({scope:"local"});
    }catch(error){console.warn("Could not check sign-in session.",error?.name||"Error");}
    finally{checking=false;}
  }
  client.auth.onAuthStateChange((event,session)=>{
    if(session&&(event==="SIGNED_IN"||event==="INITIAL_SESSION"))setTimeout(check,0);
  });
  document.addEventListener("visibilitychange",check);
  setInterval(check,8000);
  void check();
};

(() => {
  const provider=window.supabase;
  if(!provider)return;
  const createClient=provider.createClient.bind(provider);
  const preferenceKey="transfers-tab-only-session";
  const authKey="sb-"+new URL(window.TRANSFERS_CONFIG.supabaseUrl).hostname.split(".")[0]+"-auth-token";
  const tabOnly=()=>sessionStorage.getItem(preferenceKey)==="true";
  const currentStorage=()=>tabOnly()?sessionStorage:localStorage;
  const storage={
    getItem(key){return currentStorage().getItem(key);},
    setItem(key,value){
      const selected=currentStorage();
      selected.setItem(key,value);
      if(key===authKey)(selected===sessionStorage?localStorage:sessionStorage).removeItem(key);
    },
    removeItem(key){currentStorage().removeItem(key);}
  };
  window.setTransfersSessionPersistence=remember=>{
    const previous=!tabOnly();
    if(remember)sessionStorage.removeItem(preferenceKey);
    else sessionStorage.setItem(preferenceKey,"true");
    return previous;
  };
  window.supabase={
    ...provider,
    createClient(url,key,options={}){
      if(url!==window.TRANSFERS_CONFIG.supabaseUrl||options.auth?.storage||options.auth?.persistSession===false)
        return createClient(url,key,options);
      return createClient(url,key,{...options,auth:{...options.auth,storage}});
    }
  };
})();
