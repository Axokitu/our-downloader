(() => {
  type Found={url:string;kind:"video"|"audio"|"subtitle"|"hls"|"dash";mimeType?:string;title?:string};
  function pathOf(raw:string):string {
    try { return new URL(raw,location.href).pathname.toLowerCase(); }
    catch { return raw.toLowerCase().split("?")[0]; }
  }
  function isUiOrInitAsset(url:string):boolean {
    const name=pathOf(url).split("/").pop()??"";
    return /^(init|initialization|bootstrap)[-_]/i.test(name) ||
      /^(open|close|success|failure|error|warning|no[_-]?input|notification|click|hover|confirm)([-_.]|$)/i.test(name);
  }
  function kindOf(url:string,type=""):Found["kind"]|undefined{
    const path=pathOf(url),mime=type.toLowerCase();
    if(isUiOrInitAsset(url))return undefined;
    if(mime.includes("mpegurl")||path.endsWith(".m3u8"))return "hls";
    if(mime.includes("dash+xml")||path.endsWith(".mpd"))return "dash";
    if(mime.includes("text/vtt")||mime.includes("subrip")||mime.includes("ttml")||/\\.(vtt|srt|ass|ssa|ttml|dfxp)$/.test(path))return "subtitle";
    if(mime.startsWith("video/")||/\.(mp4|webm|mov|m4v|ogv|mkv)$/.test(path))return "video";
    if(mime.startsWith("audio/")||/\.(mp3|m4a|aac|ogg|opus|wav|flac)$/.test(path))return "audio";
    return undefined;
  }
  const found=new Map<string,Found>();
  function add(url:string,type=""):void{
    const kind=kindOf(url,type);
    if(kind&&/^https?:\/\//i.test(url))found.set(url,{url,kind,mimeType:type,title:pathOf(url).split("/").pop()||document.title});
  }
  // Prefer actual media elements and their declared sources over every resource loaded by the page.
  document.querySelectorAll("video,audio").forEach(node=>{
    const media=node as HTMLMediaElement;
    if(media.currentSrc||media.src)add(media.currentSrc||media.src,media.getAttribute("type")??"");
    media.querySelectorAll("source").forEach(source=>add(source.src,source.type));
  });
  document.querySelectorAll("track[src]").forEach(node=>{\n    const track=node as HTMLTrackElement;\n    add(track.src,"text/vtt");\n  });\n  document.querySelectorAll("source[src]").forEach(node=>{
    const source=node as HTMLSourceElement;
    add(source.src,source.type);
  });
  // Include explicit media links, but do not scan arbitrary performance resources (often UI sounds).
  document.querySelectorAll("a[href]").forEach(node=>{
    const link=node as HTMLAnchorElement;
    add(link.href,link.getAttribute("type")??"");
  });
  void chrome.runtime.sendMessage({type:"PAGE_MEDIA_FOUND",items:Array.from(found.values())});
})();