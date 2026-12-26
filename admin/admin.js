const $=s=>document.querySelector(s),localApiBase=['localhost','127.0.0.1'].includes(location.hostname.toLowerCase())?`${location.protocol}//${location.hostname}:${['3000','8080'].includes(location.port)?'18001':(location.port||'18001')}`:'',configuredApiBase=typeof window.ITCLUB_API_BASE==='string'?window.ITCLUB_API_BASE:localApiBase,API=configuredApiBase.replace(/\/+$/,'');let current='overview';const resources=['memberships','registrations','events','projects','team','contact','content','audit'];const titles={memberships:'Membership applications',registrations:'Event registrations',events:'Events',projects:'Projects',team:'Team members',contact:'Contact messages',content:'Website content',audit:'Audit log'};
async function req(path,opts={}){const r=await fetch(API+path,{credentials:'include',...opts,headers:{...(opts.headers||{}),...(opts.body?{'Content-Type':'application/json'}:{})}});if(!r.ok){let d={};try{d=await r.json()}catch{}throw Error(d.detail||`Request failed (${r.status})`)}return r.status===204?null:r.json();}
function csrf(){return document.cookie.split('; ').find(x=>x.startsWith('itclub_csrf='))?.split('=').slice(1).join('=')||''}
async function login(e){e.preventDefault();$('#loginError').textContent='';try{const principal=await req('/api/auth/login',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});if(principal.role==='member'){location.href='member.html';return;}$('#login').classList.add('hidden');$('#app').classList.remove('hidden');$('#logout').classList.remove('hidden');buildNav();window.dispatchEvent(new CustomEvent('itclub:authenticated',{detail:principal}));await load('overview');}catch(err){$('#loginError').textContent=err.message;}}
function buildNav(){const nav=$('#nav');nav.replaceChildren();[['overview','Overview'],...resources.map(k=>[k,titles[k]])].forEach(([key,label])=>{const b=document.createElement('button');b.textContent=label;b.className=key===current?'active':'';b.onclick=()=>load(key);nav.append(b);});}
async function load(key){current=key;$('#heading').textContent=key==='overview'?'Executive overview':titles[key];buildNav();const c=$('#content');c.textContent='Loading…';try{if(key==='overview'){const d=await req('/api/admin/overview');c.innerHTML=`<div class="stats">${Object.entries(d.counts).map(([k,v])=>`<div class="stat"><small>${escapeHtml(k.replaceAll('_',' '))}</small><strong>${v}</strong></div>`).join('')}</div><div class="table-wrap"><h3>Recent activity records</h3>${table(d.recent)}</div>`;return;}if(key==='audit'){const rows=await req('/api/admin/audit');c.innerHTML=`<div class="table-wrap">${table(rows.map(x=>({...x,name:x.actor,email:x.resource,reference:x.reference,data:{action:x.action,detail:x.detail,at:x.created_at}})))}</div>`;return;}const kind=key==='donation_pledge'?'donation_pledge':key;const rows=await req('/api/admin/records/'+kind);let create=`<p><a href="${API}/api/admin/export/${key}" target="_blank" rel="noopener" class="muted">Export CSV</a></p>`;if(['events','projects','team','content'].includes(key))create+=`<form id="create" class="create"><label>Title / name<input name="title" required maxlength="160"></label><label>Details (JSON)<input name="data" placeholder='{"description":"..."}'></label><button>Create</button></form>`;c.innerHTML=create+`<div class="table-wrap">${table(rows)}</div>`;$('#create')?.addEventListener('submit',async e=>{e.preventDefault();const f=new FormData(e.target);let data={};try{data=JSON.parse(f.get('data')||'{}')}catch{alert('Details must be valid JSON');return;}await req('/api/admin/records/'+key,{method:'POST',headers:{'X-CSRF-Token':csrf()},body:JSON.stringify({title:f.get('title'),data})});await load(key);});c.querySelectorAll('[data-status]').forEach(b=>b.onclick=async()=>{const id=b.dataset.id,status=b.dataset.status;await req('/api/admin/records/'+id,{method:'PATCH',headers:{'X-CSRF-Token':csrf()},body:JSON.stringify({status})});await load(key);});c.querySelectorAll('[data-delete]').forEach(b=>b.onclick=async()=>{if(confirm('Permanently delete this record?')){await req('/api/admin/records/'+b.dataset.delete,{method:'DELETE',headers:{'X-CSRF-Token':csrf()}});await load(key);}});}catch(err){c.textContent=err.message;}}
function escapeHtml(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function table(rows){if(!rows.length)return '<p class="muted">No records yet.</p>';return `<table><thead><tr><th>Reference</th><th>Type</th><th>Name / actor</th><th>Email / resource</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${escapeHtml(r.reference||r.id)}</td><td>${escapeHtml(r.kind||r.action||'')}</td><td>${escapeHtml(r.name||'')}</td><td>${escapeHtml(r.email||'')}</td><td>${escapeHtml(r.status||'')}</td><td>${escapeHtml(r.created_at||'')}</td><td><div class="actions">${r.id&&r.kind?`<button data-id="${r.id}" data-status="reviewing">Review</button><button data-id="${r.id}" data-status="approved">Approve</button><button data-id="${r.id}" data-status="rejected">Reject</button><button class="secondary" data-delete="${r.id}">Delete</button>`:''}</div></td></tr>`).join('')}</tbody></table>`;}
$('#loginForm').addEventListener('submit',login);$('#refresh').onclick=()=>load(current);$('#logout').onclick=async()=>{try{await req('/api/auth/logout',{method:'POST',headers:{'X-CSRF-Token':csrf()}})}finally{location.reload()}};req('/api/auth/me').then(principal=>{if(principal.role==='member'){location.href='member.html';return;}$('#login').classList.add('hidden');$('#app').classList.remove('hidden');$('#logout').classList.remove('hidden');buildNav();window.dispatchEvent(new CustomEvent('itclub:authenticated',{detail:principal}));load('overview')}).catch(()=>{});

const apiKindByResource=Object.freeze({memberships:'membership',registrations:'registration',events:'event',projects:'project',team:'team',contact:'contact',content:'content'});
const originalAdminRequest=req;
req=async(path,opts={})=>{const match=path.match(/^\/api\/admin\/(records|export)\/([^/]+)$/);const apiKind=match&&apiKindByResource[match[2]];return originalAdminRequest(match&&apiKind?`/api/admin/${match[1]}/${apiKind}`:path,opts);};
document.addEventListener('click',event=>{const link=event.target?.closest?.('a[href]');if(!link)return;const match=link.href.match(/^(.*\/api\/admin\/export\/)([^/?#]+)(.*)$/);const apiKind=match&&apiKindByResource[match[2]];if(apiKind)link.href=`${match[1]}${apiKind}${match[3]}`;});
table=function(rows){if(!rows.length)return '<p class="muted">No records yet.</p>';const actions={membership:{reviewing:'Review',selected:'Select',not_selected:'Mark not selected'},registration:{approved:'Approve',rejected:'Reject'},contact:{read:'Mark read',replied:'Reply'},event:{draft:'Save draft',published:'Publish',completed:'Complete',cancelled:'Cancel'},project:{draft:'Save draft',published:'Publish',archived:'Archive'},team:{draft:'Save draft',published:'Publish',archived:'Archive'},content:{draft:'Save draft',published:'Publish',archived:'Archive'}};return `<table><thead><tr><th>Reference</th><th>Type</th><th>Name / actor</th><th>Email / resource</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${escapeHtml(r.reference||r.id)}</td><td>${escapeHtml(r.kind||r.action||'')}</td><td>${escapeHtml(r.name||'')}</td><td>${escapeHtml(r.email||'')}</td><td>${escapeHtml(r.status||'')}</td><td>${escapeHtml(r.created_at||'')}</td><td><div class="actions">${r.id&&r.kind?(Object.entries(actions[r.kind]||{}).filter(([status])=>status!==r.status).map(([status,label])=>`<button data-id="${escapeHtml(r.id)}" data-status="${status}">${label}</button>`).join('')+`<button class="secondary" data-delete="${escapeHtml(r.id)}">Delete</button>`):''}</div></td></tr>`).join('')}</tbody></table>`;};
let siteSettingsPrincipal=null;
const buildNavWithSiteSettings=buildNav;
buildNav=()=>{buildNavWithSiteSettings();if(!siteSettingsPrincipal?.is_super_admin)return;const nav=$('#nav');const button=document.createElement('button');button.textContent='Site settings';button.className=current==='site-settings'?'active':'';button.onclick=()=>load('site-settings');nav.append(button);};
async function loadSiteSettings(){current='site-settings';$('#heading').textContent='Site settings';buildNav();const content=$('#content');content.innerHTML='<section class="panel"><h2>Footer destinations</h2><p class="muted">Leave a destination blank to hide it. All links must use HTTPS; social links must use their official domains. Newsletter signup opens a hosted page and does not collect email addresses here.</p><form id="siteSettingsForm" class="account-form"><label>Facebook URL<input name="facebook_url" type="url" maxlength="2048" autocomplete="url"></label><label>Instagram URL<input name="instagram_url" type="url" maxlength="2048" autocomplete="url"></label><label>Discord invite URL<input name="discord_url" type="url" maxlength="2048" autocomplete="url"></label><label>Hosted newsletter signup URL<input name="newsletter_url" type="url" maxlength="2048" autocomplete="url"></label><button type="submit">Save footer settings</button><p id="siteSettingsStatus" role="status" aria-live="polite"></p></form></section>';const form=content.querySelector('#siteSettingsForm'),status=content.querySelector('#siteSettingsStatus');try{const values=await req('/api/super-admin/site-settings');for(const key of Object.keys(values)){const field=form.elements.namedItem(key);if(field)field.value=values[key]||'';}}catch(error){status.textContent=error.message;}form.addEventListener('submit',async event=>{event.preventDefault();status.textContent='Saving…';const submit=form.querySelector('button[type="submit"]');if(submit)submit.disabled=true;try{const values=Object.fromEntries(new FormData(form).entries());await req('/api/super-admin/site-settings',{method:'PUT',headers:{'X-CSRF-Token':csrf()},body:JSON.stringify(values)});status.textContent='Footer settings saved.';}catch(error){status.textContent=error.message;}finally{if(submit)submit.disabled=false;}});}
const loadWithSiteSettings=load;
load=async key=>key==='site-settings'?loadSiteSettings():loadWithSiteSettings(key);
window.addEventListener('itclub:authenticated',event=>{siteSettingsPrincipal=event.detail;buildNav();});

