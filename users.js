(async()=>{
 await window.TransfersAccess.ready;
 if(!window.TransfersAccess.isAdmin())return;
 const c=window.TRANSFERS_CONFIG,sb=window.supabase.createClient(c.supabaseUrl,c.supabaseAnonKey);
 const rows=document.getElementById("userAccessRows"),message=document.getElementById("usersMessage");
 const signout=document.getElementById("signout");
 if(signout){signout.classList.remove("hidden");signout.onclick=async()=>{await sb.auth.signOut();location.replace("index.html")}}
 const session=(await sb.auth.getSession()).data.session;
 document.getElementById("me").textContent=session?.user?.email?.split("@")[0]||"";
 document.getElementById("email").textContent=session?.user?.email||"";
 const esc=v=>String(v??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]));


 const roles=["Admin","User","Vendor"],owner=window.TransfersAccess.role==="Owner";
 const canEditRole=role=>owner||(window.TransfersAccess.role==="Admin"&&["User","Vendor"].includes(role)&&window.TransfersAccess.can("view_permissions"));
 const canEditPermissions=owner||canEditRole("User");
 const permissionRows=document.getElementById("permissionsRows"),permissionsDialog=document.getElementById("permissionsDialog"),permissionMessage=document.getElementById("permissionsMessage"),savePermissions=document.getElementById("savePermissions");
 let catalog=[],draft=null,revision=null,dirty=false,saving=false;
 function renderPermissions(){
  let group="";
  permissionRows.innerHTML=catalog.map(feature=>{
   const heading=feature.group!==group?'<tr class="permission-group"><th colspan="4" scope="colgroup">'+esc(feature.group)+'</th></tr>':"";group=feature.group;
   return heading+'<tr><th scope="row">'+esc(feature.label)+'</th>'+roles.map(role=>{
    const locked=!canEditRole(role)||feature.fixed||(feature.adminOnly&&role!=="Admin");
    return '<td><input class="permission-check" type="checkbox" data-role="'+role+'" data-feature="'+esc(feature.key)+'"'+(draft[role][feature.key]?' checked':'')+(locked?' disabled':'')+' aria-label="'+esc(role+": "+feature.label)+'"></td>';
   }).join("")+'</tr>';
  }).join("");
  savePermissions.hidden=!canEditPermissions;savePermissions.disabled=!dirty||saving;
 }
 function setPermission(role,key,value,seen=new Set()){
  if(seen.has(key))return;seen.add(key);draft[role][key]=value;
  if(value){for(const parent of catalog.find(x=>x.key===key)?.dependencies||[])setPermission(role,parent,true,seen)}
  else{for(const child of catalog.filter(x=>x.dependencies?.includes(key)))setPermission(role,child.key,false,seen)}
 }
 permissionRows.addEventListener("change",event=>{
  if(saving||!event.target.matches(".permission-check")||!canEditRole(event.target.dataset.role))return;
  setPermission(event.target.dataset.role,event.target.dataset.feature,event.target.checked);dirty=true;permissionMessage.textContent="Unsaved changes.";renderPermissions();
 });
 async function loadPermissions(){
  permissionMessage.textContent="Loading permissions…";savePermissions.disabled=true;
  const r=await sb.rpc("get_transfer_role_permissions");
  if(r.error){permissionMessage.textContent=r.error.message;return}
  catalog=r.data.catalog;draft=r.data.roles;revision=r.data.revision;dirty=false;renderPermissions();
  permissionMessage.textContent=owner?"Change checkboxes, then Save Permissions. Sign out is always available; user administration remains limited to Admins.":"You can change User and Vendor permissions. Only the Owner can change Admin permissions.";
 }
 document.getElementById("permissionsButton").onclick=async()=>{if(!window.TransfersAccess.can("view_permissions"))return;permissionsDialog.showModal();await loadPermissions()};
 document.getElementById("closePermissions").onclick=()=>permissionsDialog.close();
 savePermissions.onclick=async()=>{
  if(!canEditPermissions||!dirty||saving)return;saving=true;renderPermissions();
  const r=await sb.rpc("save_transfer_role_permissions",{p_roles:draft,p_revision:revision});
  saving=false;if(r.error){permissionMessage.textContent=r.error.message;renderPermissions();return}
  await loadPermissions();permissionMessage.textContent="Permissions saved.";await window.TransfersAccess.refresh();
 };
 permissionsDialog.addEventListener("click",event=>{
  const rect=permissionsDialog.getBoundingClientRect();
  if(event.target===permissionsDialog&&(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom))permissionsDialog.close();
 });

 const vendorView=document.getElementById("vendorViewDialog");
 const vendorFields=document.getElementById("vendorViewFields"),vendorLocations=document.getElementById("vendorViewLocations");
 const fieldChecks=document.getElementById("vendorFieldChecks"),locationLists=[...vendorFields.querySelectorAll("[data-vendor-locations]")];
 const vendorMessage=document.getElementById("vendorViewMessage"),saveVendorView=document.getElementById("saveVendorView");
 const fieldLabels=[["move_number","Move number"],["scheduled_date","Scheduled date"],["scheduled_time","Scheduled time"],["pickup","Pickup locations"],["drop","Drop locations"],["docks","Dock numbers"],["stop_type","Pickup / Drop labels"],["order_status","Load status"],["eta","ETA"],["status_actions","Loading / Loaded buttons"]];
 let editingVendor=null;
 document.getElementById("closeVendorView").onclick=()=>vendorView.close();
 rows.addEventListener("click",async event=>{
  const button=event.target.closest("[data-vendor-view]");
  if(!button||!window.TransfersAccess.can("manage_users"))return;
  const row=button.closest("tr");
  const vendor={id:row.dataset.userId};
  editingVendor=vendor;
  document.getElementById("vendorViewAccount").textContent=row.cells[0].textContent;
  fieldChecks.replaceChildren();
  locationLists.forEach(list=>{list.replaceChildren();list.closest("details").open=false;});
  vendorFields.disabled=vendorLocations.disabled=saveVendorView.disabled=true;
  vendorMessage.textContent="Loading Vendor View…";
  vendorView.showModal();
  const {data,error}=await sb.rpc("get_vendor_view_editor",{p_vendor:vendor.id});
  if(editingVendor!==vendor||!vendorView.open)return;
  if(error){vendorMessage.textContent=error.message;return;}
  const checkbox=(value,label,checked)=>'<label><input type="checkbox" value="'+esc(value)+'"'+(checked?' checked':'')+'> '+esc(label)+'</label>';
  fieldChecks.innerHTML=fieldLabels.map(([key,label])=>checkbox(key,label,!data.hidden_fields.includes(key))).join("");
  for(const input of vendorFields.querySelectorAll('input[value^="build_"]'))input.checked=!data.hidden_fields.includes(input.value);
  for(const list of locationLists){
   const permission=list.dataset.vendorLocations==="pickup"?"pickup_allowed":"drop_allowed";
   list.innerHTML=data.locations.map(location=>checkbox(location.name,location.name,location[permission])).join("");
  }
  vendorFields.disabled=vendorLocations.disabled=saveVendorView.disabled=false;
  vendorMessage.textContent="";
 });
 saveVendorView.onclick=async()=>{
  if(saveVendorView.disabled||!editingVendor)return;
  const vendor=editingVendor;
  const unchecked=(container,selector)=>Array.from(container.querySelectorAll(selector),input=>input.value);
  const hidden=[...unchecked(fieldChecks,"input:not(:checked)"),...unchecked(vendorFields,'input[value^="build_"]:not(:checked)')];
  const blocked=Object.fromEntries(locationLists.map(list=>[
   list.dataset.vendorLocations,unchecked(list,"input:not(:checked)")
  ]));
  vendorFields.disabled=vendorLocations.disabled=saveVendorView.disabled=true;
  vendorMessage.textContent="Saving Vendor View…";
  try{
   const {error}=await sb.rpc("save_vendor_view_editor",{p_vendor:vendor.id,p_hidden:hidden,p_pickup_blocked:blocked.pickup,p_drop_blocked:blocked.drop});
   if(editingVendor===vendor&&vendorView.open)vendorMessage.textContent=error?error.message:"Vendor View saved.";
  }finally{
   if(editingVendor===vendor)vendorFields.disabled=vendorLocations.disabled=saveVendorView.disabled=false;
  }
 };

 const groupKind=role=>["Driver","Vendor"].includes(role)?"company":["Admin","User"].includes(role)?"department":"";
 const groupLabels={company:"Company",department:"Department"};
 const groupDialog=document.getElementById("userGroupDialog"),groupName=document.getElementById("userGroupName");
 const groupNotice=document.getElementById("userGroupMessage"),saveGroup=document.getElementById("saveUserGroup");
 let userGroups={},editingGroup=null;
 document.getElementById("closeUserGroup").onclick=()=>groupDialog.close();
 rows.addEventListener("click",event=>{
  const button=event.target.closest("[data-edit-group]");
  if(!button)return;
  const row=button.closest("tr"),kind=button.dataset.editGroup,id=row.dataset.userId;
  editingGroup={id,kind};
  document.getElementById("userGroupTitle").textContent="Edit "+groupLabels[kind].toLowerCase();
  document.getElementById("userGroupLabel").textContent=groupLabels[kind];
  document.getElementById("userGroupAccount").textContent=row.cells[0].textContent;
  const names=new Set(Object.values(userGroups).map(group=>group[kind]).filter(Boolean));
  document.getElementById("userGroupSuggestions").replaceChildren(...[...names].sort().map(name=>new Option(name,name)));
  groupName.value=userGroups[id]?.[kind]||"";
  groupNotice.textContent="";
  saveGroup.disabled=false;
  groupDialog.showModal();
  groupName.focus();
 });
 document.getElementById("userGroupForm").onsubmit=async event=>{
  event.preventDefault();
  const account=editingGroup;
  if(!account||saveGroup.disabled)return;
  const kind=account.kind;
  const input=groupName.value.trim();
  const existing=Object.values(userGroups).map(group=>group[kind]).find(name=>name?.toLowerCase()===input.toLowerCase());
  saveGroup.disabled=true;
  groupNotice.textContent="Saving…";
  try{
   const {error}=await sb.rpc("set_transfer_user_group",{p_user_id:account.id,p_kind:kind,p_name:existing||input});
   if(error){if(editingGroup===account)groupNotice.textContent=error.message;return;}
   if(editingGroup===account&&groupDialog.open)groupDialog.close();
   await load();
  }catch{if(editingGroup===account)groupNotice.textContent="Could not save the group.";}
  finally{if(editingGroup===account)saveGroup.disabled=false;}
 };

 async function load(){
  if(!window.TransfersAccess.can("manage_users"))return;
  message.textContent="Loading users…";
  const r=await sb.rpc("list_transfer_users");
  if(r.error){message.textContent=r.error.message;rows.innerHTML="";return}
  const [driverOptions,groupResult]=await Promise.all([
   sb.rpc("get_driver_account_options"),sb.rpc("get_transfer_user_groups")
  ]);
  userGroups=groupResult.data||{};
  const {slots=[],assignments={}}=driverOptions.data||{};
  const roleOrder=["Owner","Admin","User","Driver","Vendor"];
  const groups=new Map(roleOrder.map(role=>[role,[]]));
  for(const user of r.data||[]){
   const role=user.role||"Unassigned";
   if(!groups.has(role))groups.set(role,[]);
   groups.get(role).push(user);
  }
  const renderUser=u=>{
   const locked=u.role==="Owner"||u.id===window.TransfersAccess.userId;
   const kind=groupKind(u.role);
   const group=kind&&!groupResult.error?'<button type="button" data-edit-group="'+kind+'" aria-label="Edit '+kind+' for '+esc(u.email)+'">'+esc(userGroups[u.id]?.[kind]||"Set "+kind)+'</button>':"";
   return '<tr data-user-id="'+esc(u.id)+'"><td>'+esc(u.email)+'</td><td class="user-display-name">'+esc(u.display_name)+'</td><td>'+(locked?esc(u.role)+(u.role==="Owner"?' · Protected':' · Your account'):'<select aria-label="Role for '+esc(u.email)+'"><option value="Vendor"'+(u.role==="Vendor"?' selected':'')+'>Vendor</option><option value="User"'+(u.role==="User"?' selected':'')+'>User</option><option value="Admin"'+(u.role==="Admin"?' selected':'')+'>Admin</option></select>')+'</td><td>'+group+'</td><td>'+(locked?'':'<button type="button" data-save-role>Save</button>')+(u.role==="Vendor"||!u.role?' <button type="button" data-vendor-view>Vendor View</button>':'')+'</td></tr>';
  };
  const renderGroup=(name,users)=>'<tr class="user-group-heading"><th colspan="5">'+esc(name)+' · '+users.length+'</th></tr>'
   +users.map(renderUser).join("");
  rows.innerHTML=[...groups].filter(([,users])=>users.length).map(([role,users])=>{
   users.sort((a,b)=>String(a.email||"").localeCompare(String(b.email||"")));
   const heading='<tr class="user-role-heading"><th colspan="5">'+esc(role)+' · '+users.length+'</th></tr>';
   const kind=groupKind(role);
   if(!kind||groupResult.error)return heading+users.map(renderUser).join("");
   const subgroups=new Map();
   for(const user of users){
    const name=userGroups[user.id]?.[kind]||"";
    const key=name.toLowerCase();
    if(!subgroups.has(key))subgroups.set(key,{name,users:[]});
    subgroups.get(key).users.push(user);
   }
   return heading+[...subgroups.values()].sort((a,b)=>Number(!a.name)-Number(!b.name)||a.name.localeCompare(b.name))
    .map(group=>renderGroup(group.name||("No "+kind),group.users)).join("");
  }).join("");
  for(const row of rows.querySelectorAll("tr[data-user-id]")){
   const role=row.querySelector("select");
   if(!role||driverOptions.error)continue;
   const user=r.data.find(u=>u.id===row.dataset.userId);
   const assigned=assignments[user.id];
   role.add(new Option("Driver","Driver",false,user.role==="Driver"));
   const slot=document.createElement("select");
   slot.setAttribute("aria-label","Driver column for "+user.email);
   slot.add(new Option("Choose driver column",""));
   for(const name of new Set([...slots,...(assigned?[assigned]:[])])){
    slot.add(new Option(name,name,false,name===assigned));
   }
   slot.value=assigned||"";
   slot.dataset.driverSlot="";
   role.after(slot);
   const toggle=()=>{slot.hidden=role.value!=="Driver"};
   role.addEventListener("change",toggle);
   toggle();
  }
  rows.querySelectorAll("[data-save-role]").forEach(button=>button.onclick=async()=>{
   const row=button.closest("tr");button.disabled=true;
   const role=row.querySelector("select").value;
   const slot=row.querySelector("[data-driver-slot]")?.value;
   const r=role==="Driver"
    ? await sb.rpc("assign_transfer_driver_account",{p_user_id:row.dataset.userId,p_driver_slot:slot})
    : await sb.rpc("set_transfer_user_role",{p_user_id:row.dataset.userId,p_role:role});
   button.disabled=false;
   if(r.error){message.textContent=r.error.message;return}
   await load();message.textContent="Role saved.";
  });
  message.textContent=groupResult.error?"Could not load companies and departments: "+groupResult.error.message:(r.data||[]).length+" registered users";
 }
 document.getElementById("refreshUsers").onclick=load;
 if(window.TransfersAccess.can("manage_users"))await load();else{document.querySelector(".user-access-table")?.setAttribute("hidden","");message.textContent="User management is disabled for your role.";document.getElementById("refreshUsers").hidden=true}
})();
