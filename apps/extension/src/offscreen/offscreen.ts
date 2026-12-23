import {FFmpeg} from "@ffmpeg/ffmpeg";
import {loadHlsMediaPlaylist} from "../background/hls";

interface Job {
  jobId:string;
  videoUrl?:string;
  audioUrl?:string;
  mode?:"video"|"audio"|"subtitle"|"combined";
  subtitleUrl?:string;
  title:string;
  fileSuffix?:"video"|"flux";
  maxFileSizeMB?:number;
  audioName?:string;
  audioLanguage?:string;
  subtitleName?:string;
  subtitleLanguage?:string;
  pageUrl?:string;
  directUrl?:string;
  directFilename?:string;
  directMimeType?:string;
}
interface DownloadedPlaylist {data:Uint8Array;extension:"mp4"|"ts"}
interface DownloadedSubtitle {data:Uint8Array;extension:"vtt"|"srt"}
interface JobControl {job:Job;paused:boolean;cancelled:boolean;progress:number;phase:"download"|"mux";downloadedBytes:number;startedAt:number;resume?:()=>void;abortController:AbortController}
const activeJobs=new Map<string,JobControl>();

let ffmpegInstance:FFmpeg|undefined;
let ffmpegLoading:Promise<FFmpeg>|undefined;
let lastFfmpegLog="";
const MAX_FFMPEG_ASSEMBLY_BYTES=1536*1024*1024;

