export interface HlsVariant {
  url:string; resolution?:string; bandwidth?:number; codecs?:string;
  videoCodec?:string; audioCodec?:string; frameRate?:number;
  audioGroup?:string; label:string;
}
export interface HlsAudioTrack { name:string; language?:string; url?:string; isDefault:boolean; groupId?:string; }
export interface HlsAnalysis {
  ok:boolean; type:"master"|"media"|"encrypted"|"error"; message:string;
  variants:HlsVariant[]; audioTracks:HlsAudioTrack[];
  segmentCount?:number; durationSeconds?:number;
}
function attributes(line:string):Record<string,string>{
  const result:Record<string,string>={};
  const source=line.slice(line.indexOf(":")+1);
  const regex=/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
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
  const empty={variants:[],audioTracks:[]};
  if(!/^https?:\/\//i.test(rawUrl))return {ok:false,type:"error",message:"URL HLS invalide.",...empty};
  try{
    const response=await fetch(rawUrl,{method:"GET",credentials:"omit",redirect:"follow",headers:{Accept:"application/vnd.apple.mpegurl, application/x-mpegURL, text/plain"}});
    if(!response.ok)return {ok:false,type:"error",message:`Playlist inaccessible (HTTP ${response.status}). Elle peut nécessiter une session.`,...empty};
    const text=await response.text();
    if(text.length>1_000_000)return {ok:false,type:"error",message:"Playlist trop volumineuse pour être analysée.",...empty};
    if(!text.trimStart().startsWith("#EXTM3U"))return {ok:false,type:"error",message:"La réponse n'est pas une playlist HLS valide.",...empty};
    const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    const encrypted=lines.some(line=>line.startsWith("#EXT-X-KEY:")&&!/METHOD=NONE(?:,|$)/.test(line));
    if(encrypted)return {ok:false,type:"encrypted",message:"Playlist chiffrée détectée. Aucune récupération ou tentative de déchiffrement des clés.",...empty};
    const variants:HlsVariant[]=[];
    const tracks=new Map<string,HlsAudioTrack>();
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
        const variant={url,resolution,bandwidth,codecs:a.CODECS,videoCodec:codecs.video,audioCodec:codecs.audio,frameRate,audioGroup:a.AUDIO,label};
        if(!variants.some(v=>v.url===url))variants.push(variant);
      }else if(line.startsWith("#EXT-X-MEDIA:")&&line.includes("TYPE=AUDIO")){
        const a=attributes(line);
        const url=a.URI?resolveUri(a.URI,response.url||rawUrl):undefined;
        const track={name:a.NAME||"Audio",language:a.LANGUAGE,url,isDefault:a.DEFAULT==="YES",groupId:a["GROUP-ID"]};
        const key=[track.groupId,track.language,track.name,track.url??"muxed"].join("|");
        if(!tracks.has(key))tracks.set(key,track);
      }
    }
    const audioTracks=[...tracks.values()];
    if(variants.length||audioTracks.length)return {ok:true,type:"master",message:`${variants.length} variante(s) vidéo et ${audioTracks.length} piste(s) audio distincte(s).`,variants,audioTracks};
    const segmentCount=lines.filter(x=>!x.startsWith("#")).length;
    const durations=lines.filter(x=>x.startsWith("#EXTINF:")).map(x=>Number(x.slice(8).split(",")[0])).filter(Number.isFinite);
    return {ok:true,type:"media",message:"Playlist média HLS analysée. Les segments sont référencés, aucun téléchargement n'est lancé.",...empty,segmentCount,durationSeconds:durations.reduce((a,b)=>a+b,0)};
  }catch{return {ok:false,type:"error",message:"Lecture impossible (réseau, CORS ou accès requis).",...empty};}
}