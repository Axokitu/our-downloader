export type MediaKind = "video" | "audio" | "subtitle" | "hls" | "dash" | "unknown";
export interface MediaCandidate {
  id:string; tabId:number; url:string; kind:MediaKind; mimeType:string;
  size?:number; title:string; debugInfo?:string; source:"network"|"page"; seenAt:number;
}
const KEY="mediaCandidates";
const LIMIT=200;
let writeQueue:Promise<void>=Promise.resolve();

function pathnameOf(rawUrl:string):string {
  try { return new URL(rawUrl).pathname.toLowerCase(); }
  catch { return rawUrl.toLowerCase().split("?")[0].split("#")[0]; }
}
function isTechnicalAsset(url:string):boolean {
  const name=pathnameOf(url).split("/").pop()??"";
  // ISO-BMFF initialization fragments are not standalone playable videos.
  if (/^(init|initialization|bootstrap)[-_]/i.test(name)) return true;
  // Common UI sound effects should not appear as downloadable page media.
  if (/^(open|close|success|failure|error|warning|no[_-]?input|notification|click|hover|confirm)([-_.]|$)/i.test(name)) return true;
  return false;
}
function isYouTubePlaybackUrl(url:string):boolean {
  try {
    const parsed=new URL(url);
    return /(^|\.)googlevideo\.com$/i.test(parsed.hostname) && parsed.pathname.toLowerCase()==="/videoplayback";
  } catch { return false; }
}
function classify(url:string,mime:string):MediaKind {
  const type=mime.toLowerCase().split(";")[0].trim();
  const path=pathnameOf(url);
  // YouTube adaptive streams can omit useful MIME headers; host and path are sufficient to identify them.
  if(isYouTubePlaybackUrl(url))return "dash";
  if(type.includes("mpegurl")||type.includes("vnd.apple.mpegurl")||path.endsWith(".m3u8"))return "hls";
  if(type.includes("dash+xml")||path.endsWith(".mpd"))return "dash";
  if(type.includes("text/vtt")||type.includes("subrip")||type.includes("ttml")||/\.(vtt|srt|ass|ssa|ttml|dfxp)$/.test(path))return "subtitle";
  if(type.startsWith("video/")||/\.(mp4|webm|mov|m4v|ogv|mkv)$/.test(path))return "video";
  if(type.startsWith("audio/")||/\.(mp3|m4a|aac|ogg|opus|wav|flac)$/.test(path))return "audio";
  return "unknown";
}
function idFor(url:string):string{return url.slice(0,240)+":"+url.length;}

function youtubeDebugInfo(url:string,responseMime=""):string|undefined{
  if(!isYouTubePlaybackUrl(url))return undefined;
  try{
    const params=new URL(url).searchParams;
    const fields:string[]=[];
    const itag=params.get("itag");
    const mime=params.get("mime");
    const quality=params.get("quality");
    const fps=params.get("fps");
    const audioTrack=params.get("audio_track");
    if(itag)fields.push("itag="+itag);
    if(mime)fields.push("mime="+mime);
    if(responseMime)fields.push("Content-Type="+responseMime.split(";")[0].trim());
    if(quality)fields.push("qualité="+quality);
    if(fps)fields.push("fps="+fps);
    if(audioTrack)fields.push("audio_track="+audioTrack);
    return fields.length?fields.join(" · "):"Aucun paramètre itag/mime/qualité reçu";
  }catch{return "Paramètres du flux illisibles";}
}

function youtubeStreamKey(candidate:MediaCandidate):string|undefined{
  if(!isYouTubePlaybackUrl(candidate.url))return undefined;
  try{
    const parsed=new URL(candidate.url);
    const itag=parsed.searchParams.get("itag");
    // UMP requests do not expose an itag: group them as one unsupported transport indicator.
    return itag?"youtube:"+candidate.tabId+":"+itag:"youtube-unknown:"+candidate.tabId+":"+parsed.hostname+parsed.pathname;
  }catch{return undefined;}
}

