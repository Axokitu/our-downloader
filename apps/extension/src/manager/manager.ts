import "./manager.css";
import type {MediaCandidate} from "../background/detector";
const container=document.querySelector<HTMLElement>("#items")!;
async function refresh():Promise<void>{
  const response=await chrome.runtime.sendMessage({type:"GET_MEDIA"}) as {items:MediaCandidate[]};
  container.replaceChildren();
  if(!(response.items??[]).length){const p=document.createElement("p");p.className="empty";p.textContent="Aucun média détecté pendant cette session.";container.append(p);return;}
  [...response.items].reverse().forEach(item=>{
    const card=document.createElement("article");card.className="item";
    const details=document.createElement("div");details.className="details";
    const title=document.createElement("h2");title.textContent=item.title;
    const url=document.createElement("p");url.textContent=item.url;
    const meta=document.createElement("span");meta.textContent=item.kind.toUpperCase()+" · "+(item.source==="network"?"Réseau":"Page")+" · "+new Date(item.seenAt).toLocaleTimeString();
    details.append(title,url,meta);card.append(details);
    if(item.kind==="video"||item.kind==="audio"){
      const button=document.createElement("button");button.className="download";button.textContent="Télécharger";
      button.addEventListener("click",()=>{void chrome.downloads.download({url:item.url,saveAs:true});});card.append(button);
    }else{const badge=document.createElement("span");badge.className="badge";badge.textContent=item.kind==="hls"?"Playlist HLS":item.kind==="dash"?"Manifest DASH":"Non pris en charge";card.append(badge);}
    container.append(card);
  });
}
document.querySelector<HTMLButtonElement>("#clear")!.addEventListener("click",async()=>{await chrome.runtime.sendMessage({type:"CLEAR_MEDIA"});await refresh();});
void refresh();