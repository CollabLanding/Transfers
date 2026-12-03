const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/packing-slip.js','utf8');
const values={origin:'Sunnyvale 100',additionalStop:'BestPress',additionalStop2:'Brodnax 875',destination:'Sunnyvale 100',date:'2026-12-03',job:'658'};
const locationAddresses=[
 {name:'Sunnyvale 100',address:'100 Planters Rd',city:'Sunnyvale',state:'TX'},
 {name:'BestPress',address:'4201 Airborn Drive',city:'Addison',state:'TX 75001'},
 {name:'Brodnax 875',address:'875 Regal Row',city:'Dallas',state:'TX'}
];
const c=vm.createContext({$:id=>({value:values[id]}),esc:String,locationAddresses,readBol:()=>({})});
vm.runInContext(source.slice(source.indexOf(' const routeFields'),source.indexOf(' function updateButton')),c);
vm.runInContext(source.slice(source.indexOf(' function printBolHeader'),source.indexOf(' function valueInput')),c);
vm.runInContext(source.slice(source.indexOf(' function populateAddresses'),source.indexOf(' $("openPackingSlip").onclick')),c);
const addressBlock=names=>{
 const fields=names.map(textContent=>({textContent}));
 return {fields,children:fields.map(field=>({querySelector:()=>field}))};
};
for(const [stop,from,to] of [[0,0,1],[1,1,2],[2,2,0]]){
 c.stop=stop;
 const sender=locationAddresses[from],recipient=locationAddresses[to];
 const header=vm.runInContext('printBolHeader(legForStop(stop),route())',c);
 assert(header.includes('<strong>From:</strong><span class="bol-field">'+sender.name+'</span>'));
 assert(header.includes('<strong>Consigned to:</strong><span class="bol-field">'+recipient.name+'</span>'));
 assert(header.includes('Sunnyvale 100 → BestPress → Brodnax 875 → Sunnyvale 100'));
 const fromBlock=addressBlock(['Old sender','Old street','Old city']);
 const toBlock=addressBlock(['Old recipient','Old street','Old city']);
 const at={textContent:'Old sender'};
 c.section={dataset:{},querySelectorAll:()=>[toBlock,fromBlock],querySelector:()=>at};
 vm.runInContext('populateAddresses(section,legForStop(stop))',c);
 assert.deepEqual(fromBlock.fields.map(f=>f.textContent),[sender.name,sender.address,sender.city+', '+sender.state]);
 assert.deepEqual(toBlock.fields.map(f=>f.textContent),[recipient.name,recipient.address,recipient.city+', '+recipient.state]);
 assert.equal(at.textContent,sender.name);
 fromBlock.fields[1].textContent='Edited street for the same sender';
 toBlock.fields[1].textContent='Edited street for the same recipient';
 vm.runInContext('populateAddresses(section,legForStop(stop))',c);
 assert.equal(fromBlock.fields[1].textContent,'Edited street for the same sender');
 assert.equal(toBlock.fields[1].textContent,'Edited street for the same recipient');
}
values.additionalStop='__add_location__';
assert.equal(vm.runInContext('legForStop(0).to',c),'Brodnax 875');
values.additionalStop2='';
assert.equal(vm.runInContext('legForStop(0).to',c),'Sunnyvale 100');
console.log('PASS: Move #658 route legs, saved address corrections, manual street edits, and direct loads.');

Object.assign(values,{origin:'Origin',additionalStop:'Additional pickup',additionalStop2:'First drop',destination:'Final drop',stopType:'Pickup',stopType2:'Drop'});
const typedLeg=stop=>JSON.parse(vm.runInContext('JSON.stringify(legForStop('+stop+'))',c));
assert.deepEqual(typedLeg(0),{from:'Origin',to:'First drop'});
assert.deepEqual(typedLeg(1),{from:'Additional pickup',to:'First drop'});
assert.deepEqual(typedLeg(2),{from:'Additional pickup',to:'Final drop'});
Object.assign(values,{additionalStop:'First drop',additionalStop2:'Return pickup',stopType:'Drop',stopType2:'Pickup'});
assert.deepEqual(typedLeg(0),{from:'Origin',to:'First drop'});
assert.deepEqual(typedLeg(1),{from:'',to:''});
assert.deepEqual(typedLeg(2),{from:'Return pickup',to:'Final drop'});
console.log('PASS: typed pickups drive the sender, typed drops drive the consignee, and empty travel gets no generated addresses.');
