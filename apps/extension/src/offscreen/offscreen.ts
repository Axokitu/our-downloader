import {loadHlsMediaPlaylist} from "../background/hls";
interface Job {jobId:string;videoUrl:string;audioUrl?:string;subtitleUrl?:string;title:string;fileSuffix?:"video"|"flux";maxFileSizeMB?:number}

function safeName(value:string):string{return (value||"media").replace(/[\\/:*?"<>|]+/g,"_").replace(/\s+/g," ").replace(/\.(m3u8|mp4|ts)$/i,"").slice(0,100)||"media";}
function report(job:Job,progress:number,message:string):void{void chrome.runtime.sendMessage({type:"HLS_DOWNLOAD_PROGRESS",jobId:job.jobId,title:job.title,progress,message});}
function getMaxFileBytes(job:Job):number{
  const mb=Math.max(50,Math.min(4096,Number(job.maxFileSizeMB)||512));
  return mb*1024*1024;
}
async function fetchBytes(url:string,range:string|undefined,maxFileBytes:number):Promise<Uint8Array>{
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
  if(length>maxFileBytes)throw new Error("Un segment dépasse la limite de taille configurée.");
  const buffer=await response.arrayBuffer();
  if(expectedLength!==undefined&&buffer.byteLength!==expectedLength)throw new Error("Réponse partielle inattendue pour un segment.");
  return new Uint8Array(buffer);
}
async function downloadSubtitle(url:string,name:string,maxFileBytes:number):Promise<void>{
  let text:string;
  const response=await fetch(url,{credentials:"omit",redirect:"follow"});
  if(!response.ok)throw new Error("Sous-titres inaccessibles (HTTP "+response.status+").");
  const body=await response.text();
  if(body.length>maxFileBytes)throw new Error("Sous-titres supérieurs à la limite configurée.");
  if(body.trimStart().startsWith("#EXTM3U")){
    const playlist=await loadHlsMediaPlaylist(url);
    if(!playlist.ended)throw new Error("Playlist de sous-titres en direct non prise en charge.");
    const chunks:string[]=[];
    let bytes=0;
    for(const segment of playlist.segments){
      const data=await fetchBytes(segment.url,segment.range,maxFileBytes);
      bytes+=data.byteLength;
      if(bytes>maxFileBytes)throw new Error("Sous-titres supérieurs à la limite configurée.");
      let part=new TextDecoder().decode(data).replace(/^\\uFEFF/,"").trim();
      part=part.replace(/^WEBVTT[^\\n]*\\n+/,"").trim();
      if(part)chunks.push(part);
    }
    text="WEBVTT\\n\\n"+chunks.join("\\n\\n");
  }else{
    text=body;
    if(!/^WEBVTT(?:\\s|$)/.test(text.trimStart()))throw new Error("Format de sous-titres non reconnu (WebVTT attendu).");
  }
  const blob=new Blob([text],{type:"text/vtt;charset=utf-8"});
  const objectUrl=URL.createObjectURL(blob);
  try{
    const anchor=document.createElement("a");anchor.href=objectUrl;anchor.download=name;anchor.style.display="none";document.body.append(anchor);anchor.click();anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(objectUrl),30*60*1000);
  }catch(error){URL.revokeObjectURL(objectUrl);throw error;}
}
async function downloadOne(url:string,name:string,maxFileBytes:number,onProgress:(done:number,total:number)=>void):Promise<void>{
  const playlist=await loadHlsMediaPlaylist(url);
  if(!playlist.ended)throw new Error("Flux en direct : seuls les flux terminés (VOD) sont pris en charge pour le moment.");
  const parts:BlobPart[]=[];let totalBytes=0;let done=0;
  if(playlist.initMap){
    const init=await fetchBytes(playlist.initMap.url,playlist.initMap.range,maxFileBytes);
    totalBytes+=init.byteLength;if(totalBytes>maxFileBytes)throw new Error("Fichier supérieur à la limite configurée de "+Math.round(maxFileBytes/1024/1024)+" Mo.");
    parts.push(init.buffer as ArrayBuffer);
  }
  for(const segment of playlist.segments){
    const data=await fetchBytes(segment.url,segment.range,maxFileBytes);
    totalBytes+=data.byteLength;
    if(totalBytes>maxFileBytes)throw new Error("Fichier supérieur à la limite configurée de "+Math.round(maxFileBytes/1024/1024)+" Mo.");
    parts.push(data.buffer as ArrayBuffer);done++;onProgress(done,playlist.segments.length);
  }
  const isMp4=Boolean(playlist.initMap);
  const blob=new Blob(parts,{type:isMp4?"video/mp4":"video/mp2t"});
  const objectUrl=URL.createObjectURL(blob);
  try{
    const anchor=document.createElement("a");anchor.href=objectUrl;anchor.download=name;anchor.style.display="none";document.body.append(anchor);anchor.click();anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(objectUrl),30*60*1000);
  }catch(error){URL.revokeObjectURL(objectUrl);throw error;}
}
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  if(message?.type!=="OFFSCREEN_HLS_START")return;
  const job=message.job as Job;sendResponse({ok:true});
  void (async()=>{
    try{
      const maxFileBytes=getMaxFileBytes(job);
      const video=await loadHlsMediaPlaylist(job.videoUrl);
      if(!video.ended)throw new Error("Flux en direct : seuls les flux terminés sont pris en charge.");
      const audio=job.audioUrl?await loadHlsMediaPlaylist(job.audioUrl):undefined;
      if(audio&&!audio.ended)throw new Error("La piste audio est un flux en direct, téléchargement annulé.");
      const total=video.segments.length+(audio?.segments.length??0);
      if(total>5000)throw new Error("Trop de segments pour un seul téléchargement.");
      report(job,1,"Préparation des playlists…");
      await downloadOne(job.videoUrl,safeName(job.title)+"-"+(job.fileSuffix??"flux")+(video.initMap?".mp4":".ts"),maxFileBytes,(d)=>{report(job,Math.round(d/Math.max(total,1)*85),"Téléchargement vidéo…");});
      if(audio)await downloadOne(job.audioUrl!,safeName(job.title)+"-audio"+(audio.initMap?".mp4":".ts"),maxFileBytes,(d)=>{report(job,Math.min(95,Math.round((video.segments.length+d)/Math.max(total,1)*90)),"Téléchargement audio…");});
      if(job.subtitleUrl){report(job,97,"Téléchargement des sous-titres…");await downloadSubtitle(job.subtitleUrl,safeName(job.title)+"-sous-titres.vtt",maxFileBytes);}
      report(job,100,audio?"Fichiers vidéo et audio transmis au navigateur.":job.subtitleUrl?"Vidéo et sous-titres transmis au navigateur.":"Fichier transmis au navigateur.");
    }catch(error){report(job,0,error instanceof Error?error.message:"Échec du téléchargement HLS.");}
  })();
});
