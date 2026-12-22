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