function safeName(value:string):string{
  return (value||"media").replace(/[\\/:*?"<>|]+/g,"_").replace(/\s+/g," ").replace(/\.(m3u8|mp4|ts)$/i,"").slice(0,100)||"media";
}
function report(job:Job,progress:number,message:string,status?:"running"|"paused"|"cancelled"|"complete"|"error"):void{
  const control=activeJobs.get(job.jobId);
  let details="";
  if(control){
    control.progress=progress;
    if(control.downloadedBytes>0){
      const mb=control.downloadedBytes/1024/1024;
      const seconds=Math.max((Date.now()-control.startedAt)/1000,0.5);
      const speed=control.downloadedBytes/seconds/1024/1024;
      details=" · "+mb.toFixed(1)+" Mo transférés · "+speed.toFixed(2)+" Mo/s";
    }
  }
  void chrome.runtime.sendMessage({type:"HLS_DOWNLOAD_PROGRESS",jobId:job.jobId,title:job.title,progress,message:message+details,status,downloadedBytes:control?.downloadedBytes??0});
}
async function waitForJob(job:Job,control:JobControl):Promise<void>{
  while(control.paused&&!control.cancelled)await new Promise<void>(resolve=>{control.resume=resolve;});
  if(control.cancelled)throw new Error("Téléchargement annulé.");
}
function getConfiguredMaxFileBytes(job:Job):number{
  const mb=Math.max(1,Math.min(8192,Number(job.maxFileSizeMB)||512));
  return mb*1024*1024;
}
function getMaxFileBytes(job:Job):number{
  return Math.min(getConfiguredMaxFileBytes(job),MAX_FFMPEG_ASSEMBLY_BYTES);
}
function getSizeLimitMessage(job:Job):string{
  if(getConfiguredMaxFileBytes(job)>MAX_FFMPEG_ASSEMBLY_BYTES)return "Limite technique de l'assemblage FFmpeg WebAssembly atteinte (1 536 Mo cumulés pour la vidéo, l'audio et les sous-titres). Réduis la qualité ou choisis une vidéo plus courte : les fichiers plus volumineux ne peuvent pas être assemblés de manière fiable par le moteur actuel.";
  return "La limite de taille configurée ("+Math.round(getConfiguredMaxFileBytes(job)/1024/1024)+" Mo cumulés) est atteinte.";
}
function httpErrorMessage(status:number,resource:string):string{
  if(status===407)return resource+" : HTTP 407. Le serveur intermédiaire (proxy) demande une authentification. Vérifie la configuration du proxy ou essaie depuis un réseau qui ne nécessite pas cette authentification.";
  return resource+" (HTTP "+status+").";
}
function toArrayBuffer(data:Uint8Array):ArrayBuffer{
  return data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength) as ArrayBuffer;
}
async function getFfmpeg():Promise<FFmpeg>{
  if(ffmpegInstance?.loaded)return ffmpegInstance;
  if(!ffmpegLoading){
    ffmpegLoading=(async()=>{
      const instance=new FFmpeg();
      instance.on("log",({message})=>{lastFfmpegLog=message;});
      await instance.load({
        classWorkerURL:chrome.runtime.getURL("vendor/ffmpeg/worker.js"),
        coreURL:chrome.runtime.getURL("vendor/ffmpeg-core.js"),
        wasmURL:chrome.runtime.getURL("vendor/ffmpeg-core.wasm")
      });
      ffmpegInstance=instance;
      return instance;
    })().finally(()=>{ffmpegLoading=undefined;});
  }
  return ffmpegLoading;
}
function isRetryableStatus(status:number):boolean{
  return status===408||status===425||status===429||status===500||status===502||status===503||status===504;
}
function retryDelay(response:Response,attempt:number):number{
  const retryAfter=response.headers.get("retry-after");
  if(retryAfter){
    const seconds=Number(retryAfter);
    const date=Date.parse(retryAfter);
    const requested=Number.isFinite(seconds)?seconds*1000:(Number.isFinite(date)?date-Date.now():NaN);
    if(Number.isFinite(requested)&&requested>0)return Math.min(requested,8000);
  }
  return attempt===0?1000:2000;
}
async function waitBeforeRetry(ms:number,signal?:AbortSignal):Promise<void>{
  if(signal?.aborted)throw new DOMException("Téléchargement annulé.","AbortError");
  await new Promise<void>((resolve,reject)=>{
    const timer=setTimeout(()=>{signal?.removeEventListener("abort",abort);resolve();},ms);
    const abort=()=>{clearTimeout(timer);signal?.removeEventListener("abort",abort);reject(new DOMException("Téléchargement annulé.","AbortError"));};
    signal?.addEventListener("abort",abort,{once:true});
  });
}
async function fetchWithRetry(url:string,request:RequestInit,job:Job,control:JobControl,label:string):Promise<Response>{
  const signal=request.signal??undefined;
  for(let attempt=0;attempt<3;attempt++){
    await waitForJob(job,control);
    let response:Response;
    try{response=await fetch(url,request);}
    catch(error){
      if(signal?.aborted||control.cancelled)throw new Error("Téléchargement annulé.");
      if(attempt===2)throw new Error("Échec de récupération "+label+" sur "+new URL(url).host+" après 3 tentatives : le serveur peut exiger la session de la page ou bloquer la requête (CORS/référent). "+(error instanceof Error?error.message:""));
      await waitBeforeRetry(attempt===0?1000:2000,signal);
      continue;
    }
    if(!isRetryableStatus(response.status)||attempt===2)return response;
    const delay=retryDelay(response,attempt);
    try{await response.body?.cancel();}catch{/* Ignore an unread retry response. */}
    await waitBeforeRetry(delay,signal);
  }
  throw new Error("Échec de récupération "+label+".");
}
async function fetchBytes(url:string,range:string|undefined,maxFileBytes:number,pageUrl:string|undefined,signal:AbortSignal|undefined,job:Job,control:JobControl):Promise<Uint8Array>{
  const headers:Record<string,string>={};
  let expectedLength:number|undefined;
  if(range){
    const match=/^(\d+)@(\d+)$/.exec(range);
    if(!match)throw new Error("Plage d'octets invalide ou décalage absent.");
    expectedLength=Number(match[1]);
    const start=Number(match[2]);
    headers.Range="bytes="+start+"-"+(start+expectedLength-1);
  }
  const request:RequestInit={credentials:"include",redirect:"follow",headers,signal};
  if(pageUrl){try{const protocol=new URL(pageUrl).protocol;if(protocol==="http:"||protocol==="https:")request.referrer=pageUrl;}catch{/* Ignore an invalid source-page URL. */}}
  const response=await fetchWithRetry(url,request,job,control,"d'un segment");
  if(!response.ok)throw new Error(response.status===407?httpErrorMessage(response.status,"Un segment est inaccessible"):"Un segment est inaccessible (HTTP "+response.status+").");
  if(range&&response.status!==206)throw new Error("Le serveur ne respecte pas la plage d'octets demandée.");
  const length=Number(response.headers.get("content-length")||0);
  if(length>maxFileBytes)throw new Error(getSizeLimitMessage(job));
  const buffer=await response.arrayBuffer();
  if(buffer.byteLength>maxFileBytes)throw new Error(getSizeLimitMessage(job));
  if(expectedLength!==undefined&&buffer.byteLength!==expectedLength)throw new Error("Réponse partielle inattendue pour un segment.");
  return new Uint8Array(buffer);
}
async function downloadPlaylist(url:string,maxFileBytes:number,onProgress:(done:number,total:number,bytes:number)=>void,pageUrl:string|undefined,job:Job,control:JobControl):Promise<DownloadedPlaylist>{
  const playlist=await loadHlsMediaPlaylist(url,pageUrl);
  if(!playlist.ended)throw new Error("Flux en direct : seuls les flux terminés (VOD) sont pris en charge.");
  const parts:Uint8Array[]=[];
  let totalBytes=0;
  let done=0;
  if(playlist.initMap){
    await waitForJob(job,control);
    const init=await fetchBytes(playlist.initMap.url,playlist.initMap.range,maxFileBytes,pageUrl,control.abortController.signal,job,control);
    totalBytes+=init.byteLength;
    if(totalBytes>maxFileBytes)throw new Error(getSizeLimitMessage(job));
    parts.push(init);
  }
  for(const segment of playlist.segments){
    await waitForJob(job,control);
    const data=await fetchBytes(segment.url,segment.range,maxFileBytes-totalBytes,pageUrl,control.abortController.signal,job,control);
    totalBytes+=data.byteLength;
    if(totalBytes>maxFileBytes)throw new Error(getSizeLimitMessage(job));
    parts.push(data);
    done++;
    onProgress(done,playlist.segments.length,totalBytes);
  }
  const merged=new Uint8Array(totalBytes);
  let offset=0;
  for(const part of parts){merged.set(part,offset);offset+=part.byteLength;}
  return {data:merged,extension:playlist.initMap?"mp4":"ts"};
}
async function downloadSubtitle(url:string,maxFileBytes:number,pageUrl:string|undefined,job:Job,control:JobControl):Promise<DownloadedSubtitle>{
  await waitForJob(job,control);
  const request:RequestInit={credentials:"include",redirect:"follow",signal:control.abortController.signal};
  if(pageUrl){try{const protocol=new URL(pageUrl).protocol;if(protocol==="http:"||protocol==="https:")request.referrer=pageUrl;}catch{/* Ignore an invalid source-page URL. */}}
  const response=await fetchWithRetry(url,request,job,control,"des sous-titres");
  if(!response.ok)throw new Error(response.status===407?httpErrorMessage(response.status,"Sous-titres inaccessibles"):"Sous-titres inaccessibles (HTTP "+response.status+").");
  const body=await response.text();
  if(new TextEncoder().encode(body).byteLength>maxFileBytes)throw new Error(getSizeLimitMessage(job));
  if(body.trimStart().startsWith("#EXTM3U")){
    const playlist=await loadHlsMediaPlaylist(url,pageUrl);
    if(!playlist.ended)throw new Error("Playlist de sous-titres en direct non prise en charge.");
    const chunks:string[]=[];
    let bytes=0;
    for(const segment of playlist.segments){
      await waitForJob(job,control);
      const data=await fetchBytes(segment.url,segment.range,maxFileBytes-bytes,pageUrl,control.abortController.signal,job,control);
      bytes+=data.byteLength;
      if(bytes>maxFileBytes)throw new Error(getSizeLimitMessage(job));
      let part=new TextDecoder().decode(data).replace(/^\uFEFF/,"").trim();
      part=part.replace(/^WEBVTT[^\n]*\n+/,"").trim();
      if(part)chunks.push(part);
    }
    return {data:new TextEncoder().encode("WEBVTT\n\n"+chunks.join("\n\n")),extension:"vtt"};
  }
  const trimmed=body.trimStart();
  if(/^WEBVTT(?:\s|$)/.test(trimmed))return {data:new TextEncoder().encode(body),extension:"vtt"};
  if(/^\s*1\s*\r?\n\d{2}:\d{2}:\d{2}/.test(body))return {data:new TextEncoder().encode(body),extension:"srt"};
  throw new Error("Format de sous-titres non reconnu (WebVTT ou SRT attendu).");
}

async function saveStandalone(data:Uint8Array,filename:string,mime:string):Promise<void>{
  const blob=new Blob([toArrayBuffer(data)],{type:mime});
  const objectUrl=URL.createObjectURL(blob);
  try{
    const anchor=document.createElement("a");anchor.href=objectUrl;anchor.download=filename;anchor.style.display="none";document.body.append(anchor);anchor.click();anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(objectUrl),30*60*1000);
  }catch(error){URL.revokeObjectURL(objectUrl);throw error;}
}
async function downloadDirectMedia(job:Job,control:JobControl):Promise<void>{
  if(!job.directUrl)throw new Error("Aucune URL de média direct disponible.");
  let parsed:URL;
  try{parsed=new URL(job.directUrl);}catch{throw new Error("URL du média invalide.");}
  if(parsed.protocol!=="https:"&&parsed.protocol!=="http:")throw new Error("Seules les URL HTTP(S) sont acceptées.");
  const maxFileBytes=getConfiguredMaxFileBytes(job);
  const request:RequestInit={method:"GET",credentials:"include",redirect:"follow",cache:"no-store",signal:control.abortController.signal};
  if(job.pageUrl){try{const referrer=new URL(job.pageUrl);if(referrer.protocol==="http:"||referrer.protocol==="https:")request.referrer=referrer.href;}catch{/* Ignore an invalid referrer. */}}
  report(job,1,"Connexion au serveur…");
  const response=await fetchWithRetry(job.directUrl,request,job,control,"du média");
  if(!response.ok){
    const status=response.status;
    if(status===401||status===403)throw new Error("Le serveur refuse l'accès au média (HTTP "+status+"). La session ou les autorisations de la page peuvent être nécessaires.");
    if(status===404||status===410)throw new Error("Le lien du média n'est plus disponible (HTTP "+status+"). Actualise la page et relance l'analyse.");
    if(status===429)throw new Error("Le serveur limite temporairement les téléchargements (HTTP 429). Réessaie plus tard.");
    throw new Error(httpErrorMessage(status,"Le serveur refuse le téléchargement"));
  }
  const finalUrl=response.url||job.directUrl;
  if(new URL(finalUrl).protocol!=="https:"&&new URL(finalUrl).protocol!=="http:")throw new Error("Redirection vers une URL non prise en charge.");
  const responseMime=(response.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
  if(responseMime==="text/html"||responseMime==="application/json")throw new Error("Le serveur a renvoyé une page web au lieu du fichier média. Le lien peut nécessiter une session ou ne plus être valide.");
  const declaredLength=Number(response.headers.get("content-length")||0);
  if(declaredLength>maxFileBytes)throw new Error("Le fichier dépasse la limite configurée de "+Math.round(maxFileBytes/1024/1024)+" Mo pour le téléchargement direct.");
  if(!response.body)throw new Error("Le serveur n'a fourni aucun flux de données.");
  const reader=response.body.getReader();
  const chunks:Uint8Array[]=[];
  let received=0;
  let streamCompleted=false;
  try{
    while(true){
      await waitForJob(job,control);
      const part=await reader.read();
      if(part.done){streamCompleted=true;break;}
      if(!part.value)continue;
      received+=part.value.byteLength;
      if(received>maxFileBytes)throw new Error("Le fichier dépasse la limite configurée de "+Math.round(maxFileBytes/1024/1024)+" Mo pour le téléchargement direct.");
      chunks.push(part.value);
      control.downloadedBytes=received;
      const progress=declaredLength>0?Math.min(90,Math.round(5+received/declaredLength*85)):Math.min(85,Math.round(5+received/maxFileBytes*80));
      const size=(received/1024/1024).toFixed(1);
      report(job,progress,declaredLength>0?"Téléchargement direct… "+size+" Mo / "+(declaredLength/1024/1024).toFixed(1)+" Mo":"Téléchargement direct… "+size+" Mo");
    }
  }finally{
    if(!streamCompleted)try{await reader.cancel();}catch{}
    try{reader.releaseLock();}catch{}
  }
  if(received===0)throw new Error("Le serveur a répondu, mais le fichier reçu est vide.");
  if(declaredLength>0&&received!==declaredLength)throw new Error("Téléchargement incomplet : "+received+" octets reçus sur "+declaredLength+".");
  await waitForJob(job,control);
  report(job,94,"Préparation du fichier…");
  const mime=(job.directMimeType||response.headers.get("content-type")||"application/octet-stream").split(";")[0].trim();
  const safeFilename=(job.directFilename||safeName(job.title)).replace(/[\\/:*?"<>|\u0000-\u001f]/g,"_").slice(0,160)||"media";
  const blob=new Blob(chunks as unknown as BlobPart[],{type:mime});
  const objectUrl=URL.createObjectURL(blob);
  try{
    const anchor=document.createElement("a");
    anchor.href=objectUrl;
    anchor.download=safeFilename;
    anchor.style.display="none";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(objectUrl),30*60*1000);
  }catch(error){URL.revokeObjectURL(objectUrl);throw error;}
}
async function muxAudio(job:Job,audio:DownloadedPlaylist,maxFileBytes:number):Promise<void>{
  report(job,82,"Préparation du fichier audio…");
  const ffmpeg=await getFfmpeg();
  const prefix="job-"+safeName(job.jobId);
  const inputPath=prefix+"-audio."+audio.extension;
  const outputPath=prefix+"-audio.m4a";
  try{
    await ffmpeg.writeFile(inputPath,audio.data);
    lastFfmpegLog="";
    const exitCode=await ffmpeg.exec(["-i",inputPath,"-vn","-c:a","copy","-f","ipod",outputPath]);
    if(exitCode!==0)throw new Error("FFmpeg n'a pas pu extraire la piste audio. "+lastFfmpegLog.slice(-240));
    const output=await ffmpeg.readFile(outputPath);
    if(typeof output==="string")throw new Error("Le fichier audio assemblé n'est pas binaire.");
    if(output.byteLength>maxFileBytes)throw new Error(getSizeLimitMessage(job));
    await saveStandalone(output,safeName(job.title)+".m4a","audio/mp4");
  }finally{
    try{await ffmpeg.deleteFile(inputPath);}catch{}
    try{await ffmpeg.deleteFile(outputPath);}catch{}
  }
}

function normalizeLanguage(language:string|undefined):string|undefined{
  if(!language)return undefined;
  const value=language.toLowerCase().split("-")[0];
  const map:Record<string,string>={fr:"fra",en:"eng",de:"deu",es:"spa",it:"ita",pt:"por",ja:"jpn",ko:"kor",zh:"zho",nl:"nld",ru:"rus"};
  return map[value]??value;
}
async function muxMedia(job:Job,video:DownloadedPlaylist,audio:DownloadedPlaylist|undefined,subtitle:DownloadedSubtitle|undefined,maxFileBytes:number,includeEmbeddedAudio=true):Promise<void>{
  report(job,82,"Assemblage des pistes audio et vidéo…");
  const ffmpeg=await getFfmpeg();
  const prefix="job-"+safeName(job.jobId);
  const videoPath=prefix+"-video."+video.extension;
  const audioPath=prefix+"-audio."+audio?.extension;
  const subtitlePath=prefix+"-subtitles."+(subtitle?.extension??"vtt");
  const outputPath=prefix+"-final.mkv";
  const created:string[]=[];
  try{
    await ffmpeg.writeFile(videoPath,video.data);created.push(videoPath);
    if(audio){await ffmpeg.writeFile(audioPath,audio.data);created.push(audioPath);}
    if(subtitle){await ffmpeg.writeFile(subtitlePath,subtitle.data);created.push(subtitlePath);}
    const args:string[]=["-i",videoPath];
    if(audio)args.push("-i",audioPath);
    if(subtitle)args.push("-i",subtitlePath);
    args.push("-map","0:v:0");
    if(audio)args.push("-map","1:a:0");
    else if(includeEmbeddedAudio)args.push("-map","0:a?");
    if(subtitle)args.push("-map",(audio?"2":"1")+":s:0");
    args.push("-c","copy");
    if(subtitle)args.push("-c:s","srt");
    if(job.audioLanguage)args.push("-metadata:s:a:0","language="+(normalizeLanguage(job.audioLanguage)??job.audioLanguage));
    if(job.audioName)args.push("-metadata:s:a:0","title="+job.audioName.slice(0,80));
    if(job.subtitleLanguage)args.push("-metadata:s:s:0","language="+(normalizeLanguage(job.subtitleLanguage)??job.subtitleLanguage));
    if(job.subtitleName)args.push("-metadata:s:s:0","title="+job.subtitleName.slice(0,80));
    args.push("-max_muxing_queue_size","2048","-f","matroska",outputPath);
    lastFfmpegLog="";
    const exitCode=await ffmpeg.exec(args);
    if(exitCode!==0)throw new Error("FFmpeg n'a pas pu assembler les pistes. "+lastFfmpegLog.slice(-240));
    const output=await ffmpeg.readFile(outputPath);
    if(typeof output==="string")throw new Error("Le fichier assemblé n'est pas binaire.");
    if(output.byteLength>maxFileBytes)throw new Error(getSizeLimitMessage(job));
    report(job,98,"Préparation du fichier final…");
    const blob=new Blob([toArrayBuffer(output)],{type:"video/x-matroska"});
    const objectUrl=URL.createObjectURL(blob);
    try{
      const anchor=document.createElement("a");
      anchor.href=objectUrl;
      anchor.download=safeName(job.title)+".mkv";
      anchor.style.display="none";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(()=>URL.revokeObjectURL(objectUrl),30*60*1000);
    }catch(error){URL.revokeObjectURL(objectUrl);throw error;}
  }finally{
    for(const path of [...created,outputPath]){
      try{await ffmpeg.deleteFile(path);}catch{/* temporary file may not exist */}
    }
  }
}
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  if(message?.type==="OFFSCREEN_HLS_CONTROL"){
    const control=activeJobs.get(String(message.jobId));
    if(!control)return;
    const job=control.job;
    if(message.action==="pause"&&control.phase==="download"&&!control.cancelled){control.paused=true;if(job)report(job,control.progress,"En pause…","paused");}
    else if(message.action==="resume"&&control.paused&&!control.cancelled){control.paused=false;control.resume?.();control.resume=undefined;if(job)report(job,control.progress,"Reprise du téléchargement…","running");}
    else if(message.action==="cancel"){
      control.cancelled=true;control.paused=false;control.resume?.();control.resume=undefined;control.abortController.abort();
      if(control.phase==="mux"){try{ffmpegInstance?.terminate();}catch{}ffmpegInstance=undefined;ffmpegLoading=undefined;}
      if(job)report(job,control.progress,"Téléchargement annulé.","cancelled");
    }
    return;
  }
  if(message?.type==="OFFSCREEN_DIRECT_START"){
    const job=message.job as Job;
    const control:JobControl={job,paused:false,cancelled:false,progress:0,phase:"download",downloadedBytes:0,startedAt:Date.now(),abortController:new AbortController()};
    activeJobs.set(job.jobId,control);
    sendResponse({ok:true});
    void (async()=>{
      try{
        await downloadDirectMedia(job,control);
        if(control.cancelled)throw new Error("Téléchargement annulé.");
        report(job,100,"Téléchargement terminé.","complete");
      }catch(error){
        if(control.cancelled)report(job,control.progress,"Téléchargement annulé.","cancelled");
        else report(job,0,error instanceof Error?error.message:"Échec du téléchargement direct.","error");
      }finally{activeJobs.delete(job.jobId);}
    })();
    return true;
  }
  if(message?.type!=="OFFSCREEN_HLS_START")return;
  const job=message.job as Job;
  const control:JobControl={job,paused:false,cancelled:false,progress:0,phase:"download",downloadedBytes:0,startedAt:Date.now(),abortController:new AbortController()};
  activeJobs.set(job.jobId,control);
  sendResponse({ok:true});
  void (async()=>{
    try{
      const maxFileBytes=getMaxFileBytes(job);
      const mode=job.mode??"combined";
      await waitForJob(job,control);
      report(job,2,"Préparation des pistes…");
      if(mode==="subtitle"){
        if(!job.subtitleUrl)throw new Error("Aucune URL de sous-titres disponible.");
        const subtitle=await downloadSubtitle(job.subtitleUrl,maxFileBytes,job.pageUrl,job,control);
        control.downloadedBytes=subtitle.data.byteLength;
        await saveStandalone(subtitle.data,safeName(job.title)+"."+subtitle.extension,subtitle.extension==="vtt"?"text/vtt":"application/x-subrip");
      }else if(mode==="audio"){
        const audioUrl=job.audioUrl??job.videoUrl;
        if(!audioUrl)throw new Error("Aucune URL de piste audio disponible.");
        const audio=await downloadPlaylist(audioUrl,maxFileBytes,(done,total,bytes)=>{control.downloadedBytes=bytes;report(job,Math.round(5+done/Math.max(total,1)*70),"Téléchargement audio…");},job.pageUrl,job,control);
        control.downloadedBytes=audio.data.byteLength;
        control.phase="mux";
        await muxAudio(job,audio,maxFileBytes);
      }else{
        if(!job.videoUrl)throw new Error("Aucune URL de piste vidéo disponible.");
        const videoPlaylist=await loadHlsMediaPlaylist(job.videoUrl,job.pageUrl);
        if(!videoPlaylist.ended)throw new Error("Flux en direct : seuls les flux terminés sont pris en charge.");
        const audioPlaylist=mode==="combined"&&job.audioUrl?await loadHlsMediaPlaylist(job.audioUrl,job.pageUrl):undefined;
        if(audioPlaylist&&!audioPlaylist.ended)throw new Error("La piste audio est un flux en direct, téléchargement annulé.");
        const totalSegments=videoPlaylist.segments.length+(audioPlaylist?.segments.length??0);
        if(totalSegments>5000)throw new Error("Trop de segments pour un seul téléchargement.");
        let downloadedBytes=0;
        const video=await downloadPlaylist(job.videoUrl,maxFileBytes,(done,total,bytes)=>{control.downloadedBytes=bytes;report(job,Math.round(5+done/Math.max(total,1)*(mode==="combined"?40:70)),"Téléchargement vidéo…");},job.pageUrl,job,control);
        downloadedBytes+=video.data.byteLength;
        let audio:DownloadedPlaylist|undefined;
        if(mode==="combined"&&job.audioUrl){
          audio=await downloadPlaylist(job.audioUrl,maxFileBytes-downloadedBytes,(done,total,bytes)=>{control.downloadedBytes=downloadedBytes+bytes;report(job,Math.round(48+done/Math.max(total,1)*27),"Téléchargement audio…");},job.pageUrl,job,control);
          downloadedBytes+=audio.data.byteLength;
        }
        let subtitle:DownloadedSubtitle|undefined;
        if(mode==="combined"&&job.subtitleUrl){
          report(job,78,"Téléchargement des sous-titres…");
          subtitle=await downloadSubtitle(job.subtitleUrl,maxFileBytes-downloadedBytes,job.pageUrl,job,control);
          downloadedBytes+=subtitle.data.byteLength;
          control.downloadedBytes=downloadedBytes;
        }
        if(downloadedBytes>maxFileBytes)throw new Error(getSizeLimitMessage(job));
        await waitForJob(job,control);
        control.phase="mux";
        try{await muxMedia(job,video,audio,subtitle,maxFileBytes,mode!=="video");}
        catch(error){
          const detail=error instanceof Error?error.message:String(error);
          if(/failed to fetch|networkerror|load failed/i.test(detail)){
            const ffmpegDetail=lastFfmpegLog? " Dernier message FFmpeg : "+lastFfmpegLog.slice(-300):" Aucun message FFmpeg n'a été reçu.";
            throw new Error("Échec du chargement ou de l'exécution du moteur FFmpeg local (étape d'assemblage). Vérifie que dist/vendor/ffmpeg/worker.js, dist/vendor/ffmpeg-core.js et dist/vendor/ffmpeg-core.wasm existent, puis reconstruis et recharge l'extension. Détail technique : "+detail+"."+ffmpegDetail);
          }
          throw error;
        }
      }
      if(control.cancelled)throw new Error("Téléchargement annulé.");
      report(job,100,"Fichier MKV assemblé et transmis au navigateur.","complete");
    }catch(error){
      if(control.cancelled)report(job,control.progress,"Téléchargement annulé.","cancelled");
      else report(job,0,error instanceof Error?error.message:"Échec de l'assemblage HLS.","error");
    }finally{activeJobs.delete(job.jobId);}
  })();
});
