import { createElement, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ArticleDetail, ArticleItem, ImageRef } from "./protocol";
import { openPluginLink, pluginError, type InstalledPlugin } from "./client";
import { usePluginRequests } from "./usePluginRequests";
import { BrowseFrame, Notice } from "./BrowsePages";
import { useAssetUrls } from "./MediaCards";
import ContentPlayer from "./ContentPlayer";
import CommentsPanel from "./CommentsPanel";
import {articleImageRef} from "./articleImages";
import { usePagedPlugin } from "./usePagedPlugin";
import MediaInteractions from "./MediaInteractions";

export function ArticleList({ plugin, onBack, open }: { plugin: InstalledPlugin; onBack: () => void; open: (articleId: string) => void }) {
  const { page, busy, error, warning, retry, more } = usePagedPlugin<ArticleItem>({ plugin, method: "articles.list" });
  const covers = useAssetUrls(plugin.meta.id, page?.items.flatMap(i => i.cover ? [i.cover] : []) || []); let coverIndex = 0;
  return <BrowseFrame title="图文" subtitle={plugin.meta.name} onBack={onBack} className="hpp-article-list"><Notice error={error || warning}/>
    {page?.items.map(item => <ArticleCard key={item.id} cover={item.cover ? covers[coverIndex++] : undefined} item={item} open={() => open(item.id)}/>)}
    {busy && !page && <p role="status">正在读取图文…</p>}{error && <button onClick={retry}>重试图文</button>}{page && !page.items.length && <p>暂无图文</p>}
    {page?.next && <button disabled={busy || !!error} onClick={more}>更多图文</button>}
  </BrowseFrame>;
}
function ArticleCard({ cover, item, open }: { cover?: string; item: ArticleItem; open: () => void }) {
  return <button className="hpp-article-card" onClick={open}>{cover && <img src={cover} alt="" loading="lazy"/>}<div><h2>{item.title}</h2><p>{item.summary}</p>{item.author && <small>{item.author.name}</small>}</div></button>;
}
export default function ArticlePage({ plugin, articleId, onBack, openMedia, active }: {
  plugin: InstalledPlugin; articleId: string; onBack: () => void; openMedia: (mediaId: string) => void; active: boolean;
}) {
  const request = usePluginRequests(), [detail, setDetail] = useState<ArticleDetail | null>(null), [error, setError] = useState("");
  const [play, setPlay] = useState(false);
  useEffect(() => { void request<ArticleDetail>("call", { id: plugin.meta.id, method: "articles.getDetail", args: { id: articleId } }).then(setDetail).catch(e => setError(pluginError(e))); }, []);
  return <BrowseFrame title={detail?.title || "图文详情"} subtitle={plugin.meta.name} onBack={onBack}><Notice error={error}/>
    {detail && <article className="hpp-article-detail"><h2 className="hpp-article-headline">{detail.title}</h2><p className="hpp-muted">{plugin.meta.name}{detail.author ? ` · ${detail.author.name}` : ""}{detail.publishedAt !== undefined ? ` · ${new Date(detail.publishedAt).toLocaleDateString()}` : ""}</p>
      {detail.contentHtml !== undefined ? <ArticleHtml plugin={plugin} html={detail.contentHtml} cover={detail.cover}/> : <><ArticleCover plugin={plugin} cover={detail.cover}/><p className="hpp-article-text">{detail.contentText || detail.summary}</p></>}
      {!!detail.streams?.length && (play ? <ContentPlayer plugin={plugin} action="article.prepare" contentId={articleId} active={active}/> : <button onClick={() => setPlay(true)}>播放文内视频</button>)}
      {detail.mediaId && plugin.methods.includes("media.getDetail") && <button onClick={() => openMedia(detail.mediaId!)}>查看关联作品</button>}
      {active && <><MediaInteractions plugin={plugin} detail={detail} kind="article"/><CommentsPanel plugin={plugin} articleId={articleId}/></>}
    </article>}
  </BrowseFrame>;
}