const recordPageState=new Map(),recordStatusOptions={memberships:['new','reviewing','selected','not_selected'],registrations:['new','approved','rejected'],events:['draft','published','completed','cancelled'],projects:['draft','published','archived'],team:['draft','published','archived'],contact:['new','read','replied'],content:['draft','published','archived']};
let recordPageMetadata=null,recordPageResource=null;
const recordRequestGenerations=new Map(),latestRecordRequests=new Map();
function stateForRecordPage(resource){if(!recordPageState.has(resource))recordPageState.set(resource,{page:1,search:'',status:''});return recordPageState.get(resource);}
const requestBeforePagination=originalAdminRequest,requestWithApiKindMapping=req;
req=async(path,opts={})=>{
  const match=path.match(/^\/api\/admin\/records\/([^/?#]+)$/);
  if(!match||(opts.method||'GET').toUpperCase()!=='GET')return requestWithApiKindMapping(path,opts);
  const resource=match[1],apiKind=apiKindByResource[resource]||resource,state=stateForRecordPage(resource),requestedState={...state},params=new URLSearchParams(),generation=(recordRequestGenerations.get(resource)||0)+1;
  recordRequestGenerations.set(resource,generation);
  recordPageMetadata=null;recordPageResource=resource;
  params.set('page',String(requestedState.page));params.set('page_size','50');
  if(requestedState.search.trim())params.set('search',requestedState.search.trim());
  if(requestedState.status)params.set('status',requestedState.status);
  const requestPage=async()=>{
    let result=await requestBeforePagination(`/api/admin/records/${apiKind}?${params.toString()}`,opts);
    const validPage=value=>value&&Array.isArray(value.items)&&Number.isInteger(value.total)&&value.total>=0&&Number.isInteger(value.page)&&value.page>=1&&value.page<=100000&&Number.isInteger(value.page_size)&&value.page_size>0&&value.page_size<=100;
    if(!validPage(result))throw Error('The server returned an invalid page of records.');
    const lastPage=Math.max(1,Math.ceil(result.total/result.page_size));
    if(requestedState.page>lastPage){requestedState.page=lastPage;if(recordRequestGenerations.get(resource)===generation)state.page=lastPage;params.set('page',String(lastPage));result=await requestBeforePagination(`/api/admin/records/${apiKind}?${params.toString()}`,opts);if(!validPage(result))throw Error('The server returned an invalid page of records.');}
    return result;
  };
  const pending=requestPage();latestRecordRequests.set(resource,{generation,pending});
  let result;
  try{result=await pending;}
  catch(error){const latest=latestRecordRequests.get(resource);if(!latest||latest.generation===generation)throw error;result=await latest.pending;}
  if(recordRequestGenerations.get(resource)!==generation){const latest=latestRecordRequests.get(resource);if(latest)result=await latest.pending;}
  else recordPageMetadata=result;
  return result.items;
};

const tableBeforePagination=table;
table=function(rows){
  const base=tableBeforePagination(rows);
  if(!recordPageMetadata||recordPageResource!==current||!recordStatusOptions[recordPageResource])return base;
  const state=stateForRecordPage(recordPageResource),pageCount=Math.max(1,Math.ceil(recordPageMetadata.total/recordPageMetadata.page_size));
  const statusOptions=recordStatusOptions[recordPageResource].map(status=>`<option value="${status}"${state.status===status?' selected':''}>${status.replaceAll('_',' ')}</option>`).join('');
  const filters=`<div class="toolbar record-list-controls"><label>Search records<input type="search" data-admin-search="${recordPageResource}" value="${escapeHtml(state.search)}" maxlength="120" autocomplete="off" placeholder="Name, email, or reference"></label><label>Filter by status<select data-admin-status="${recordPageResource}"><option value="">All statuses</option>${statusOptions}</select></label></div>`;
  const records=rows.length?base:`<div class="record-empty-state" role="status"><p>${state.search||state.status?'No records match these filters.':'No records to display yet.'}</p>${state.search||state.status?'<button type="button" class="secondary" data-admin-clear="true">Clear search and filters</button>':''}</div>`;
  const pager=`<div class="toolbar record-pagination"><span>${recordPageMetadata.total} records · page ${recordPageMetadata.page} of ${pageCount}</span><div class="actions"><button type="button" class="secondary" data-admin-page="-1" data-resource="${recordPageResource}"${recordPageMetadata.page<=1?' disabled':''}>Previous</button><button type="button" class="secondary" data-admin-page="1" data-resource="${recordPageResource}"${recordPageMetadata.page>=pageCount?' disabled':''}>Next</button></div></div>`;
  return `${filters}${records}${pager}`;
};

const recordSearchTimers=new Map();
document.addEventListener('input',event=>{
  const input=event.target?.closest?.('[data-admin-search]');
  if(!input)return;
  const resource=input.dataset.adminSearch,state=stateForRecordPage(resource);
  state.search=input.value;state.page=1;
  clearTimeout(recordSearchTimers.get(resource));
  recordSearchTimers.set(resource,setTimeout(()=>{if(current===resource)load(resource).then(()=>document.querySelector(`[data-admin-search="${resource}"]`)?.focus());},300));
});
document.addEventListener('change',event=>{
  const select=event.target?.closest?.('[data-admin-status]');
  if(!select)return;
  const resource=select.dataset.adminStatus,state=stateForRecordPage(resource);
  state.status=select.value;state.page=1;
  if(current===resource)load(resource);
});
document.addEventListener('click',event=>{
  const clear=event.target?.closest?.('[data-admin-clear]');
  if(clear){const resource=recordPageResource,state=stateForRecordPage(resource);state.search='';state.status='';state.page=1;if(current===resource)load(resource);return;}
  const retry=event.target?.closest?.('[data-admin-retry]');
  if(retry){const resource=retry.dataset.adminRetry;if(current===resource)load(resource);return;}
  const button=event.target?.closest?.('[data-admin-page]');
  if(!button)return;
  const resource=button.dataset.resource,state=stateForRecordPage(resource);
  state.page=Math.max(1,state.page+Number(button.dataset.adminPage));
  if(current===resource)load(resource);
});

const loadBeforeStateHandling=load;
function adminLoadingMarkup(key){
  if(key==='overview')return `<div class="stats" aria-hidden="true">${Array.from({length:4},()=>'<article class="panel admin-loading-skeleton"><span class="admin-loading-row short"></span><span class="admin-loading-row medium"></span></article>').join('')}</div>`;
  return '<section class="admin-loading-skeleton" aria-label="Loading records" role="status"><span class="admin-loading-row short"></span><span class="admin-loading-row"></span><span class="admin-loading-row medium"></span><span class="admin-loading-row"></span></section>';
}
load=async key=>{
  const content=$('#content'),pending=loadBeforeStateHandling(key);
  if(key!=='site-settings'&&current===key&&content.textContent==='Loading…'){
    content.setAttribute('aria-busy','true');content.innerHTML=adminLoadingMarkup(key);
  }
  try{await pending;}catch(error){if(current===key)content.textContent=error?.message||'The records could not be loaded.';}
  if(current!==key)return;
  content.setAttribute('aria-busy','false');
  const message=content.textContent.trim();
  if(key!=='site-settings'){
    const hasExpectedContent=key==='overview'?Boolean(content.querySelector('.stats')):key==='audit'?Boolean(content.querySelector('table'))||message.includes('No records yet.'):Boolean(content.querySelector('table,.record-empty-state'));
    if(!hasExpectedContent){const errorMessage=message&&message!=='Loading…'?message:'These records could not be loaded.';content.innerHTML=`<section class="record-load-error" role="alert"><p>${escapeHtml(errorMessage)}</p><button class="secondary" type="button" data-admin-retry="${escapeHtml(key)}">Try again</button></section>`;}
  }
};

document.addEventListener('click',async event=>{
  const button=event.target?.closest?.('#content button[data-id][data-status]');
  if(!button)return;
  event.preventDefault();event.stopImmediatePropagation();
  const row=button.closest('tr'),statusCell=row?.cells[4];
  if(!row||!statusCell)return;
  const priorStatus=statusCell.firstChild?.textContent||statusCell.textContent,priorLabel=button.textContent,buttons=[...row.querySelectorAll('button')],recordId=button.dataset.id,status=button.dataset.status;
  statusCell.querySelectorAll('.record-mutation-error').forEach(notice=>notice.remove());
  statusCell.replaceChildren(document.createTextNode(status.replaceAll('_',' ')));
  buttons.forEach(action=>{action.disabled=true;});button.textContent='Saving…';
  try{await req(`/api/admin/records/${recordId}`,{method:'PATCH',headers:{'X-CSRF-Token':csrf()},body:JSON.stringify({status})});if(current)await load(current);}
  catch(error){statusCell.replaceChildren(document.createTextNode(priorStatus));const notice=document.createElement('span');notice.className='record-mutation-error';notice.setAttribute('role','alert');notice.textContent=error?.message||'The status could not be saved.';statusCell.append(document.createTextNode(' '),notice);buttons.forEach(action=>{action.disabled=false;});button.textContent=priorLabel;}
},true);