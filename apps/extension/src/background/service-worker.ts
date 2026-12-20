import {addPageCandidates,clearCandidates,getCandidates,startMediaDetector} from "./detector";
import {analyzeHls} from "./hls";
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
  if(message.type==="HLS_DOWNLOAD_PROGRESS"){sendResponse({ok:true});return;}
  if(message.type==="HLS_DOWNLOAD_START"&&message.job&&typeof message.job.videoUrl==="string"){
    void (async()=>{
      try{
        if(!await chrome.offscreen.hasDocument()){
          await chrome.offscreen.createDocument({url:"offscreen/index.html",reasons:["BLOBS"],justification:"Assembler les segments HLS autorisés en un fichier téléchargeable."});
        }
        await chrome.runtime.sendMessage({type:"OFFSCREEN_HLS_START",job:message.job});
        sendResponse({ok:true});
      }catch(error){sendResponse({ok:false,error:error instanceof Error?error.message:"Impossible de démarrer le téléchargement."});}
    })();return true;
  }
});