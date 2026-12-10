/* Transfers board display and sound preferences, saved per account on this browser. */
(()=>{
 const defaults={volume:100,zoom:100,packingPasteHeight:150};
 const ranges={volume:[0,100],zoom:[75,150],packingPasteHeight:[96,2000]};
 const key=(name,id)=>"transfers-page-"+name+":"+id;
 const valid=(name,value)=>Number.isInteger(value)&&value>=ranges[name][0]&&value<=ranges[name][1];
 window.TransferPageSettings={
  get(name,id){
   try{
    const saved=id?localStorage.getItem(key(name,id)):null;
    if(saved!==null&&valid(name,Number(saved)))return Number(saved);
   }catch{}
   return defaults[name];
  },
  set(name,id,value){
   if(!id||!valid(name,value))return false;
   try{localStorage.setItem(key(name,id),String(value))}catch{return false}
   document.dispatchEvent(new CustomEvent("transfer-page-setting-changed",{detail:{name,id}}));
   return true;
  }
 };
})();
