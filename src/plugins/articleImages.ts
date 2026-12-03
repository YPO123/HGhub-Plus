import type {ImageRef} from "./protocol";

export function articleImageRef(pluginId:string,url:string,cover?:ImageRef):ImageRef {
  if(!(cover && typeof cover==="object"))return url;
  // Exact URL can reuse the source-provided reference. Huangguo also serves
  // body images on the same media origin as its declared image transform.
  if(cover.url===url)return cover;
  if(pluginId!=="huangguo.source" || cover.transform?.type!=="aes-cbc")return url;
  try{
    if(new URL(cover.url).origin===new URL(url).origin)return {url,transform:cover.transform};
  }catch{/* Leave URL validation to the asset proxy. */}
  return url;
}
