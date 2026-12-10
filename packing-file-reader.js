(()=>{
 "use strict";
 const pdfBase="https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/";
 let pdfLibrary,ocrLibrary;

 function getPdfLibrary(){
  return pdfLibrary??=import(pdfBase+"pdf.min.mjs").then(lib=>{
   lib.GlobalWorkerOptions.workerSrc=pdfBase+"pdf.worker.min.mjs";
   return lib;
  }).catch(error=>{pdfLibrary=null;throw error});
 }
 function getOcrLibrary(){
  return ocrLibrary??=new Promise((resolve,reject)=>{
   if(window.Tesseract){resolve(window.Tesseract);return;}
   const script=document.createElement("script");
   script.src="https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
   script.onload=()=>window.Tesseract?resolve(window.Tesseract):reject(Error("Image reader unavailable."));
   script.onerror=()=>{script.remove();reject(Error("Could not load the image reader."));};
   document.head.append(script);
  }).catch(error=>{ocrLibrary=null;throw error});
 }

 function pageText(items){
  const lines=[];
  for(const item of items){
   if(!item.str?.trim())continue;
   const y=item.transform[5];
   let line=lines.find(row=>Math.abs(row.y-y)<3);
   if(!line){line={y,items:[]};lines.push(line);}
   line.items.push(item);
  }
  return lines.sort((a,b)=>b.y-a.y).map(line=>
   line.items.sort((a,b)=>a.transform[4]-b.transform[4]).map(item=>item.str).join(" ")
  ).join("\n");
 }

 async function read(file,onProgress=()=>{},isCurrent=()=>true){
  if(file.size>25*1024*1024)throw Error("Choose a file no larger than 25 MB.");
  if(/\.(txt|tsv)$/i.test(file.name)||file.type==="text/plain")return file.text();
  let pdf,worker;
  try{
   async function recognize(image){
    if(!worker){
     const Tesseract=await getOcrLibrary();
     if(!isCurrent())return "";
     worker=await Tesseract.createWorker("eng",1);
    }
    if(!isCurrent())return "";
    return (await worker.recognize(image)).data.text;
   }
   if(file.type.startsWith("image/")||/\.(png|jpe?g|webp|bmp)$/i.test(file.name))
    return await recognize(file);
   if(file.type!=="application/pdf"&&!/\.pdf$/i.test(file.name))
    throw Error("Choose a PDF, image, TXT, or TSV file.");

   const lib=await getPdfLibrary();
   if(!isCurrent())return "";
   pdf=lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false});
   const documentPdf=await pdf.promise;
   if(documentPdf.numPages>30)throw Error("Split PDFs longer than 30 pages.");
   const pages=[];
   for(let n=1;n<=documentPdf.numPages&&isCurrent();n++){
    onProgress("Reading page "+n+" of "+documentPdf.numPages+"…");
    const page=await documentPdf.getPage(n);
    try{
     let text=pageText((await page.getTextContent()).items);
     if(!text.trim()&&isCurrent()){
      const viewport=page.getViewport({scale:2}),canvas=document.createElement("canvas");
      if(viewport.width*viewport.height>20000000)throw Error("A scanned page is too large to read.");
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      try{
       await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
       text=await recognize(canvas);
      }finally{canvas.width=canvas.height=0;}
     }
     pages.push(text);
    }finally{page.cleanup();}
   }
   return pages.join("\n");
  }finally{
   if(worker)await worker.terminate().catch(()=>{});
   if(pdf)await pdf.destroy().catch(()=>{});
  }
 }

 window.PackingFileReader={read};
})();