async function storeNow(candidate:MediaCandidate):Promise<void>{
  const data=await chrome.storage.session.get(KEY);
  const all=(data[KEY] as MediaCandidate[]|undefined)??[];
  const streamKey=youtubeStreamKey(candidate);
  const unique=all.filter(x=>{
    if(x.tabId!==candidate.tabId)return true;
    if(x.url===candidate.url)return false;
    return !streamKey||youtubeStreamKey(x)!==streamKey;
  });
  const other=unique.filter(x=>x.tabId!==candidate.tabId);
  const current=unique.filter(x=>x.tabId===candidate.tabId).slice(-(LIMIT-1));
  await chrome.storage.session.set({[KEY]:other.concat(current,candidate)});
  await chrome.action.setBadgeText({tabId:candidate.tabId,text:String(Math.min(current.length+1,99))});
  await chrome.action.setBadgeBackgroundColor({tabId:candidate.tabId,color:"#2563eb"});
}
function store(candidate:MediaCandidate):Promise<void>{
  const operation=writeQueue.then(()=>storeNow(candidate));
  writeQueue=operation.catch(()=>undefined);
  return operation;
}
export function startMediaDetector():void{
  if(!chrome.webRequest.onHeadersReceived.hasListener(onHeadersReceived)){
    chrome.webRequest.onHeadersReceived.addListener(onHeadersReceived,{urls:["http://*/*","https://*/*"]},["responseHeaders"]);
  }
  if(!chrome.webRequest.onBeforeRequest.hasListener(onBeforeRequest)){
    chrome.webRequest.onBeforeRequest.addListener(onBeforeRequest,{urls:["http://*/*","https://*/*"]});
  }
}
function onBeforeRequest(details:chrome.webRequest.WebRequestBodyDetails):void{
  if(details.tabId<0||!isYouTubePlaybackUrl(details.url))return;
  let title="YouTube · flux adaptatif";
  try{
    const declaredMime=(new URL(details.url).searchParams.get("mime")??"").toLowerCase();
    title="YouTube · "+(declaredMime.startsWith("audio/")?"flux audio adaptatif":declaredMime.startsWith("video/")?"flux vidéo adaptatif":"flux adaptatif (type à confirmer)");
  }catch{/* Keep the generic title. */}
  void store({id:idFor(details.url),tabId:details.tabId,url:details.url,kind:"dash",mimeType:"",
    title,debugInfo:youtubeDebugInfo(details.url),source:"network",seenAt:Date.now()});
}
function onHeadersReceived(details:chrome.webRequest.WebResponseHeadersDetails):void{
  if(details.tabId<0)return;
  const headers=details.responseHeaders??[];
  const mime=headers.find(x=>x.name.toLowerCase()==="content-type")?.value??"";
  const kind=classify(details.url,mime);
  if(kind==="unknown"||isTechnicalAsset(details.url)||/\.(ts|m4s|cmfv|cmfa)$/.test(pathnameOf(details.url)))return;
  const length=headers.find(x=>x.name.toLowerCase()==="content-length")?.value;
  const size=length&&/^\d+$/.test(length)?Number(length):undefined;
  // Tiny sound files are commonly player/UI effects, not the media being watched.
  if(kind==="audio"&&size!==undefined&&size<12*1024)return;
  let title=pathnameOf(details.url).split("/").pop()||"Média sans nom";
  if(kind==="dash"){
    try {
      const parsed=new URL(details.url);
      if (/(^|\.)googlevideo\.com$/i.test(parsed.hostname)) {
        const declaredMime=(parsed.searchParams.get("mime")??mime).toLowerCase();
        title=declaredMime.includes("application/vnd.yt-ump")?"YouTube · transport UMP":
          declaredMime.startsWith("audio/")?"YouTube · flux audio adaptatif":
          declaredMime.startsWith("video/")?"YouTube · flux vidéo adaptatif":"YouTube · flux adaptatif (type à confirmer)";
      }
    } catch { /* Keep the fallback title. */ }
  }
  void store({id:idFor(details.url),tabId:details.tabId,url:details.url,kind,mimeType:mime,
    size,title,debugInfo:youtubeDebugInfo(details.url,mime),source:"network",seenAt:Date.now()});
}
export async function addPageCandidates(tabId:number,items:Array<{url:string;kind:MediaKind;mimeType?:string;title?:string}>):Promise<void>{
  for(const item of items.slice(0,LIMIT)){
    if(!/^https?:\/\//i.test(item.url)||isTechnicalAsset(item.url))continue;
    await store({id:idFor(item.url),tabId,url:item.url,kind:item.kind,mimeType:item.mimeType??"",
      title:item.title??pathnameOf(item.url).split("/").pop()??"Média",source:"page",seenAt:Date.now()});
  }
}
export async function getCandidates(tabId?:number):Promise<MediaCandidate[]>{
  await writeQueue;
  const data=await chrome.storage.session.get(KEY);
  const all=(data[KEY] as MediaCandidate[]|undefined)??[];
  return tabId===undefined?all:all.filter(x=>x.tabId===tabId);
}
export async function clearCandidates(tabId?:number):Promise<void>{
  await writeQueue;
  if(tabId===undefined){await chrome.storage.session.remove(KEY);return;}
  const all=await getCandidates();
  await chrome.storage.session.set({[KEY]:all.filter(x=>x.tabId!==tabId)});
  await chrome.action.setBadgeText({tabId,text:""});
}