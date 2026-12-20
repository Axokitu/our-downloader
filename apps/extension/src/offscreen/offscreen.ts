import {loadHlsMediaPlaylist} from "../background/hls";
interface Job {jobId:string;videoUrl:string;audioUrl?:string;title:string;fileSuffix?:"video"|"flux"}
const MAX_TOTAL_BYTES=512*1024*1024;
const activeObjectUrls=new Map<number,string>();
chrome.downloads.onChanged.addListener(delta=>{
  if((delta.state?.current==="complete"||delta.state?.current==="interrupted")&&activeObjectUrls.has(delta.id)){
    const url=activeObjectUrls.get(delta.id)!;activeObjectUrls.delete(delta.id);URL.revokeObjectURL(url);
  }
});
function safeName(value:string):string{return (value||"media").replace(/[\\/:*?"<>|]+/g,"_").replace(/\s+/g," ").replace(/\.(m3u8|mp4|ts)$/i,"").slice(0,100)||"media";}
function report(jobId:string,progress:number,message:string):void{void chrome.runtime.sendMessage({type:"HLS_DOWNLOAD_PROGRESS",jobId,progress,message});}
async function fetchBytes(url:string,range?:string):Promise<Uint8Array>{
  const headers:Record<string,string>={};
  let expectedLength:number|undefined;
  if(range){
    const match=/^(\d+)@(\d+)$/.exec(range);
    if(!match)throw new Error("Plage d'octets invalide ou décalage absent.");
    expectedLength=Number(match[1]);const start=Number(match[2]);
    headers.Range="bytes="+start+"-"+(start+expectedLength-1);
  }
  const response=await fetch(url,{credentials:"omit",redirect:"follow",headers});
  if(!response.ok)throw new Error("Un segment est inaccessible (HTTP "+response.status+").");
  if(range&&response.status!==206)throw new Error("Le serveur ne respecte pas la plage d'octets demandée.");
  const length=Number(response.headers.get("content-length")||0);
  if(length>MAX_TOTAL_BYTES)throw new Error("Un segment dépasse la limite de 512 Mo.");
  const buffer=await response.arrayBuffer();
  if(expectedLength!==undefined&&buffer.byteLength!==expectedLength)throw new Error("Réponse partielle inattendue pour un segment.");
  return new Uint8Array(buffer);
}
async function downloadOne(url:string,name:string,onProgress:(done:number,total:number)=>void):Promise<void>{
  const playlist=await loadHlsMediaPlaylist(url);
  if(!playlist.ended)throw new Error("Flux en direct : seuls les flux terminés (VOD) sont pris en charge pour le moment.");
  const parts:BlobPart[]=[];let totalBytes=0;let done=0;
  if(playlist.initMap){
    const init=await fetchBytes(playlist.initMap.url,playlist.initMap.range);
    totalBytes+=init.byteLength;if(totalBytes>MAX_TOTAL_BYTES)throw new Error("Fichier supérieur à la limite temporaire de 512 Mo.");
    parts.push(init.buffer as ArrayBuffer);
  }
  for(const segment of playlist.segments){
    const data=await fetchBytes(segment.url,segment.range);
    totalBytes+=data.byteLength;
    if(totalBytes>MAX_TOTAL_BYTES)throw new Error("Fichier supérieur à la limite temporaire de 512 Mo.");
    parts.push(data.buffer as ArrayBuffer);done++;onProgress(done,playlist.segments.length);
  }
  const isMp4=Boolean(playlist.initMap);
  const blob=new Blob(parts,{type:isMp4?"video/mp4":"video/mp2t"});
  const objectUrl=URL.createObjectURL(blob);
  try{
    const downloadId=await chrome.downloads.download({url:objectUrl,filename:name,saveAs:true});
    activeObjectUrls.set(downloadId,objectUrl);
    setTimeout(()=>{if(activeObjectUrls.has(downloadId)){activeObjectUrls.delete(downloadId);URL.revokeObjectURL(objectUrl);}},30*60*1000);
  }catch(error){URL.revokeObjectURL(objectUrl);throw error;}
}
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  if(message?.type!=="OFFSCREEN_HLS_START")return;
  const job=message.job as Job;
  sendResponse({ok:true});
  void (async()=>{
    try{
      const video=await loadHlsMediaPlaylist(job.videoUrl);
      if(!video.ended)throw new Error("Flux en direct : seuls les flux terminés sont pris en charge.");
      const audio=job.audioUrl?await loadHlsMediaPlaylist(job.audioUrl):undefined;
      if(audio&&!audio.ended)throw new Error("La piste audio est un flux en direct, téléchargement annulé.");
      const total=video.segments.length+(audio?.segments.length??0);
      if(total>5000)throw new Error("Trop de segments pour un seul téléchargement.");
      report(job.jobId,1,"Préparation des playlists…");
      await downloadOne(job.videoUrl,safeName(job.title)+"-"+(job.fileSuffix??"flux")+(video.initMap?".mp4":".ts"),(d)=>{report(job.jobId,Math.round(d/Math.max(total,1)*85),"Téléchargement vidéo…");});
      if(audio){
        await downloadOne(job.audioUrl!,safeName(job.title)+"-audio"+(audio.initMap?".mp4":".ts"),(d)=>{report(job.jobId,Math.min(95,Math.round((video.segments.length+d)/Math.max(total,1)*90)),"Téléchargement audio…");});
      }
      report(job.jobId,100,audio?"Segments récupérés : les fichiers vidéo et audio séparés sont transmis au navigateur.":"Segments récupérés : le fichier est transmis au navigateur.");
    }catch(error){report(job.jobId,0,error instanceof Error?error.message:"Échec du téléchargement HLS.");}
  })();
});
