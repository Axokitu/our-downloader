import "./popup.css";
import type {MediaCandidate} from "../background/detector";
interface HlsResult {ok:boolean;type:string;message:string;variants:Array<{url:string;label:string;resolution?:string;bandwidth?:number;videoCodec?:string;audioCodec?:string;frameRate?:number}>;audioTracks:Array<{name:string;language?:string;isDefault:boolean;groupId?:string}>;segmentCount?:number;durationSeconds?:number}
const scanButton=document.querySelector<HTMLButtonElement>("#scan")!;
const clearButton=document.querySelector<HTMLButtonElement>("#clear-media")!;
const status=document.querySelector<HTMLElement>("#status")!;
const list=document.querySelector<HTMLElement>("#media-list")!;
const count=document.querySelector<HTMLElement>("#count")!;
const pageLabel=document.querySelector<HTMLElement>("#page-label")!;
let activeTabId:number|undefined;
function render(items:MediaCandidate[]):void{
  count.textContent=String(items.length);clearButton.disabled=items.length===0;list.replaceChildren();
  if(!items.length){const p=document.createElement("p");p.className="empty";p.textContent="Aucun média détecté pour le moment.";list.append(p);return;}
  [...items].reverse().forEach(item=>{
    const row=document.createElement("article");row.className="media-item";
    const info=document.createElement("div");info.className="media-info";
    const name=document.createElement("strong");name.textContent=item.title;
    const meta=document.createElement("span");meta.textContent=item.kind.toUpperCase()+" · "+(item.size?Math.round(item.size/1024)+" Ko":"Taille inconnue");
    info.append(name,meta);row.append(info);
    if(item.kind==="video"||item.kind==="audio"){
      const button=document.createElement("button");button.className="download";button.textContent="Télécharger";
      button.addEventListener("click",()=>{void chrome.downloads.download({url:item.url,saveAs:true}).catch(()=>{status.textContent="Téléchargement impossible : le site peut exiger une session ou protéger ce média.";});});row.append(button);
    }else if(item.kind==="hls"){
      const button=document.createElement("button");button.className="download";button.textContent="Analyser";
      button.addEventListener("click",()=>{void inspectHls(item.url,row);});row.append(button);
    }else{const tag=document.createElement("span");tag.className="tag";tag.textContent="Manifest DASH · analyse à venir";row.append(tag);}
    list.append(row);
  });
}
async function inspectHls(url:string,row:HTMLElement):Promise<void>{
  row.querySelector(".hls-details")?.remove();
  const details=document.createElement("div");details.className="hls-details";details.textContent="Lecture de la playlist…";row.append(details);
  try{
    const result=await chrome.runtime.sendMessage({type:"ANALYZE_HLS",url}) as HlsResult;
    details.replaceChildren();
    const message=document.createElement("p");message.textContent=result.message;details.append(message);
    if(result.variants.length){
      const heading=document.createElement("strong");heading.textContent="Qualités vidéo";details.append(heading);
      result.variants.forEach(v=>{
        const p=document.createElement("p");
        const codec=[v.videoCodec?"Vidéo "+v.videoCodec:undefined,v.audioCodec?"Audio "+v.audioCodec:undefined].filter(Boolean).join(" · ");
        p.textContent=[v.label,v.bandwidth?Math.round(v.bandwidth/1000)+" kb/s":undefined,codec].filter(Boolean).join(" — ");
        details.append(p);
      });
    }
    if(result.audioTracks.length){
      const heading=document.createElement("strong");heading.textContent="Pistes audio";details.append(heading);
      result.audioTracks.forEach(a=>{const p=document.createElement("p");p.textContent=[a.name,a.language,a.isDefault?"Par défaut":undefined].filter(Boolean).join(" · ");details.append(p);});
    }
    if(result.segmentCount!==undefined){const p=document.createElement("p");p.textContent=`${result.segmentCount} segments · ${Math.round(result.durationSeconds??0)} s`;details.append(p);}
  }catch{details.textContent="Erreur lors de l'analyse de la playlist.";}
}
async function refresh():Promise<void>{const response=await chrome.runtime.sendMessage({type:"GET_MEDIA",tabId:activeTabId}) as {items:MediaCandidate[]};render(response.items??[]);}
async function clearCurrentTab():Promise<void>{
  if(activeTabId===undefined)return;
  clearButton.disabled=true;
  try{
    await chrome.runtime.sendMessage({type:"CLEAR_MEDIA",tabId:activeTabId});
    await refresh();
    status.textContent="Liste des médias de cet onglet effacée.";
  }catch{
    status.textContent="Impossible d'effacer la liste. Réessaie.";
    await refresh();
  }
}
async function scan():Promise<void>{
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if(!tab?.id||!tab.url){status.textContent="Cette page ne peut pas être analysée.";return;}
  activeTabId=tab.id;
  let origin:string;try{origin=new URL(tab.url).origin;}catch{status.textContent="Page spéciale du navigateur : accès refusé.";return;}
  if(!origin.startsWith("http")){status.textContent="Seules les pages HTTP(S) sont prises en charge.";return;}
  status.textContent="Analyse en cours…";
  try{await chrome.scripting.executeScript({target:{tabId:tab.id},files:["assets/page-scanner.js"]});await new Promise(resolve=>setTimeout(resolve,300));await refresh();status.textContent="Analyse terminée. La détection réseau est active sur les pages HTTP(S).";}
  catch{status.textContent="Impossible d'analyser cette page (onglet protégé ou inaccessible).";}
}
scanButton.addEventListener("click",()=>{void scan();});
clearButton.addEventListener("click",()=>{void clearCurrentTab();});
document.querySelector<HTMLButtonElement>("#open-manager")!.addEventListener("click",()=>{void chrome.tabs.create({url:chrome.runtime.getURL("manager/index.html")});});
void chrome.tabs.query({active:true,currentWindow:true}).then(([tab])=>{activeTabId=tab?.id;pageLabel.textContent=tab?.title?tab.title.slice(0,60):"Analyse des médias de la page";return refresh();});