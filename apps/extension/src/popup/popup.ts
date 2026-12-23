import "./popup.css";
import type {MediaCandidate} from "../background/detector";
interface HlsResult {ok:boolean;type:string;message:string;variants:Array<{url:string;label:string;resolution?:string;bandwidth?:number;videoCodec?:string;audioCodec?:string;frameRate?:number;audioGroup?:string;subtitleGroup?:string}>;audioTracks:Array<{name:string;language?:string;isDefault:boolean;groupId?:string;url?:string}>;subtitleTracks:Array<{name:string;language?:string;url?:string;groupId?:string;forced:boolean}>;segmentCount?:number;durationSeconds?:number}
interface DownloadJob {jobId:string;title:string;progress:number;message:string;status:"running"|"paused"|"cancelled"|"complete"|"error";updatedAt:number}
const scanButton=document.querySelector<HTMLButtonElement>("#scan")!;
const clearButton=document.querySelector<HTMLButtonElement>("#clear-media")!;
const status=document.querySelector<HTMLElement>("#status")!;
const list=document.querySelector<HTMLElement>("#media-list")!;
const count=document.querySelector<HTMLElement>("#count")!;
const pageLabel=document.querySelector<HTMLElement>("#page-label")!;
const jobsList=document.querySelector<HTMLElement>("#download-jobs")!;
let activeTabId:number|undefined;
let detectedSubtitleFiles:MediaCandidate[]=[];
let activePageTitle="";
let activePageUrl="";
const directDownloadNames=new Map<number,string>();
chrome.downloads.onChanged.addListener(delta=>{
  const name=directDownloadNames.get(delta.id);
  if(!name)return;
  if(delta.error?.current){
    status.textContent="Téléchargement interrompu ("+delta.error.current+") : "+name;
    directDownloadNames.delete(delta.id);
  }else if(delta.state?.current==="complete"){
    status.textContent="Téléchargement terminé : "+name;
    directDownloadNames.delete(delta.id);
  }
});
function renderJobs(jobs:DownloadJob[]):void{
  jobsList.replaceChildren();
  if(!jobs.length){const empty=document.createElement("p");empty.className="empty";empty.textContent="Aucun téléchargement HLS pour le moment.";jobsList.append(empty);return;}
  jobs.slice(0,8).forEach(job=>{
    const card=document.createElement("article");card.className="job-item";
    const top=document.createElement("div");top.className="job-top";
    const name=document.createElement("strong");name.textContent=job.title;name.title=job.title;
    const percent=document.createElement("span");percent.textContent=job.status==="complete"?"Terminé":job.status==="error"?"Erreur":job.status==="paused"?"En pause":job.status==="cancelled"?"Annulé":job.progress+" %";
    top.append(name,percent);
    const track=document.createElement("div");track.className="progress-track";
    const fill=document.createElement("div");fill.className="progress-fill";fill.style.width=Math.max(0,Math.min(100,job.progress))+"%";track.append(fill);
    const message=document.createElement("p");message.className="progress-label";message.textContent=job.message;
    card.append(top,track,message);
    if(job.status==="running"||job.status==="paused"){
      const actions=document.createElement("div");actions.className="job-actions";
      const control=document.createElement("button");control.className="job-control";control.textContent=job.status==="paused"?"Reprendre":"Pause";
      control.disabled=job.status==="running"&&job.message.toLowerCase().includes("assemblage");
      control.addEventListener("click",async()=>{control.disabled=true;const r=await chrome.runtime.sendMessage({type:"HLS_DOWNLOAD_CONTROL",jobId:job.jobId,action:job.status==="paused"?"resume":"pause"}) as {ok:boolean;error?:string};if(!r.ok){message.textContent=r.error??"Commande impossible.";control.disabled=false;}});
      const cancel=document.createElement("button");cancel.className="job-control";cancel.textContent="Annuler";
      cancel.addEventListener("click",async()=>{cancel.disabled=true;await chrome.runtime.sendMessage({type:"HLS_DOWNLOAD_CONTROL",jobId:job.jobId,action:"cancel"});});
      actions.append(control,cancel);card.append(actions);
    }
    jobsList.append(card);
  });
}
async function refreshJobs():Promise<void>{const result=await chrome.runtime.sendMessage({type:"GET_HLS_JOBS"}) as {jobs:DownloadJob[]};renderJobs(result.jobs??[]);}
chrome.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes.hlsDownloadJobs)renderJobs((changes.hlsDownloadJobs.newValue??[]) as DownloadJob[]);});
function extensionForMime(mime:string):string{
  const type=mime.toLowerCase().split(";")[0].trim();
  const map:Record<string,string>={"video/mp4":".mp4","video/webm":".webm","video/quicktime":".mov","video/x-matroska":".mkv","video/ogg":".ogv","audio/mpeg":".mp3","audio/mp4":".m4a","audio/aac":".aac","audio/ogg":".ogg","audio/opus":".opus","audio/wav":".wav","audio/flac":".flac","application/vnd.apple.mpegurl":".m3u8","application/x-mpegurl":".m3u8"};
  return map[type]??"";
}
function downloadFilename(item:MediaCandidate):string{
  const raw=item.title||"media";
  const safe=raw.replace(/[\\/:*?"<>|\u0000-\u001f]/g,"_").replace(/[. ]+$/,"").slice(0,120)||"media";
  const extFromPath=(item.url.match(/\.([a-z0-9]{2,5})(?:[?#]|$)/i)?.[1]??"").toLowerCase();
  const ext= /^(mp4|webm|mov|m4v|ogv|mkv|mp3|m4a|aac|ogg|opus|wav|flac)$/.test(extFromPath)?"."+extFromPath:extensionForMime(item.mimeType);
  return /\.[a-z0-9]{2,5}$/i.test(safe)?safe:safe+ext;
}
function render(items:MediaCandidate[]):void{
  detectedSubtitleFiles=items.filter(item=>item.kind==="subtitle");
  const visibleItems=items.filter(item=>item.kind!=="subtitle");
  count.textContent=String(visibleItems.length);clearButton.disabled=items.length===0;list.replaceChildren();
  if(!visibleItems.length){const p=document.createElement("p");p.className="empty";p.textContent=detectedSubtitleFiles.length?"Sous-titres détectés : ils seront proposés dans le sélecteur lors de l’analyse HLS.":"Aucun média détecté pour le moment.";list.append(p);return;}
  [...visibleItems].reverse().forEach(item=>{
    const row=document.createElement("article");row.className="media-item";
    const info=document.createElement("div");info.className="media-info";
    const name=document.createElement("strong");name.textContent=item.title;name.title=item.title;
    const meta=document.createElement("span");meta.textContent=item.kind.toUpperCase()+" · "+(item.size?Math.round(item.size/1024)+" Ko":"Taille inconnue");
    info.append(name,meta);
    row.append(info);
    if(item.kind==="video"||item.kind==="audio"){
      const button=document.createElement("button");button.className="download";button.textContent="Télécharger";
      button.addEventListener("click",()=>{
        status.textContent="Démarrage du téléchargement…";
        void chrome.downloads.download({url:item.url,filename:downloadFilename(item),saveAs:true}).then(async downloadId=>{
          directDownloadNames.set(downloadId,item.title);
          status.textContent="Téléchargement en cours : "+item.title;
          const [download]=await chrome.downloads.search({id:downloadId});
          if(download?.state==="interrupted"){
            status.textContent="Téléchargement interrompu ("+(download.error??"cause inconnue")+") : "+item.title;
            directDownloadNames.delete(downloadId);
          }else if(download?.state==="complete"){
            status.textContent="Téléchargement terminé : "+item.title;
            directDownloadNames.delete(downloadId);
          }
        }).catch(error=>{
          const detail=error instanceof Error?error.message:String(error);
          status.textContent="Impossible de démarrer le téléchargement : "+detail;
        });
      });row.append(button);
    }else if(item.kind==="hls"){
      const button=document.createElement("button");button.className="download";button.textContent="Analyser";
      button.addEventListener("click",()=>{void inspectHls(item.url,item.title,row);});row.append(button);
    }else{const tag=document.createElement("span");tag.className="tag";
      let isYouTube=false;
      try{isYouTube=/\.googlevideo\.com$/i.test(new URL(item.url).hostname);}catch{/* Ignore malformed media URLs. */}
      if(isYouTube){
        const isUmp=item.title.toLowerCase().includes("transport ump")||item.mimeType.toLowerCase().includes("application/vnd.yt-ump");
        const streamType=item.title.toLowerCase().includes("flux audio")?"audio":item.title.toLowerCase().includes("flux vidéo")?"vidéo":"adaptatif";
        if(isUmp){
          tag.textContent="Non téléchargeable : YouTube utilise le transport UMP. Our Downloader ne prend pas en charge ce format.";
          tag.title="Le flux est détecté, mais il ne s'agit pas d'un fichier audio ou vidéo direct accessible.";
        }else{
          tag.textContent="Flux "+streamType+" YouTube détecté · format adaptatif non pris en charge.";
        }
      }else{tag.textContent="Manifest DASH · analyse à venir";}
      row.append(tag);
    }
    list.append(row);
  });
}
function addSelect(parent:HTMLElement,labelText:string,options:Array<{value:string;label:string}>):HTMLSelectElement{
  const wrap=document.createElement("label");wrap.className="choice";wrap.textContent=labelText;
  const select=document.createElement("select");options.forEach(option=>{const el=document.createElement("option");el.value=option.value;el.textContent=option.label;select.append(el);});
  wrap.append(select);parent.append(wrap);return select;
}
function addDownloadControls(details:HTMLElement,title:string,videoUrl:string,audioTracks:Array<{name:string;language?:string;isDefault:boolean;groupId?:string;url?:string}>,variantGroup?:string,fileSuffix="flux",subtitleTracks:Array<{name:string;language?:string;url?:string;groupId?:string;forced:boolean}>=[],subtitleGroup?:string):void{
  const controls=document.createElement("div");controls.className="hls-controls";
  const audioChoices=variantGroup?audioTracks.filter(t=>Boolean(t.url)&&t.groupId===variantGroup):audioTracks.filter(t=>Boolean(t.url));
  const groupedSubtitles=subtitleGroup?subtitleTracks.filter(t=>Boolean(t.url)&&t.groupId===subtitleGroup):[];
  const hlsSubtitleChoices=groupedSubtitles.length?groupedSubtitles:subtitleTracks.filter(t=>Boolean(t.url));
  const detectedChoices=detectedSubtitleFiles.map(item=>({name:item.title,language:(item.title.match(/[_-]([a-z]{2})(?:\.[^.]+)?$/i)?.[1]??undefined)?.toLowerCase(),url:item.url,forced:false}));
  const subtitleChoices=[...hlsSubtitleChoices,...detectedChoices.filter(candidate=>!hlsSubtitleChoices.some(track=>track.url===candidate.url))];
  const audioSelect=audioChoices.length?addSelect(controls,"Piste audio",audioChoices.map((t,i)=>({value:String(i),label:[t.name,t.language,t.isDefault?"Par défaut":undefined].filter(Boolean).join(" · ")}))):undefined;
  if(audioSelect){const preferred=audioChoices.findIndex(t=>t.isDefault);audioSelect.value=String(preferred>=0?preferred:0);}
  const subtitleSelect=subtitleChoices.length?addSelect(controls,"Sous-titres",subtitleChoices.map((t,i)=>({value:String(i),label:[t.name,t.language,t.forced?"Forcés":undefined].filter(Boolean).join(" · ")}))):undefined;
  const progress=document.createElement("p");progress.className="progress-label";progress.textContent="Choisis les pistes à télécharger.";
  const startJob=async(button:HTMLButtonElement,mode:"video"|"audio"|"subtitle"|"combined",audio?:{name:string;language?:string;url?:string},subtitle?:{name:string;language?:string;url?:string})=>{
    button.disabled=true;progress.textContent="Préparation…";
    const jobId=crypto.randomUUID();
    const result=await chrome.runtime.sendMessage({type:"HLS_DOWNLOAD_START",job:{jobId,mode,videoUrl:mode==="audio"||mode==="subtitle"?undefined:videoUrl,audioUrl:audio?.url??(mode==="audio"?videoUrl:undefined),subtitleUrl:subtitle?.url,title:title+(mode==="video"?" - vidéo":mode==="audio"?" - audio":mode==="subtitle"?" - sous-titres":""),fileSuffix,audioName:audio?.name,audioLanguage:audio?.language,subtitleName:subtitle?.name,subtitleLanguage:subtitle?.language,pageUrl:activePageUrl}}) as {ok:boolean;error?:string};
    progress.textContent=result.ok?"Téléchargement lancé. Consulte l'activité ci-dessous.":(result.error??"Impossible de démarrer.");
    if(!result.ok)button.disabled=false;
  };
  const makeButton=(labelText:string,mode:"video"|"audio"|"subtitle"|"combined",resolveTracks?:()=>{audio?:{name:string;language?:string;url?:string};subtitle?:{name:string;language?:string;url?:string}})=>{
    const button=document.createElement("button");button.className="download hls-download";button.textContent=labelText;
    button.addEventListener("click",()=>{const tracks=resolveTracks?.()??{};void startJob(button,mode,tracks.audio,tracks.subtitle);});
    controls.append(button);return button;
  };
  makeButton("Télécharger la vidéo seule","video");
  makeButton("Télécharger l’audio seul","audio",()=>({audio:audioChoices.length?audioChoices[Number(audioSelect?.value??0)]:undefined}));
  if(subtitleChoices.length)makeButton("Télécharger les sous-titres seuls","subtitle",()=>({subtitle:subtitleChoices[Number(subtitleSelect?.value??0)]}));
  if(audioChoices.length||subtitleChoices.length){
    const note=document.createElement("p");note.className="download-note";note.textContent="Tu peux aussi réunir les pistes sélectionnées dans un seul fichier MKV.";controls.append(note);
    makeButton("Télécharger ensemble (MKV)","combined",()=>({audio:audioChoices[Number(audioSelect?.value??0)],subtitle:subtitleChoices[Number(subtitleSelect?.value??0)]}));
  }
  controls.append(progress);details.append(controls);
}
interface PageHlsDiagnostic {ok:boolean;stage:"playlist"|"segment"|"permission";status?:number;detail:string}
async function diagnoseHlsFromPage(playlistUrl:string):Promise<PageHlsDiagnostic>{
  if(activeTabId===undefined)return {ok:false,stage:"permission",detail:"Onglet actif introuvable."};
  try{
    const injected=await chrome.scripting.executeScript({
      target:{tabId:activeTabId},
      world:"MAIN",
      args:[playlistUrl],
      func:async(rawUrl:string)=>{
        const read=async(url:string,stage:"playlist"|"segment"):Promise<{ok:true;status:number;body:string;responseUrl:string}|{ok:false;stage:"playlist"|"segment";status?:number;detail:string}>=>{
          let response:Response;
          try{response=await fetch(url,{method:"GET",credentials:"include",redirect:"follow",cache:"no-store",headers:{Accept:"application/vnd.apple.mpegurl, application/x-mpegURL, text/plain"}});}
          catch(error){return {ok:false,stage,detail:error instanceof Error?error.message:"Requête refusée par le navigateur."};}
          if(!response.ok){try{await response.body?.cancel();}catch{}return {ok:false,stage,status:response.status,detail:"Réponse HTTP "+response.status+"."};}
          const body=await response.text();
          return {ok:true,status:response.status,body,responseUrl:response.url};
        };
        const firstMediaResource=(body:string,base:string):string|undefined=>{
          const lines=body.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
          let nextIsVariant=false;
          for(const line of lines){
            if(line.startsWith("#EXT-X-STREAM-INF:")){nextIsVariant=true;continue;}
            if(line.startsWith("#"))continue;
            if(nextIsVariant||!line.startsWith("#")){try{return new URL(line,base).href;}catch{return undefined;}}
          }
          return undefined;
        };
        try{
          let playlist=await read(rawUrl,"playlist");
          if(!playlist.ok)return {ok:false,stage:"playlist",status:playlist.status,detail:playlist.detail};
          let body=playlist.body as string;
          let base=playlist.responseUrl as string;
          if(body.length>1000000||!body.trimStart().startsWith("#EXTM3U"))return {ok:false,stage:"playlist",detail:"Réponse reçue, mais ce n'est pas une playlist HLS lisible."};
          if(body.includes("#EXT-X-STREAM-INF:")){
            const variantUrl=firstMediaResource(body,base);
            if(!variantUrl)return {ok:false,stage:"playlist",detail:"Playlist maître reçue, mais aucune variante vidéo n'a été trouvée."};
            playlist=await read(variantUrl,"playlist");
            if(!playlist.ok)return {ok:false,stage:"playlist",status:playlist.status,detail:"Variante HLS : "+playlist.detail};
            body=playlist.body as string;base=playlist.responseUrl as string;
          }
          const segmentUrl=firstMediaResource(body,base);
          if(!segmentUrl)return {ok:false,stage:"segment",detail:"Playlist lisible, mais aucun segment n'a été trouvé."};
          let response:Response;
          try{response=await fetch(segmentUrl,{method:"GET",credentials:"include",redirect:"follow",cache:"no-store",headers:{Range:"bytes=0-0"}});}
          catch(error){return {ok:false,stage:"segment",detail:error instanceof Error?error.message:"Requête du segment refusée par le navigateur."};}
          const status=response.status;
          try{await response.body?.cancel();}catch{}
          if(!response.ok)return {ok:false,stage:"segment",status,detail:"Réponse HTTP "+status+" pour le premier segment."};
          return {ok:true,stage:"segment",status,detail:"Playlist et premier segment accessibles depuis la page."};
        }catch(error){return {ok:false,stage:"playlist",detail:error instanceof Error?error.message:"Erreur de diagnostic inconnue."};}
      }
    });
    const result=injected[0]?.result as PageHlsDiagnostic|undefined;
    return result??{ok:false,stage:"permission",detail:"Le navigateur n'a retourné aucun résultat."};
  }catch(error){
    return {ok:false,stage:"permission",detail:error instanceof Error?error.message:"Injection refusée (page protégée ou inaccessible)."};
  }
}

async function inspectHls(url:string,title:string,row:HTMLElement):Promise<void>{
  row.querySelector(".hls-details")?.remove();
  const details=document.createElement("div");details.className="hls-details";details.textContent="Lecture de la playlist…";row.append(details);
  try{
    const [diagnostic,result]=await Promise.all([
      diagnoseHlsFromPage(url),
      chrome.runtime.sendMessage({type:"ANALYZE_HLS",url}) as Promise<HlsResult>
    ]);
    details.replaceChildren();
    const diagnosticLine=document.createElement("p");
    diagnosticLine.className="download-note";
    diagnosticLine.textContent=diagnostic.ok
      ?"Test complémentaire depuis la page web : playlist et premier segment accessibles (HTTP "+(diagnostic.status??"OK")+")."
      :"Test complémentaire depuis la page web : accès non confirmé à l'étape "+diagnostic.stage+" — "+diagnostic.detail;
    details.append(diagnosticLine);
    const diagnosticNote=document.createElement("p");
    diagnosticNote.className="download-note";
    diagnosticNote.textContent="Ce test utilise le contexte de la page et ses règles CORS. Un échec ici ne signifie pas que le téléchargement est impossible : Our Downloader utilise un contexte distinct pour récupérer les médias.";
    details.append(diagnosticNote);
    const message=document.createElement("p");message.textContent=result.message;details.append(message);
    if(result.type==="encrypted"||!result.ok)return;
    if(result.variants.length){
      const videoSelect=addSelect(details,"Résolution vidéo",result.variants.map((v,i)=>({value:String(i),label:[v.label,v.bandwidth?Math.round(v.bandwidth/1000)+" kb/s":undefined,v.videoCodec].filter(Boolean).join(" — ")})));
      const controlsHost=document.createElement("div");details.append(controlsHost);
      const renderControls=()=>{controlsHost.replaceChildren();const variant=result.variants[Number(videoSelect.value)];addDownloadControls(controlsHost,(activePageTitle||title)+" "+variant.label,variant.url,result.audioTracks,variant.audioGroup,"video",result.subtitleTracks,variant.subtitleGroup);};
      videoSelect.addEventListener("change",renderControls);renderControls();
    }else if(result.type==="media"){
      addDownloadControls(details,activePageTitle||title,url,[],undefined,"flux",[],undefined);
      if(result.segmentCount!==undefined){const p=document.createElement("p");p.textContent=`${result.segmentCount} segments · ${Math.round(result.durationSeconds??0)} s`;details.append(p);}
    }
    if(result.audioTracks.length){
      const heading=document.createElement("strong");heading.textContent="Pistes audio disponibles";details.append(heading);
      result.audioTracks.forEach(a=>{const p=document.createElement("p");p.textContent=[a.name,a.language,a.isDefault?"Par défaut":undefined,a.url?"Piste séparée":"Audio intégré"].filter(Boolean).join(" · ");details.append(p);});
    }
    if(result.subtitleTracks.length){
      const heading=document.createElement("strong");heading.textContent="Sous-titres détectés";details.append(heading);
      result.subtitleTracks.forEach(track=>{const p=document.createElement("p");p.textContent=[track.name,track.language,track.forced?"Forcés":undefined,track.url?"Piste externe":"Intégrés au flux"].filter(Boolean).join(" · ");details.append(p);});
      const note=document.createElement("p");note.className="download-note";note.textContent="La piste sélectionnée sera intégrée au fichier MKV final.";details.append(note);
    }
  }catch{details.textContent="Erreur lors de l'analyse de la playlist.";}
}
async function refresh():Promise<void>{const response=await chrome.runtime.sendMessage({type:"GET_MEDIA",tabId:activeTabId}) as {items:MediaCandidate[]};render(response.items??[]);}
async function clearCurrentTab():Promise<void>{
  if(activeTabId===undefined)return;clearButton.disabled=true;
  try{await chrome.runtime.sendMessage({type:"CLEAR_MEDIA",tabId:activeTabId});await refresh();status.textContent="Liste des médias de cet onglet effacée.";}
  catch{status.textContent="Impossible d'effacer la liste. Réessaie.";await refresh();}
}
async function scan():Promise<void>{
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if(!tab?.id||!tab.url){status.textContent="Cette page ne peut pas être analysée.";return;}
  activeTabId=tab.id;activePageUrl=tab.url;
  let origin:string;try{origin=new URL(tab.url).origin;}catch{status.textContent="Page spéciale du navigateur : accès refusé.";return;}
  if(!origin.startsWith("http")){status.textContent="Seules les pages HTTP(S) sont prises en charge.";return;}
  status.textContent="Analyse en cours…";
  try{await chrome.scripting.executeScript({target:{tabId:tab.id},files:["assets/page-scanner.js"]});await new Promise(resolve=>setTimeout(resolve,300));await refresh();status.textContent="Analyse terminée.";}
  catch{status.textContent="Impossible d'analyser cette page (onglet protégé ou inaccessible).";}
}
scanButton.addEventListener("click",()=>{void scan();});
clearButton.addEventListener("click",()=>{void clearCurrentTab();});
document.querySelector<HTMLButtonElement>("#open-manager")!.addEventListener("click",()=>{void chrome.tabs.create({url:chrome.runtime.getURL("manager/index.html")});});
void chrome.tabs.query({active:true,currentWindow:true}).then(([tab])=>{activeTabId=tab?.id;activePageUrl=tab?.url||"";activePageTitle=tab?.title?.trim()||"";pageLabel.textContent=tab?.title?tab.title.slice(0,60):"Analyse des médias de la page";return refresh();});
void refreshJobs();
