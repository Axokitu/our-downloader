import "./popup.css";
import type {MediaCandidate} from "../background/detector";
const scanButton=document.querySelector<HTMLButtonElement>("#scan")!;
const status=document.querySelector<HTMLElement>("#status")!;
const list=document.querySelector<HTMLElement>("#media-list")!;
const count=document.querySelector<HTMLElement>("#count")!;
const pageLabel=document.querySelector<HTMLElement>("#page-label")!;
let activeTabId:number|undefined;
function render(items:MediaCandidate[]):void{
  count.textContent=String(items.length);list.replaceChildren();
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
    }else{const tag=document.createElement("span");tag.className="tag";tag.textContent=item.kind==="hls"?"Flux HLS":"Non pris en charge";row.append(tag);}
    list.append(row);
  });
}
async function refresh():Promise<void>{
  const response=await chrome.runtime.sendMessage({type:"GET_MEDIA",tabId:activeTabId}) as {items:MediaCandidate[]};render(response.items??[]);
}
async function scan():Promise<void>{
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if(!tab?.id||!tab.url){status.textContent="Cette page ne peut pas être analysée.";return;}
  activeTabId=tab.id;
  let origin:string;try{origin=new URL(tab.url).origin;}catch{status.textContent="Page spéciale du navigateur : accès refusé.";return;}
  if(!origin.startsWith("http")){status.textContent="Seules les pages HTTP(S) sont prises en charge.";return;}
  const granted=await chrome.permissions.request({origins:[origin+"/*"]});
  if(!granted){status.textContent="Autorisation refusée. Aucun accès accordé.";return;}
  status.textContent="Analyse en cours…";
  try{
    await chrome.scripting.executeScript({target:{tabId:tab.id},files:["assets/page-scanner.js"]});
    await new Promise(resolve=>setTimeout(resolve,300));await refresh();
    status.textContent="Analyse terminée. La détection réseau continue sur ce domaine autorisé.";
  }catch{status.textContent="Impossible d'analyser cette page (onglet protégé ou inaccessible).";}
}
scanButton.addEventListener("click",()=>{void scan();});
document.querySelector<HTMLButtonElement>("#open-manager")!.addEventListener("click",()=>{void chrome.tabs.create({url:chrome.runtime.getURL("manager/index.html")});});
void chrome.tabs.query({active:true,currentWindow:true}).then(([tab])=>{
  activeTabId=tab?.id;pageLabel.textContent=tab?.title?tab.title.slice(0,60):"Analyse des médias de la page";return refresh();
});