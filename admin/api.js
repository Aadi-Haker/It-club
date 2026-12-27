const localApiBase=['localhost','127.0.0.1'].includes(location.hostname.toLowerCase())?`${location.protocol}//${location.hostname}:${['3000','8080'].includes(location.port)?'18001':(location.port||'18001')}`:'';
const configuredApiBase=typeof window.ITCLUB_API_BASE==='string'?window.ITCLUB_API_BASE:localApiBase;
const API=configuredApiBase.replace(/\/+$/,'');
const apiKindByResource=Object.freeze({memberships:'membership',registrations:'registration',events:'event',projects:'project',team:'team',contact:'contact',content:'content'});

function csrf(){return document.cookie.split('; ').find(cookie=>cookie.startsWith('itclub_csrf='))?.split('=').slice(1).join('=')||'';}
function escapeHtml(value){return String(value??'').replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));}
function normalizeApiPath(path){
  const match=path.match(/^\/api\/admin\/(records|export)\/([^/?#]+)$/);
  const kind=match&&apiKindByResource[match[2]];
  return match&&kind?`/api/admin/${match[1]}/${kind}`:path;
}
async function req(path,options={}){
  const headers=new Headers(options.headers||{});
  if(options.body&&!(options.body instanceof FormData)&&!headers.has('Content-Type'))headers.set('Content-Type','application/json');
  if(options.method&&options.method.toUpperCase()!=='GET'&&!headers.has('Origin'))headers.set('Origin',location.origin);
  const response=await fetch(API+normalizeApiPath(path),{credentials:'include',cache:'no-store',...options,headers});
  if(response.status===204)return null;
  const data=await response.json().catch(()=>({}));
  if(!response.ok){const error=new Error(data.detail||`Request failed (${response.status})`);error.status=response.status;throw error;}
  return data;
}

window.req=req;
window.csrf=csrf;
window.escapeHtml=escapeHtml;