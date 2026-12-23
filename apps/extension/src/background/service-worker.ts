import {addPageCandidates,clearCandidates,getCandidates,startMediaDetector} from "./detector";
import {analyzeHls} from "./hls";
interface DownloadJob {jobId:string;title:string;progress:number;message:string;status:"running"|"paused"|"cancelled"|"complete"|"error";updatedAt:number}
interface DownloadSettings {maxFileSizeMB:number}
const JOBS_KEY="hlsDownloadJobs";
const SETTINGS_KEY="hlsDownloadSettings";
const DEFAULT_SETTINGS:DownloadSettings={maxFileSizeMB:512};
async function saveJob(update:DownloadJob):Promise<void>{
  const stored=await chrome.storage.local.get(JOBS_KEY);
  const jobs=(stored[JOBS_KEY]??[]) as DownloadJob[];
  await chrome.storage.local.set({[JOBS_KEY]:[update,...jobs.filter(job=>job.jobId!==update.jobId)].slice(0,100)});
}
startMediaDetector();
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  if(!message||typeof message.type!=="string")return;
  if(message.type==="PAGE_MEDIA_FOUND"&&sender.tab?.id!==undefined&&Array.isArray(message.items)){
    void addPageCandidates(sender.tab.id,message.items).then(()=>sendResponse({ok:true}));return true;
  }
  if(message.type==="GET_MEDIA"){
    const tabId=typeof message.tabId==="number"?message.tabId:undefined;
    void getCandidates(tabId).then(items=>sendResponse({items}));return true;
  }
  if(message.type==="CLEAR_MEDIA"){
    const tabId=typeof message.tabId==="number"?message.tabId:undefined;
    void clearCandidates(tabId).then(()=>sendResponse({ok:true}));return true;
  }
  if(message.type==="ANALYZE_HLS"&&typeof message.url==="string"){
    void analyzeHls(message.url).then(result=>sendResponse(result));return true;
  }
  if(message.type==="GET_HLS_JOBS"){
    void chrome.storage.local.get(JOBS_KEY).then(data=>sendResponse({jobs:data[JOBS_KEY]??[]}));return true;
  }
  if(message.type==="DELETE_HLS_JOB"&&typeof message.jobId==="string"){
    void chrome.storage.local.get(JOBS_KEY).then(async data=>{const jobs=(data[JOBS_KEY]??[]) as DownloadJob[];await chrome.storage.local.set({[JOBS_KEY]:jobs.filter(job=>job.jobId!==message.jobId)});sendResponse({ok:true});});return true;
  }
  if(message.type==="CLEAR_HLS_HISTORY"){
    void chrome.storage.local.get(JOBS_KEY).then(async data=>{const jobs=(data[JOBS_KEY]??[]) as DownloadJob[];await chrome.storage.local.set({[JOBS_KEY]:jobs.filter(job=>job.status==="running")});sendResponse({ok:true});});return true;
  }
  if(message.type==="GET_HLS_SETTINGS"){
    void chrome.storage.local.get(SETTINGS_KEY).then(data=>sendResponse({settings:{...DEFAULT_SETTINGS,...data[SETTINGS_KEY]}}));return true;
  }
  if(message.type==="SAVE_HLS_SETTINGS"&&message.settings&&typeof message.settings.maxFileSizeMB==="number"){
    const maxFileSizeMB=Math.max(1,Math.min(8192,Math.round(message.settings.maxFileSizeMB)));
    void chrome.storage.local.set({[SETTINGS_KEY]:{maxFileSizeMB}}).then(()=>sendResponse({ok:true,settings:{maxFileSizeMB}}));return true;
  }
  if(message.type==="HLS_DOWNLOAD_CONTROL"&&typeof message.jobId==="string"&&["pause","resume","cancel"].includes(message.action)){
    void (async()=>{
      try{
        if(!await chrome.offscreen.hasDocument())throw new Error("Aucun téléchargement actif dans le moteur.");
        await chrome.runtime.sendMessage({type:"OFFSCREEN_HLS_CONTROL",jobId:message.jobId,action:message.action});
        sendResponse({ok:true});
      }catch(error){sendResponse({ok:false,error:error instanceof Error?error.message:"Commande impossible."});}
    })();return true;
  }
  if(message.type==="HLS_DOWNLOAD_PROGRESS"&&typeof message.jobId==="string"){
    const progress=Number(message.progress??0);
    const requestedStatus=message.status as DownloadJob["status"]|undefined;
    const status:DownloadJob["status"]=requestedStatus&&["running","paused","cancelled","complete","error"].includes(requestedStatus)?requestedStatus:progress===100?"complete":progress===0?"error":"running";
    void (async()=>{const stored=await chrome.storage.local.get(JOBS_KEY);const previous=((stored[JOBS_KEY]??[]) as DownloadJob[]).find(job=>job.jobId===message.jobId);await saveJob({jobId:message.jobId,title:String(message.title??previous?.title??"Téléchargement HLS"),progress,message:String(message.message??"Téléchargement…"),status,updatedAt:Date.now()});sendResponse({ok:true});})();
    return true;
  }
  if(message.type==="DIRECT_DOWNLOAD_START"&&message.job&&typeof message.job.jobId==="string"&&typeof message.job.directUrl==="string"&&typeof message.job.title==="string"){
    void (async()=>{
      try{
        const url=new URL(message.job.directUrl);
        if(url.protocol!=="http:"&&url.protocol!=="https:")throw new Error("Seules les URL HTTP(S) sont acceptées.");
        const settingsData=await chrome.storage.local.get(SETTINGS_KEY);
        const settings={...DEFAULT_SETTINGS,...settingsData[SETTINGS_KEY]};
        const job={...message.job,maxFileSizeMB:settings.maxFileSizeMB};
        await saveJob({jobId:job.jobId,title:job.title,progress:0,message:"En attente du moteur de téléchargement…",status:"running",updatedAt:Date.now()});
        if(!await chrome.offscreen.hasDocument()){
          await chrome.offscreen.createDocument({url:"offscreen/index.html",reasons:["BLOBS" as unknown as chrome.offscreen.Reason],justification:"Récupérer et enregistrer un média accessible avec progression intégrée."});
        }
        await chrome.runtime.sendMessage({type:"OFFSCREEN_DIRECT_START",job});
        sendResponse({ok:true});
      }catch(error){sendResponse({ok:false,error:error instanceof Error?error.message:"Impossible de démarrer le téléchargement direct."});}
    })();return true;
  }
  if(message.type==="HLS_DOWNLOAD_START"&&message.job&&["video","audio","subtitle","combined"].includes(message.job.mode??"combined")&&((message.job.mode==="audio"&&typeof message.job.audioUrl==="string")||(message.job.mode==="subtitle"&&typeof message.job.subtitleUrl==="string")||(message.job.mode!=="audio"&&message.job.mode!=="subtitle"&&typeof message.job.videoUrl==="string"))){
    void (async()=>{
      try{
        const job=message.job as {jobId:string;videoUrl:string;audioUrl?:string;title:string;fileSuffix?:"video"|"flux"};
        const settingsData=await chrome.storage.local.get(SETTINGS_KEY);
        const settings={...DEFAULT_SETTINGS,...settingsData[SETTINGS_KEY]};
        const jobWithSettings={...job,maxFileSizeMB:settings.maxFileSizeMB};
        await saveJob({jobId:job.jobId,title:job.title,progress:0,message:"En attente de préparation…",status:"running",updatedAt:Date.now()});
        if(!await chrome.offscreen.hasDocument()){
          await chrome.offscreen.createDocument({url:"offscreen/index.html",reasons:["BLOBS" as unknown as chrome.offscreen.Reason],justification:"Assembler les segments HLS autorisés en un fichier téléchargeable."});
        }
        await chrome.runtime.sendMessage({type:"OFFSCREEN_HLS_START",job:jobWithSettings});
        sendResponse({ok:true});
      }catch(error){sendResponse({ok:false,error:error instanceof Error?error.message:"Impossible de démarrer le téléchargement."});}
    })();return true;
  }
});
