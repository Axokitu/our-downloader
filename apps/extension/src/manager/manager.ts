import "./manager.css";
import type {MediaCandidate} from "../background/detector";
interface DownloadJob {jobId:string;title:string;progress:number;message:string;status:"running"|"paused"|"cancelled"|"complete"|"error";updatedAt:number}
const jobsContainer=document.querySelector<HTMLElement>("#jobs")!;
const itemsContainer=document.querySelector<HTMLElement>("#items")!;
const settingsInput=document.querySelector<HTMLInputElement>("#max-file-size")!;
const settingsStatus=document.querySelector<HTMLElement>("#settings-status")!;
function renderJobs(jobs:DownloadJob[]):void{
  jobsContainer.replaceChildren();
  if(!jobs.length){const p=document.createElement("p");p.className="empty";p.textContent="Aucun téléchargement dans l'historique.";jobsContainer.append(p);return;}
  jobs.forEach(job=>{
    const card=document.createElement("article");card.className="job-card";
    const head=document.createElement("div");head.className="job-head";
    const title=document.createElement("strong");title.textContent=job.title;
    const status=document.createElement("span");status.className="job-status "+job.status;status.textContent=job.status==="running"?"En cours":job.status==="paused"?"En pause":job.status==="cancelled"?"Annulé":job.status==="complete"?"Terminé":"Erreur";
    head.append(title,status);
    const track=document.createElement("div");track.className="track";
    const fill=document.createElement("div");fill.className="fill";fill.style.width=Math.max(0,Math.min(100,job.progress))+"%";track.append(fill);
    const footer=document.createElement("div");footer.className="job-foot";
    const message=document.createElement("span");message.textContent=job.message;
    const date=document.createElement("time");date.textContent=new Date(job.updatedAt).toLocaleString();
    footer.append(message,date);
    const actions=document.createElement("div");actions.className="job-actions";
    if(job.status==="running"||job.status==="paused"){
      const control=document.createElement("button");control.className="remove";control.textContent=job.status==="paused"?"Reprendre":"Pause";
      control.disabled=job.status==="running"&&job.message.toLowerCase().includes("assemblage");
      control.title=control.disabled?"La pause n'est pas disponible pendant l'assemblage final.":"";
      control.addEventListener("click",async()=>{control.disabled=true;const r=await chrome.runtime.sendMessage({type:"HLS_DOWNLOAD_CONTROL",jobId:job.jobId,action:job.status==="paused"?"resume":"pause"}) as {ok:boolean;error?:string};if(!r.ok){control.disabled=false;message.textContent=r.error??"Commande impossible."; }});
      actions.append(control);
      const cancel=document.createElement("button");cancel.className="remove";cancel.textContent="Annuler";
      cancel.addEventListener("click",async()=>{cancel.disabled=true;await chrome.runtime.sendMessage({type:"HLS_DOWNLOAD_CONTROL",jobId:job.jobId,action:"cancel"});});
      actions.append(cancel);
    }
    const remove=document.createElement("button");remove.className="remove";remove.textContent="Supprimer";remove.addEventListener("click",async()=>{await chrome.runtime.sendMessage({type:"DELETE_HLS_JOB",jobId:job.jobId});});
    actions.append(remove);card.append(head,track,footer,actions);jobsContainer.append(card);
  });
}
async function refreshJobs():Promise<void>{const r=await chrome.runtime.sendMessage({type:"GET_HLS_JOBS"}) as {jobs:DownloadJob[]};renderJobs(r.jobs??[]);}
chrome.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes.hlsDownloadJobs)renderJobs((changes.hlsDownloadJobs.newValue??[]) as DownloadJob[]);});
async function refreshItems():Promise<void>{
  const response=await chrome.runtime.sendMessage({type:"GET_MEDIA"}) as {items:MediaCandidate[]};
  itemsContainer.replaceChildren();
  if(!(response.items??[]).length){const p=document.createElement("p");p.className="empty";p.textContent="Aucun média détecté pendant cette session.";itemsContainer.append(p);return;}
  [...response.items].reverse().forEach(item=>{
    const card=document.createElement("article");card.className="item";
    const details=document.createElement("div");details.className="details";
    const title=document.createElement("h3");title.textContent=item.title;
    const meta=document.createElement("span");meta.textContent=item.kind.toUpperCase()+" · "+(item.source==="network"?"Réseau":"Page")+" · "+new Date(item.seenAt).toLocaleTimeString();
    details.append(title,meta);card.append(details);
    const badge=document.createElement("span");badge.className="badge";badge.textContent=item.kind==="hls"?"Playlist HLS":item.kind==="dash"?"Manifest DASH":item.kind.toUpperCase();card.append(badge);
    itemsContainer.append(card);
  });
}
async function loadSettings():Promise<void>{const r=await chrome.runtime.sendMessage({type:"GET_HLS_SETTINGS"}) as {settings:{maxFileSizeMB:number}};settingsInput.value=String(r.settings.maxFileSizeMB);}
document.querySelector<HTMLFormElement>("#settings-form")!.addEventListener("submit",async event=>{
  event.preventDefault();const value=Number(settingsInput.value);
  if(!Number.isFinite(value)||value<50||value>4096){settingsStatus.textContent="Entre une valeur comprise entre 50 et 4096 Mo.";return;}
  const r=await chrome.runtime.sendMessage({type:"SAVE_HLS_SETTINGS",settings:{maxFileSizeMB:value}}) as {ok:boolean;settings:{maxFileSizeMB:number}};
  settingsInput.value=String(r.settings.maxFileSizeMB);settingsStatus.textContent="Limite enregistrée : "+r.settings.maxFileSizeMB+" Mo par fichier.";
});
document.querySelector<HTMLButtonElement>("#clear-history")!.addEventListener("click",async()=>{await chrome.runtime.sendMessage({type:"CLEAR_HLS_HISTORY"});await refreshJobs();});
document.querySelector<HTMLButtonElement>("#clear-media")!.addEventListener("click",async()=>{await chrome.runtime.sendMessage({type:"CLEAR_MEDIA"});await refreshItems();});
void Promise.all([refreshJobs(),refreshItems(),loadSettings()]);
