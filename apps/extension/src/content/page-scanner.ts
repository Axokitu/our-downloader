(() => {
  type Found={url:string;kind:"video"|"audio"|"hls"|"dash";mimeType?:string;title?:string};
  function kindOf(url:string,type=""):Found["kind"]|undefined{
    const path=url.toLowerCase().split("?")[0],mime=type.toLowerCase();
    if(mime.includes("mpegurl")||path.endsWith(".m3u8"))return "hls";
    if(mime.includes("dash+xml")||path.endsWith(".mpd"))return "dash";
    if(mime.startsWith("video/")||/\.(mp4|webm|mov|m4v|ogv|mkv)$/.test(path))return "video";
    if(mime.startsWith("audio/")||/\.(mp3|m4a|aac|ogg|opus|wav|flac)$/.test(path))return "audio";
    return undefined;
  }
  const found=new Map<string,Found>();
  function add(url:string,type="",title=document.title):void{
    const kind=kindOf(url,type);
    if(kind&&/^https?:\/\//i.test(url))found.set(url,{url,kind,mimeType:type,title});
  }
  document.querySelectorAll("video,audio").forEach(node=>{
    const media=node as HTMLMediaElement;
    add(media.currentSrc||media.src,media.getAttribute("type")??"");
    media.querySelectorAll("source").forEach(source=>add(source.src,source.type));
  });
  document.querySelectorAll("a[href],source[src]").forEach(node=>{
    const url=node instanceof HTMLAnchorElement?node.href:(node as HTMLSourceElement).src;
    add(url,node.getAttribute("type")??"");
  });
  performance.getEntriesByType("resource").forEach(entry=>add(entry.name));
  void chrome.runtime.sendMessage({type:"PAGE_MEDIA_FOUND",items:Array.from(found.values())});
})();