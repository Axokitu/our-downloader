import {addPageCandidates,clearCandidates,getCandidates,startMediaDetector} from "./detector";
import {analyzeHls} from "./hls";
interface DownloadJob {jobId:string;title:string;progress:number;message:string;status:"running"|"complete"|"error";updatedAt:number}
const JOBS_KEY="hlsDownloadJobs";
async function saveJob(update:DownloadJob):Promise<void>{
  const stored=await chrome.storage.local.get(JOBS_KEY);
  const jobs=(stored[JOBS_KEY]??[]) as DownloadJob[];
  await chrome.storage.local.set({[JOBS_KEY]:[update,...jobs.filter(job=>job.jobId!==update.jobId)].slice(0,30)});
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
  if(message.type==="HLS_DOWNLOAD_PROGRESS"&&typeof message.jobId==="string"){
    const progress=Number(message.progress??0);
    const status:DownloadJob["status"]=progress===100?"complete":progress===0?"error":"running";
    void (async()=>{const stored=await chrome.storage.local.get(JOBS_KEY);const previous=((stored[JOBS_KEY]??[]) as DownloadJob[]).find(job=>job.jobId===message.jobId);await saveJob({jobId:message.jobId,title:String(message.title??previous?.title??"Téléchargement HLS"),progress,message:String(message.message??"Téléchargement…"),status,updatedAt:Date.now()});sendResponse({ok:true});})();
    return true;
  }
  if(message.type==="HLS_DOWNLOAD_START"&&message.job&&typeof message.job.videoUrl==="string"){
    void (async()=>{
      try{
        const job=message.job as {jobId:string;videoUrl:string;audioUrl?:string;title:string;fileSuffix?:"video"|"flux"};
        await saveJob({jobId:job.jobId,title:job.title,progress:0,message:"En attente de préparation…",status:"running",updatedAt:Date.now()});
        if(!await chrome.offscreen.hasDocument()){
          await chrome.offscreen.createDocument({url:"offscreen/index.html",reasons:["BLOBS"],justification:"Assembler les segments HLS autorisés en un fichier téléchargeable."});
        }
        await chrome.runtime.sendMessage({type:"OFFSCREEN_HLS_START",job});
        sendResponse({ok:true});
      }catch(error){sendResponse({ok:false,error:error instanceof Error?error.message:"Impossible de démarrer le téléchargement."});}
    })();return true;
  }
});
