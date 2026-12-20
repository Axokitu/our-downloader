export interface HlsVariant {
  url:string;
  resolution?:string;
  bandwidth?:number;
  codecs?:string;
  audioGroup?:string;
  label:string;
}
export interface HlsAudioTrack { name:string; language?:string; url?:string; isDefault:boolean; }
export interface HlsAnalysis {
  ok:boolean;
  type:"master"|"media"|"encrypted"|"error";
  message:string;
  variants:HlsVariant[];
  audioTracks:HlsAudioTrack[];
  segmentCount?:number;
  durationSeconds?:number;
}
function attributes(line:string):Record<string,string>{
  const result:Record<string,string>={};
  const source=line.slice(line.indexOf(":")+1);
  const regex=/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  let match:RegExpExecArray|null;
  while((match=regex.exec(source)))result[match[1]]=match[2].replace(/^"|"$/g,"");
  return result;
}
function resolveUri(uri:string,base:string):string{
  try{return new URL(uri,base).href;}catch{return "";}
}
export async function analyzeHls(rawUrl:string):Promise<HlsAnalysis>{
  if(!/^https?:\/\//i.test(rawUrl))return {ok:false,type:"error",message:"URL HLS invalide.",variants:[],audioTracks:[]};
  try{
    const response=await fetch(rawUrl,{method:"GET",credentials:"omit",redirect:"follow",headers:{Accept:"application/vnd.apple.mpegurl, application/x-mpegURL, text/plain"}});
    if(!response.ok) return {ok:false,type:"error",message:`La playlist est inaccessible (HTTP ${response.status}). Elle peut nécessiter une session.`,variants:[],audioTracks:[]};
    const text=await response.text();
    if(text.length>1_000_000)return {ok:false,type:"error",message:"Playlist trop volumineuse pour être analysée.",variants:[],audioTracks:[]};
    if(!text.trimStart().startsWith("#EXTM3U"))return {ok:false,type:"error",message:"Réponse reçue, mais ce n'est pas une playlist HLS valide.",variants:[],audioTracks:[]};
    const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    const encrypted=lines.some(line=>line.startsWith("#EXT-X-KEY:")&&!/METHOD=NONE(?:,|$)/.test(line));
    if(encrypted)return {ok:false,type:"encrypted",message:"Playlist chiffrée détectée. Our Downloader ne récupère ni ne déchiffre les clés.",variants:[],audioTracks:[]};
    const variants:HlsVariant[]=[];
    const audioTracks:HlsAudioTrack[]=[];
    for(let i=0;i<lines.length;i++){
      const line=lines[i];
      if(line.startsWith("#EXT-X-STREAM-INF:")){
        const a=attributes(line);
        let uri="";
        for(let j=i+1;j<lines.length;j++){if(!lines[j].startsWith("#")){uri=lines[j];i=j;break;}}
        const url=resolveUri(uri,response.url||rawUrl);
        if(url)variants.push({url,resolution:a.RESOLUTION,bandwidth:Number(a["AVERAGE-BANDWIDTH"]||a.BANDWIDTH)||undefined,codecs:a.CODECS,audioGroup:a["AUDIO"],label:a.RESOLUTION||((Number(a.BANDWIDTH)||0)?Math.round(Number(a.BANDWIDTH)/1000)+" kb/s":"Qualité inconnue")});
      }else if(line.startsWith("#EXT-X-MEDIA:")&&/TYPE=AUDIO/.test(line)){
        const a=attributes(line);
        audioTracks.push({name:a.NAME||"Audio",language:a.LANGUAGE,url:a.URI?resolveUri(a.URI,response.url||rawUrl):undefined,isDefault:a.DEFAULT==="YES"});
      }
    }
    if(variants.length||audioTracks.length)return {ok:true,type:"master",message:`${variants.length} qualité(s) vidéo et ${audioTracks.length} piste(s) audio trouvée(s).`,variants,audioTracks};
    const segmentCount=lines.filter(x=>x&&!x.startsWith("#")).length;
    const durations=lines.filter(x=>x.startsWith("#EXTINF:")).map(x=>Number(x.slice(8).split(",")[0])).filter(Number.isFinite);
    return {ok:true,type:"media",message:"Playlist média HLS analysée. Les segments sont référencés, mais aucun téléchargement n'est lancé.",variants:[],audioTracks:[],segmentCount,durationSeconds:durations.reduce((a,b)=>a+b,0)};
  }catch{
    return {ok:false,type:"error",message:"Impossible de lire la playlist (réseau, CORS ou accès requis).",variants:[],audioTracks:[]};
  }
}