type RichNode = string | { tag: string; children: RichNode[]; href?: string; image?: number; alt?: string };
const allowedTags = new Set(["p", "div", "span", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "u", "s", "del", "blockquote", "ul", "ol", "li", "pre", "code", "table", "thead", "tbody", "tr", "th", "td", "figure", "figcaption", "a", "img"]);
const discardTags = new Set(["script", "style", "iframe", "form", "input", "textarea", "select", "button", "object", "embed", "svg", "math", "video", "audio", "source", "link", "meta", "base", "template"]);
function articleUrl(raw: string | null, insecure: boolean, base?:string) {
  if (!raw || /[\u0000-\u0020\u007f]/.test(raw)) return;
  try { const u = new URL(raw,base); if ((u.protocol === "https:" || insecure && u.protocol === "http:") && !u.username && !u.password) return u.href; } catch { /* Invalid resource stays absent. */ }
}
/** Parse in inert template storage. Rebuild every visible node from an allow-list. */
export function parseArticleHtml(html: string, insecure: boolean, base?:string) {
  const template = document.createElement("template"); template.innerHTML = html;
  const images: string[] = [];
  const visit = (node: Node, depth: number): RichNode[] => {
    if (depth > 40) return [];
    if (node.nodeType === Node.TEXT_NODE) return [node.textContent || ""];
    if (!(node instanceof Element)) return [];
    const tag = node.localName;
    if (discardTags.has(tag)) return [];
    const children = Array.from(node.childNodes).flatMap(child => visit(child, depth + 1));
    if (!allowedTags.has(tag)) return children;
    if (tag === "img") {
      const candidates=["data-src","data-original","data-lazy-src","src"].map(attr=>node.getAttribute(attr));
      for(const attr of ["data-srcset","srcset"]){
        const set=node.getAttribute(attr)?.split(/,\s+/).map(entry=>entry.trim().split(/\s+/)[0]).reverse();
        if(set)candidates.push(...set);
      }
      const url=candidates.map(raw=>articleUrl(raw?.trim()||null,insecure,base)).find(Boolean);
      if(!url)return [];
      const image = images.length; images.push(url);
      return [{ tag, children: [], image, alt: (node.getAttribute("alt") || "").slice(0, 200) }];
    }
    return [{ tag, children, ...(tag === "a" ? { href: articleUrl(node.getAttribute("href"), insecure,base) } : {}) }];
  };
  return { nodes: Array.from(template.content.childNodes).flatMap(n => visit(n, 0)), images };
}
function ArticleCover({plugin,cover}:{plugin:InstalledPlugin;cover?:ImageRef}){
  const [src]=useAssetUrls(plugin.meta.id,cover?[cover]:[]);
  return src?<img className="hpp-article-cover" src={src} alt=""/>:null;
}
function ArticleHtml({ plugin, html, cover }: { plugin: InstalledPlugin; html: string; cover?:ImageRef }) {
  const base=plugin.endpoint?.url || plugin.meta.homepage;
  const tree = useMemo(() => parseArticleHtml(html, !!plugin.meta.allowInsecureHttp,base), [html, plugin.meta.allowInsecureHttp,base]);
  // An opaque placeholder or a lazily supplied URL is not an image resource. The
  // normal plugin asset proxy still validates origins, credentials and transforms.
  const assets = tree.images.map(url => articleImageRef(plugin.meta.id,url,cover));
  const urls = useAssetUrls(plugin.meta.id, assets), [error, setError] = useState("");
  const render = (nodes: RichNode[], prefix = ""): ReactNode[] => nodes.map((node, i) => {
    const key = `${prefix}/${i}`;
    if (typeof node === "string") return node;
    if (node.tag === "img") {
      const index=node.image!, resolved=urls[index], raw=tree.images[index];
      return resolved?<ArticleInlineImage key={key+resolved} pluginId={plugin.meta.id} resolved={resolved} raw={typeof assets[index]==="object" && assets[index]!==cover ? raw : undefined} alt={node.alt}/>:null;
    }
    if (node.tag === "br" || node.tag === "hr") return createElement(node.tag, { key });
    if (node.tag === "a") return node.href ? <a key={key} href={node.href} onClick={e => { e.preventDefault(); void openPluginLink(node.href!).catch(e => setError(pluginError(e))); }}>{render(node.children, key)}</a> : <span key={key}>{render(node.children, key)}</span>;
    return createElement(node.tag, { key }, render(node.children, key));
  });
  return <>{!tree.images.length&&<ArticleCover plugin={plugin} cover={cover}/>}<Notice error={error}/><div className="hpp-article-html">{render(tree.nodes)}</div></>;
}

function ArticleInlineImage({pluginId,resolved,raw,alt}:{pluginId:string;resolved:string;raw?:string;alt?:string}){
  const [state,setState]=useState<"primary"|"fallback"|"failed">("primary");
  const [backup]=useAssetUrls(pluginId,state==="fallback"&&raw?[raw]:[]);
  const src=state==="primary" ? resolved : backup;
  return src && state!=="failed" ? <img src={src} alt={alt} loading="lazy" onError={()=>setState(state==="primary"&&raw?"fallback":"failed")}/>
    : state==="failed" && alt ? <span className="hpp-muted">{alt}</span> : null;
}
