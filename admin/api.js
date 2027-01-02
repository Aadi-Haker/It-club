const localApiBase=['localhost','127.0.0.1'].includes(location.hostname.toLowerCase())?`${location.protocol}//${location.hostname}:${['3000','8080'].includes(location.port)?'18001':(location.port||'18001')}`:'';
const configuredApiBase=typeof window.ITCLUB_API_BASE==='string'?window.ITCLUB_API_BASE:localApiBase;
const API=configuredApiBase.replace(/\/+$/,'');
const apiKindByResource=Object.freeze({memberships:'membership',registrations:'registration',events:'event',team:'team',contact:'contact',content:'content'});
let sessionRefreshTimer=null;

function csrf(){return document.cookie.split('; ').find(cookie=>cookie.startsWith('itclub_csrf='))?.split('=').slice(1).join('=')||'';}
function newIdempotencyKey(){
  if(window.crypto?.randomUUID)return window.crypto.randomUUID();
  if(window.crypto?.getRandomValues){const bytes=new Uint8Array(24);window.crypto.getRandomValues(bytes);return Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');}
  throw new Error('Secure request keys are unavailable in this browser.');
}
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
  if(path==='/api/auth/me'||path==='/api/auth/login')scheduleSessionRefresh();
  if(path.split('?')[0]==='/api/auth/logout')stopSessionRefresh();
  return data;
}

function scheduleSessionRefresh(delay=25*60*1000){
  window.clearTimeout(sessionRefreshTimer);
  sessionRefreshTimer=window.setTimeout(refreshSession,delay);
}
function stopSessionRefresh(){window.clearTimeout(sessionRefreshTimer);sessionRefreshTimer=null;}
async function refreshSession(){
  const rotate=async()=>{
    let lastRefresh=0;
    try{lastRefresh=Number(localStorage.getItem('itclub-admin-last-refresh'))||0;}catch{}
    if(Date.now()-lastRefresh<5000)return;
    await req('/api/auth/refresh',{method:'POST',headers:{'X-CSRF-Token':csrf()}});
    try{localStorage.setItem('itclub-admin-last-refresh',String(Date.now()));}catch{}
  };
  try{
    if(navigator.locks?.request)await navigator.locks.request('itclub-admin-session-refresh',{mode:'exclusive'},rotate);
    else await rotate();
    scheduleSessionRefresh();
  }catch(error){
    if(error.status===401){location.reload();return;}
    scheduleSessionRefresh(60*1000);
  }
}

window.req=req;
window.apiUrl=path=>API+normalizeApiPath(path);
window.csrf=csrf;
window.escapeHtml=escapeHtml;
window.newIdempotencyKey=newIdempotencyKey;