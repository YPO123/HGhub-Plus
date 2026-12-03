import type {ImageRef} from "./protocol";

export const assetIdentity=(asset:ImageRef)=>JSON.stringify(asset);
export function planAssetUrls(assets:readonly ImageRef[],existing:ReadonlyMap<string,unknown>){
  const unique=new Map(assets.map(asset=>[assetIdentity(asset),asset]));
  return [...unique].filter(([key])=>!existing.has(key));
}
