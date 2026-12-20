export interface HlsVariant {
  url:string; resolution?:string; bandwidth?:number; codecs?:string;
  videoCodec?:string; audioCodec?:string; frameRate?:number;
  audioGroup?:string; subtitleGroup?:string; label:string;
}
export interface HlsAudioTrack { name:string; language?:string; url?:string; isDefault:boolean; groupId?:string; }
export interface HlsSubtitleTrack { name:string; language?:string; url?:string; groupId?:string; forced:boolean; }
export interface HlsAnalysis {
  ok:boolean; type:"master"|"media"|"encrypted"|"error"; message:string;
  variants:HlsVariant[]; audioTracks:HlsAudioTrack[]; subtitleTracks:HlsSubtitleTrack[];
  segmentCount?:number; durationSeconds?:number;
}
function attributes(line:string):Record<string,string>{
  const result:Record<string,string>={};
  const source=line.slice(line.indexOf(":")+1);
  const regex=/([A-Z0-9_-]+)=("[^"]*"|[^,]*)/g;
  let match:RegExpExecArray|null;
  while((match=regex.exec(source)))result[match[1]]=match[2].replace(/^"|"$/g,"");
  return result;
}
function resolveUri(uri:string,base:string):string{try{return new URL(uri,base).href;}catch{return "";}}
function splitCodecs(raw=""):{video?:string;audio?:string}{
  const codecs=raw.split(",").map(x=>x.trim()).filter(Boolean);
  const audio=/^(mp4a|ac-3|ec-3|opus|vorbis|flac|alac)/i;
  const video=/^(avc1|avc3|hev1|hvc1|vp0[89]|av01|theora|dvh1|dvhe)/i;
  return {video:codecs.find(x=>video.test(x))??codecs.find(x=>!audio.test(x)),audio:codecs.find(x=>audio.test(x))};
}
export async function analyzeHls(rawUrl:string):Promise<HlsAnalysis>{
  const empty={variants:[],audioTracks:[],subtitleTracks:[]};
  if(!/^https?:\/\//i.test(rawUrl))return {ok:false,type:"error",message:"URL HLS invalide.",...empty};
  try{
    const response=await fetch(rawUrl,{method:"GET",credentials:"omit",redirect:"follow",headers:{Accept:"application/vnd.apple.mpegurl, application/x-mpegURL, text/plain"}});
    if(!response.ok)return {ok:false,type:"error",message:`Playlist inaccessible (HTTP ${response.status}). Elle peut nécessiter une session.`,...empty};
    const text=await response.text();
    if(text.length>1_000_000)return {ok:false,type:"error",message:"Playlist trop volumineuse pour être analysée.",...empty};
    if(!text.trimStart().startsWith("#EXTM3U"))return {ok:false,type:"error",message:"La réponse n'est pas une playlist HLS valide.",...empty};
    const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    const encrypted=lines.some(line=>(line.startsWith("#EXT-X-KEY:")||line.startsWith("#EXT-X-SESSION-KEY:"))&&!/METHOD=NONE(?:,|$)/.test(line));
    if(encrypted)return {ok:false,type:"encrypted",message:"Playlist chiffrée détectée. Aucune récupération ou tentative de déchiffrement des clés.",...empty};
    const variants:HlsVariant[]=[];
    const tracks=new Map<string,HlsAudioTrack>();
    const subtitles=new Map<string,HlsSubtitleTrack>();
    for(let i=0;i<lines.length;i++){
      const line=lines[i];
      if(line.startsWith("#EXT-X-STREAM-INF:")){
        const a=attributes(line);let uri="";
        for(let j=i+1;j<lines.length;j++){if(!lines[j].startsWith("#")){uri=lines[j];i=j;break;}}
        const url=resolveUri(uri,response.url||rawUrl);
        if(!url)continue;
        const codecs=splitCodecs(a.CODECS);
        const bandwidth=Number(a["AVERAGE-BANDWIDTH"]||a.BANDWIDTH)||undefined;
        const resolution=a.RESOLUTION;
        const frameRate=Number(a["FRAME-RATE"])||undefined;
        const label=[resolution,frameRate?frameRate+" fps":undefined].filter(Boolean).join(" · ")||(bandwidth?Math.round(bandwidth/1000)+" kb/s":"Qualité inconnue");
        const variant={url,resolution,bandwidth,codecs:a.CODECS,videoCodec:codecs.video,audioCodec:codecs.audio,frameRate,audioGroup:a.AUDIO,subtitleGroup:a.SUBTITLES,label};
        if(!variants.some(v=>v.url===url))variants.push(variant);
      }else if(line.startsWith("#EXT-X-MEDIA:")){
        const a=attributes(line);
        if(a.TYPE==="SUBTITLES"){
          const track:HlsSubtitleTrack={name:a.NAME||"Sous-titres",language:a.LANGUAGE,url:a.URI?resolveUri(a.URI,response.url||rawUrl):undefined,groupId:a["GROUP-ID"],forced:a.FORCED==="YES"};
          const key=[track.groupId,track.language,track.name,track.url??"in-band"].join("|");
          if(!subtitles.has(key))subtitles.set(key,track);
        }else if(a.TYPE==="AUDIO"){
          const url=a.URI?resolveUri(a.URI,response.url||rawUrl):undefined;
          const track:HlsAudioTrack={name:a.NAME||"Audio",language:a.LANGUAGE,url,isDefault:a.DEFAULT==="YES",groupId:a["GROUP-ID"]};
          const key=[track.groupId,track.language,track.name,track.url??"muxed"].join("|");
          if(!tracks.has(key))tracks.set(key,track);
        }
      }
    }
    const audioTracks=[...tracks.values()];
    const subtitleTracks=[...subtitles.values()];
    if(variants.length||audioTracks.length||subtitleTracks.length)return {ok:true,type:"master",message:variants.length+" variante(s) vidéo, "+audioTracks.length+" piste(s) audio et "+subtitleTracks.length+" piste(s) de sous-titres.",variants,audioTracks,subtitleTracks};
    const segmentCount=lines.filter(x=>!x.startsWith("#")).length;
    const durations=lines.filter(x=>x.startsWith("#EXTINF:")).map(x=>Number(x.slice(8).split(",")[0])).filter(Number.isFinite);
    return {ok:true,type:"media",message:"Playlist média HLS analysée. Les segments sont référencés, aucun téléchargement n'est lancé.",...empty,segmentCount,durationSeconds:durations.reduce((a,b)=>a+b,0)};
  }catch{return {ok:false,type:"error",message:"Lecture impossible (réseau, CORS ou accès requis).",...empty};}
}


export interface HlsMediaPlaylist {
  url:string;
  segments:Array<{url:string;range?:string}>;
  initMap?:{url:string;range?:string};
  encrypted:boolean;
  ended:boolean;
}
export async function loadHlsMediaPlaylist(rawUrl:string,pageUrl?:string):Promise<HlsMediaPlaylist>{
  const request:RequestInit={credentials:"include",redirect:"follow",headers:{Accept:"application/vnd.apple.mpegurl, application/x-mpegURL, text/plain"}};
  if(pageUrl){try{const protocol=new URL(pageUrl).protocol;if(protocol==="http:"||protocol==="https:")request.referrer=pageUrl;}catch{/* Ignore an invalid source-page URL. */}}
  let response:Response;
  try{response=await fetch(rawUrl,request);}
  catch(error){throw new Error("Impossible de lire la playlist HLS sur "+new URL(rawUrl).host+" : le navigateur ou le serveur a bloqué la requête (CORS, session ou référent). "+(error instanceof Error?error.message:""));}
  if(!response.ok)throw new Error("Playlist inaccessible (HTTP "+response.status+").");
  const body=await response.text();
  if(body.length>1_000_000||!body.trimStart().startsWith("#EXTM3U"))throw new Error("Playlist HLS invalide ou trop volumineuse.");
  const lines=body.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if(lines.some(x=>(x.startsWith("#EXT-X-KEY:")||x.startsWith("#EXT-X-SESSION-KEY:"))&&!/METHOD=NONE(?:,|$)/.test(x)))throw new Error("Flux chiffré détecté : téléchargement refusé.");
  if(lines.some(x=>x.startsWith("#EXT-X-STREAM-INF:")))throw new Error("Cette URL est une playlist maître. Sélectionne d'abord une qualité.");
  let initMap:HlsMediaPlaylist["initMap"];
  const segments:HlsMediaPlaylist["segments"]=[];
  let pendingRange:string|undefined;
  const previousRangeEnd=new Map<string,number>();
  for(const line of lines){
    if(line.startsWith("#EXT-X-MAP:")){
      const a=attributes(line);if(!a.URI)throw new Error("Segment d'initialisation invalide.");
      const url=resolveUri(a.URI,response.url||rawUrl);
      if(!/^https?:\/\//i.test(url))throw new Error("URL de segment non HTTP(S).");
      if(a.BYTERANGE&&!/@/.test(a.BYTERANGE))throw new Error("Plage d'octets implicite non prise en charge pour le segment d'initialisation.");
      initMap={url,range:a.BYTERANGE};
    }else if(line.startsWith("#EXT-X-BYTERANGE:"))pendingRange=line.slice(line.indexOf(":")+1);
    else if(!line.startsWith("#")){
      const url=resolveUri(line,response.url||rawUrl);
      if(!/^https?:\/\//i.test(url))throw new Error("URL de segment non HTTP(S).");
      let range=pendingRange;
      if(range){
        const match=/^(\d+)(?:@(\d+))?$/.exec(range);
        if(!match)throw new Error("Plage d'octets invalide.");
        const length=Number(match[1]);
        const start=match[2]!==undefined?Number(match[2]):previousRangeEnd.get(url);
        if(start===undefined)throw new Error("Décalage de plage d'octets manquant.");
        range=length+"@"+start;previousRangeEnd.set(url,start+length);
      }
      segments.push({url,range});
      pendingRange=undefined;
    }
  }
  if(!segments.length)throw new Error("Aucun segment média trouvé.");
  if(segments.length>5000)throw new Error("Playlist trop longue (maximum 5 000 segments).");
  return {url:response.url||rawUrl,segments,initMap,encrypted:false,ended:lines.includes("#EXT-X-ENDLIST")};
}
