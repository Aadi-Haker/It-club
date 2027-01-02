let current='overview';
const resources=['memberships','registrations','events','team','contact','content'];
const titles={overview:'Overview',users:'Users',members:'Members',memberships:'Membership applications',registrations:'Event registrations',events:'Events',team:'Team members',contact:'Contact messages',content:'Website content',media:'Media library',gallery:'Gallery',submissions:'Submissions','recycle-bin':'Recycle Bin',activity:'Activity Log',settings:'Settings',workspace:'Workspace',drafts:'My drafts',sessions:'My devices'};
const contentResources=['events','team','content'];
const submissionResources=['memberships','registrations','contact'];
const recordKinds={memberships:'membership',registrations:'registration',events:'event',team:'team',contact:'contact',content:'content'};
const statusActions={membership:{reviewing:'Review',selected:'Select',not_selected:'Not selected',approved:'Approve and add member',rejected:'Reject'},registration:{approved:'Approve',rejected:'Reject'},contact:{read:'Mark read',new:'Mark unread'},event:{draft:'Save draft',published:'Publish',completed:'Complete',cancelled:'Cancel'},team:{draft:'Save draft',published:'Publish',archived:'Archive'},content:{draft:'Save draft',published:'Publish',archived:'Archive'}};
const statusFilters={...statusActions,contact:{new:'New',read:'Read',replied:'Replied'}};
const readPermission={membership:'submissions:read',registration:'submissions:read',contact:'submissions:read',event:'events:read',team:'team:manage',content:'content:read'};
const updatePermission={membership:'submissions:moderate',registration:'submissions:moderate',contact:'submissions:moderate',event:'events:update',team:'team:manage',content:'content:update'};
const deletePermission={membership:'submissions:delete',registration:'submissions:delete',contact:'submissions:delete',event:'events:delete',team:'team:manage',content:'content:delete'};
const recordPages=new Map();
const recordRequestControllers=new Map();
let principal=null;
let searchTimer=0;
const visibilityLockKey='itclub-admin-lock-on-hidden';
let loginReady=false;
let failedLoginAttempts=0;
let lockPromise=null;
let reloadAfterVisibilityLock=false;

function lockOnVisibility(){try{return localStorage.getItem(visibilityLockKey)!=='false';}catch{return true;}}
function saveVisibilityLock(value){try{localStorage.setItem(visibilityLockKey,value?'true':'false');}catch{}}

function adminNavGroup(resource){if(contentResources.includes(resource))return 'content';if(submissionResources.includes(resource))return 'submissions';return resource;}
function can(permission){return Boolean(principal?.is_super_admin||principal?.permissions?.includes(permission));}
function pageTitle(key){if(key==='overview'&&principal?.is_super_admin)return 'Executive overview';return titles[key]||'Control Center';}
function showToast(message){const toast=document.querySelector('#adminToast');if(!toast)return;toast.textContent=message;toast.classList.add('visible');window.clearTimeout(showToast.timer);showToast.timer=window.setTimeout(()=>toast.classList.remove('visible'),2600);}
window.showToast=showToast;
function buildNav(){
  const nav=document.querySelector('#nav');if(!nav||!principal)return;nav.replaceChildren();
  const entries=[];
  if(principal.role==='member'){
    entries.push(['overview','Overview','workspace:read']);if(can('drafts:read')||can('drafts:create'))entries.push(['drafts','My drafts',null]);
  }else{
    if(can('overview:read'))entries.push(['overview','Overview','overview:read']);
    if(principal.is_super_admin)entries.push(['users','Users',null]);
    if(can('members:view'))entries.push(['members','Members','members:view']);
    if(can(readPermission.event))entries.push(['events',titles.events,'events:read']);
    if(can(readPermission.team))entries.push(['team',titles.team,'team:manage']);
    if(can(readPermission.content))entries.push(['content',titles.content,'content:read']);
    if(can('media:read'))entries.push(['media','Media', 'media:read']);
    if(can('gallery:read'))entries.push(['gallery','Gallery','gallery:read']);
    if(submissionResources.some(resource=>can(readPermission[recordKinds[resource]])))entries.push(['submissions','Submissions',null]);
    if(principal.is_super_admin)entries.push(['recycle-bin','Recycle Bin',null],['activity','Activity Log',null],['settings','Site settings',null]);
  }
  entries.push(['sessions','My devices',null]);
  const brand=document.createElement('a');brand.className='admin-brand';brand.href='/';brand.innerHTML='<img src="../assets/logo.png" alt=""><span><strong>IT CLUB</strong><small>CONTROL CENTER</small></span>';nav.append(brand);
  for(const [key,label,permission] of entries){if(permission&&!can(permission))continue;const button=document.createElement('button');button.type='button';button.className='admin-nav-item';button.textContent=label;button.dataset.adminPreviewResource=key;button.setAttribute('aria-current',current===key||adminNavGroup(current)===key?'page':'false');button.addEventListener('click',()=>{if(key==='content')load(current&&contentResources.includes(current)?current:'content');else if(key==='submissions')load(current&&submissionResources.includes(current)?current:'memberships');else if(key==='overview'&&principal.role==='member')load('overview');else load(key);});if(current===key||adminNavGroup(current)===key)button.classList.add('active');nav.append(button);}
  const who=document.createElement('div');who.className='sidebar-identity';who.textContent=`${principal.username} · ${principal.role.replace('_',' ')}`;nav.append(who);
  const lock=document.createElement('button');lock.type='button';lock.className='admin-nav-item admin-lock-item';lock.textContent='Exit / Lock Dashboard';lock.addEventListener('click',()=>{void lockDashboard('Dashboard locked. Sign in again to continue.');});nav.append(lock);
  const commandResults=document.querySelector('#commandResults');if(commandResults){commandResults.replaceChildren();for(const [key,label] of entries){const command=document.createElement('button');command.type='button';command.dataset.command=key;command.textContent=label;commandResults.append(command);}}
}
function table(rows){
  if(!rows.length)return '<p class="empty-state">No records to display yet.</p>';
  return `<div class="table-scroll"><table class="record-table"><thead><tr><th>Reference</th><th>Type</th><th>Name</th><th>Email</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead><tbody>${rows.map(row=>{
    const kind=row.kind||recordKinds[current]||'';const actions=statusActions[kind]||{};const update=can(updatePermission[kind]);const deleteAllowed=can(deletePermission[kind]);
    const statusButtons=update?Object.entries(actions).filter(([status])=>status!==row.status&&(status!=='published'||can('content:publish')||kind!=='content')&&(status!=='approved'||kind!=='membership'||can('members:create'))).map(([status,label])=>`<button type="button" class="table-action" data-id="${escapeHtml(row.id)}" data-status="${status}">${label}</button>`).join(''):'';
    const editButton=update?`<button type="button" class="secondary" data-edit-record="${escapeHtml(row.id)}">Edit</button>`:'';
    const deleteButton=deleteAllowed?`<button type="button" class="danger-button" data-delete="${escapeHtml(row.id)}">Delete</button>`:'';
    const versionButton=principal?.is_super_admin&&['event','team','content'].includes(kind)&&resources.includes(current)?`<button type="button" class="secondary" data-version-record="${escapeHtml(row.reference)}">Versions</button>`:'';
    const conversationButton=kind==='contact'&&can(readPermission.contact)?`<button type="button" class="secondary" data-contact-conversation="${escapeHtml(row.id)}">Open conversation</button>`:'';
    return `<tr><td>${escapeHtml(row.reference||row.id)}</td><td>${escapeHtml(kind)}</td><td>${escapeHtml(row.name||'')}</td><td>${escapeHtml(row.email||'')}</td><td>${escapeHtml(row.status||'')}</td><td>${escapeHtml(row.created_at||'')}</td><td><div class="actions">${conversationButton}${editButton}${versionButton}${statusButtons}${deleteButton}</div></td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function resourceTabs(group){
  const list=group==='content'?contentResources:submissionResources;
  const accessible=list.filter(resource=>can(readPermission[recordKinds[resource]]));
  return `<div class="resource-tabs" role="group" aria-label="${group==='content'?'Content type':'Submission type'}">${accessible.map(resource=>`<button type="button" data-resource-tab="${resource}" aria-pressed="${current===resource}">${escapeHtml(titles[resource])}</button>`).join('')}</div>`;
}
function pageState(resource){if(!recordPages.has(resource))recordPages.set(resource,{page:1,search:'',status:''});return recordPages.get(resource);}
function renderRecordComposer(resource){
  const kind=recordKinds[resource];if(!can(updatePermission[kind]))return '';
  const canPublish=kind==='content'?can('content:publish'):kind==='event'?can('events:update'):can('team:manage');
  return `<details class="record-composer"><summary>Create ${escapeHtml(kind)} draft</summary><form data-record-create="${resource}" class="account-form"><label>Draft title<input name="title" maxlength="160" required></label><label>Content data (JSON)<textarea name="data" rows="6">${kind==='content'?'{"slug":"home"}':'{}'}</textarea></label><label>Visibility<select name="status"><option value="draft">Draft</option>${canPublish?'<option value="published">Publish live</option>':''}</select></label><p class="error" role="alert"></p><button type="submit">Save ${canPublish?'content':'draft'}</button></form></details>`;
}
async function loadRecords(resource){
  for(const controller of recordRequestControllers.values())controller.abort();
  const requestController=new AbortController();recordRequestControllers.set(resource,requestController);
  const content=document.querySelector('#content'),state=pageState(resource),kind=recordKinds[resource];
  if(!kind||!can(readPermission[kind]))throw new Error('You do not have permission to view this section.');
  content.innerHTML='<div class="loading-state" role="status">Loading records…</div>';content.setAttribute('aria-busy','true');
  const controls=`${resourceTabs(adminNavGroup(resource))}<div class="toolbar record-list-controls"><label>Search records<input type="search" data-record-search="${resource}" data-admin-search="${resource}" maxlength="120" value="${escapeHtml(state.search)}" placeholder="Name, email, or reference"></label><label>Filter by status<select data-record-status="${resource}"><option value="">All statuses</option>${Object.entries(statusFilters[kind]||{}).map(([status,label])=>`<option value="${status}"${state.status===status?' selected':''}>${escapeHtml(label)}</option>`).join('')}</select></label></div><div class="record-results" aria-live="polite" aria-busy="true"></div>`;
  content.innerHTML=`${controls}${renderRecordComposer(resource)}<div class="record-editor-host"></div><div class="record-history-host"></div><div class="record-results" aria-live="polite" aria-busy="true"></div>`;
  const resultHost=content.querySelector('.record-results');
  content.querySelector('[data-record-search]')?.addEventListener('input',event=>{state.search=event.target.value;state.page=1;clearTimeout(searchTimer);searchTimer=setTimeout(()=>{if(current===resource)loadRecords(resource);},280);});
  content.querySelector('[data-record-status]')?.addEventListener('change',event=>{state.status=event.target.value;state.page=1;loadRecords(resource);});
  const requestedState={page:state.page,search:state.search,status:state.status};
  try{
    const params=new URLSearchParams({page:String(state.page),page_size:'50'});if(state.search.trim())params.set('search',state.search.trim());if(state.status)params.set('status',state.status);
    const result=await req(`/api/admin/records/${kind}?${params}`,{signal:requestController.signal});const lastPage=Math.max(1,Math.ceil(result.total/result.page_size));
    if(current!==resource||requestedState.page!==state.page||requestedState.search!==state.search||requestedState.status!==state.status)return;
    if(state.page>lastPage){state.page=lastPage;return loadRecords(resource);}
    resultHost.innerHTML=result.items.length?table(result.items):`<p class="record-empty-state empty-state">${state.search.trim()||state.status?'No records match these filters.':'No records to display yet.'}</p>`;
    resultHost.querySelectorAll('[data-contact-conversation]').forEach(button=>button.addEventListener('click',()=>showContactConversation(button.dataset.contactConversation)));
    const pager=document.createElement('div');pager.className='toolbar record-pagination';const label=document.createElement('span');label.textContent=`${result.total} records · page ${result.page} of ${lastPage}`;const controls=document.createElement('div');controls.className='actions';
    const previous=document.createElement('button');previous.type='button';previous.className='secondary';previous.textContent='Previous';previous.disabled=result.page<=1;previous.dataset.pageStep='-1';
    const next=document.createElement('button');next.type='button';next.className='secondary';next.textContent='Next';next.disabled=result.page>=lastPage;next.dataset.pageStep='1';controls.append(previous,next);pager.append(label,controls);resultHost.append(pager);
    content.querySelectorAll('[data-resource-tab]').forEach(button=>button.addEventListener('click',()=>load(button.dataset.resourceTab)));
    content.querySelectorAll('[data-page-step]').forEach(button=>button.addEventListener('click',()=>{state.page+=Number(button.dataset.pageStep);loadRecords(resource);}));
    const createForm=content.querySelector('[data-record-create]');createForm?.addEventListener('submit',async event=>{
      event.preventDefault();const form=event.currentTarget,error=form.querySelector('[role="alert"]'),button=form.querySelector('button[type="submit"]');
      try{
        const data=JSON.parse(form.elements.namedItem('data').value||'{}');if(!data||Array.isArray(data)||typeof data!=='object')throw new Error('Content data must be a JSON object.');
        const requestBody={title:form.elements.namedItem('title').value,data,status:form.elements.namedItem('status').value},serialized=JSON.stringify(requestBody);
        if(form.dataset.idempotencyBody!==serialized){form.dataset.idempotencyBody=serialized;form.dataset.idempotencyKey=newIdempotencyKey();}
        button.disabled=true;
        await req(`/api/admin/records/${kind}`,{method:'POST',headers:{'X-CSRF-Token':csrf(),'Idempotency-Key':form.dataset.idempotencyKey},body:serialized});
        form.dataset.idempotencyBody='';form.dataset.idempotencyKey='';showToast('Content saved.');await loadRecords(resource);
      }catch(problem){error.textContent=problem instanceof SyntaxError?'Content data must be valid JSON.':problem.message;}
      finally{button.disabled=false;}
    });
    content.querySelectorAll('[data-edit-record]').forEach(button=>button.addEventListener('click',()=>editRecord(resource,button.dataset.editRecord,button.closest('tr'))));
    content.querySelectorAll('[data-version-record]').forEach(button=>button.addEventListener('click',()=>showRecordVersions(button.dataset.versionRecord)));
    content.querySelectorAll('button[data-status]').forEach(button=>button.addEventListener('click',()=>updateRecordStatus(button)));
    content.querySelectorAll('button[data-delete]').forEach(button=>button.addEventListener('click',()=>deleteRecord(button)));
  }catch(error){if(error.name==='AbortError')return;resultHost.innerHTML=`<section class="record-load-error" role="alert"><p>${escapeHtml(error.message)}</p><button class="secondary" type="button" data-record-retry="${resource}">Try again</button></section>`;resultHost.querySelector('button')?.addEventListener('click',()=>loadRecords(resource));}
  finally{if(recordRequestControllers.get(resource)===requestController){recordRequestControllers.delete(resource);if(current===resource&&requestedState.page===state.page&&requestedState.search===state.search&&requestedState.status===state.status){content.setAttribute('aria-busy','false');resultHost.setAttribute('aria-busy','false');}}}
}
async function showContactConversation(id){
  const host=document.querySelector('.record-history-host');if(!host)return;
  host.innerHTML='<section class="panel loading-state" role="status">Loading contact conversation…</section>';
  try{
    const conversation=await req(`/api/admin/records/${encodeURIComponent(id)}/replies`),message=conversation.message;
    const panel=document.createElement('section');panel.className='panel contact-conversation';
    panel.innerHTML=`<div class="section-heading"><div><span class="eyebrow">CONTACT INBOX</span><h3>${escapeHtml(message.subject||'Contact message')}</h3></div><button type="button" class="secondary" data-contact-refresh>Refresh</button></div><p><strong>${escapeHtml(message.name)}</strong> · <a href="mailto:${escapeHtml(message.email)}">${escapeHtml(message.email)}</a> · ${escapeHtml(new Date(message.created_at).toLocaleString())}</p><p class="contact-message-content">${escapeHtml(message.body)}</p><p class="muted">Message status: ${escapeHtml(message.status)}</p><div class="contact-replies">${conversation.replies.map(reply=>`<article class="account-card"><p>${escapeHtml(reply.author)} · ${escapeHtml(new Date(reply.created_at).toLocaleString())}</p><p class="contact-message-content">${escapeHtml(reply.body)}</p><p>Delivery: <strong>${escapeHtml(reply.delivery_status)}</strong>${reply.delivery_attempts?` · ${reply.delivery_attempts} attempt(s)`:''}${reply.delivery_error?` · ${escapeHtml(reply.delivery_error)}`:''}</p>${reply.delivered_at?`<p class="muted">Accepted by email provider ${escapeHtml(new Date(reply.delivered_at).toLocaleString())}</p>`:''}${reply.delivery_status==='failed'&&can(updatePermission.contact)?`<button type="button" class="secondary" data-retry-contact-reply="${escapeHtml(reply.id)}">Retry delivery</button>`:''}</article>`).join('')}</div>${can(updatePermission.contact)?'<form class="account-form" data-contact-reply-form><label>Reply<textarea name="body" rows="5" maxlength="5000" required></textarea></label><p class="error" role="alert"></p><button type="submit">Save and send reply</button></form>':''}`;
    panel.querySelector('[data-contact-refresh]').addEventListener('click',()=>showContactConversation(id));
    panel.querySelector('[data-contact-reply-form]')?.addEventListener('submit',async event=>{
      event.preventDefault();const form=event.currentTarget,button=form.querySelector('button[type="submit"]'),error=form.querySelector('[role="alert"]');
      button.disabled=true;error.textContent='';
      try{
        await req(`/api/admin/records/${encodeURIComponent(id)}/replies`,{method:'POST',headers:{'X-CSRF-Token':csrf()},body:JSON.stringify({body:form.elements.namedItem('body').value})});
        showToast('Reply saved and queued for email delivery.');await showContactConversation(id);
      }catch(problem){if(problem.status===503){showToast(problem.message);await showContactConversation(id);}else error.textContent=problem.message;}
      finally{button.disabled=false;}
    });
    panel.querySelectorAll('[data-retry-contact-reply]').forEach(button=>button.addEventListener('click',async()=>{
      button.disabled=true;
      try{await req(`/api/admin/contact-replies/${encodeURIComponent(button.dataset.retryContactReply)}/retry`,{method:'POST',headers:{'X-CSRF-Token':csrf()}});showToast('Reply queued for another delivery attempt.');}
      catch(error){showToast(error.message);}
      await showContactConversation(id);
    }));
    host.replaceChildren(panel);panel.scrollIntoView({block:'nearest',behavior:'smooth'});
  }catch(error){host.innerHTML=`<section class="record-load-error" role="alert">${escapeHtml(error.message)}</section>`;}
}
async function showRecordVersions(id){
  const host=document.querySelector('.record-history-host');if(!host)return;host.innerHTML='<section class="panel loading-state" role="status">Loading version history…</section>';
  try{const versions=await req(`/api/super-admin/content/record/${id}/versions`);const panel=document.createElement('section');panel.className='panel';const heading=document.createElement('div');heading.className='section-heading';const title=document.createElement('h3');title.textContent='Version history';const close=document.createElement('button');close.type='button';close.className='secondary';close.textContent='Close';close.addEventListener('click',()=>host.replaceChildren());heading.append(title,close);panel.append(heading);if(!versions.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='No saved versions yet.';panel.append(empty);}for(const version of versions){const card=document.createElement('article');card.className='account-card';const summary=document.createElement('p');summary.textContent=`Version ${version.version} · ${new Date(version.created_at).toLocaleString()} · ${version.edited_by}`;const restore=document.createElement('button');restore.type='button';restore.className='secondary';restore.textContent='Restore this version';restore.addEventListener('click',async()=>{if(!window.confirm(`Restore version ${version.version} as the live record?`))return;try{await req(`/api/super-admin/content/record/${id}/versions/${version.version}/restore`,{method:'POST',headers:{'X-CSRF-Token':csrf()}});showToast('Version restored.');await loadRecords(current);}catch(error){showToast(error.message);}});card.append(summary,restore);panel.append(card);}host.replaceChildren(panel);panel.scrollIntoView({block:'nearest',behavior:'smooth'});}
  catch(error){host.innerHTML=`<section class="record-load-error" role="alert">${escapeHtml(error.message)}</section>`;}
}
async function editRecord(resource,id,row){
  const host=document.querySelector('.record-editor-host');if(!host)return;
  const state=pageState(resource),kind=recordKinds[resource],params=new URLSearchParams({page:'1',page_size:'100',search:row?.cells?.[0]?.textContent?.trim()||''});
  try{const result=await req(`/api/admin/records/${kind}?${params}`);const record=result.items.find(item=>String(item.id)===String(id));if(!record)throw new Error('Record is no longer available.');
    const details=document.createElement('section');details.className='panel record-edit-panel';details.innerHTML=`<h3>Edit ${escapeHtml(record.name||record.kind)}</h3><form class="account-form"><label>Name / title<input name="title" maxlength="160" required></label><label>Content data (JSON)<textarea name="data" rows="7" required></textarea></label><label>Visibility<select name="status"></select></label><p class="error" role="alert"></p><div class="actions"><button type="submit">Save changes</button><button type="button" class="secondary" data-close-editor>Cancel</button></div></form>`;
    const form=details.querySelector('form');form.elements.namedItem('title').value=record.name;form.elements.namedItem('data').value=JSON.stringify(record.data||{},null,2);const status=form.elements.namedItem('status');for(const value of Object.keys(statusActions[record.kind]||{})){const option=document.createElement('option');option.value=value;option.textContent=value.replaceAll('_',' ');status.append(option);}status.value=record.status;
    form.addEventListener('submit',async event=>{event.preventDefault();const error=form.querySelector('[role="alert"]');try{const data=JSON.parse(form.elements.namedItem('data').value);if(!data||Array.isArray(data)||typeof data!=='object')throw new Error('Content data must be a JSON object.');await req(`/api/admin/records/${record.id}`,{method:'PATCH',headers:{'X-CSRF-Token':csrf()},body:JSON.stringify({name:form.elements.namedItem('title').value,data,status:status.value})});showToast('Record updated.');await loadRecords(resource);}catch(problem){error.textContent=problem instanceof SyntaxError?'Content data must be valid JSON.':problem.message;}});
    details.querySelector('[data-close-editor]').addEventListener('click',()=>details.remove());host.replaceChildren(details);details.scrollIntoView({block:'nearest',behavior:'smooth'});
  }catch(error){showToast(error.message);}
}
async function updateRecordStatus(button){
  const id=button.dataset.id,status=button.dataset.status;if(!id||button.disabled)return;
  if(status==='published'&&!window.confirm('Publish this content to the public website now?'))return;
  if(current==='memberships'&&status==='approved'&&!window.confirm('Approve this application and create or link its member profile?'))return;
  button.disabled=true;try{if(current==='memberships'&&status==='approved'){const result=await req(`/api/admin/applications/${id}/approve`,{method:'POST',headers:{'X-CSRF-Token':csrf()}});showToast(result.already_linked?'Application is already linked to a member.':'Application approved and member profile linked.');}else{await req(`/api/admin/records/${id}`,{method:'PATCH',headers:{'X-CSRF-Token':csrf()},body:JSON.stringify({status})});showToast(status==='published'?'Content published.':'Status updated.');}await loadRecords(current);}catch(error){button.disabled=false;showToast(error.message);}
}
async function deleteRecord(button){
  const id=button.dataset.delete;if(!id||button.disabled)return;
  if(!window.confirm('Move this item to the Recycle Bin? It can be restored by a Super Admin.'))return;
  button.disabled=true;try{await req(`/api/admin/records/${id}`,{method:'DELETE',headers:{'X-CSRF-Token':csrf()}});showToast('Item moved to Recycle Bin.');await loadRecords(current);}catch(error){button.disabled=false;showToast(error.message);}
}
async function loadOverview(){
  const content=document.querySelector('#content');content.innerHTML='<div class="loading-state" role="status">Loading live overview…</div>';
  const result=await req('/api/admin/overview');if(current!=='overview')return;
  const metrics=result.metrics||{},number=value=>value===null||value===undefined?'—':Number(value).toLocaleString();
  const bytes=value=>{if(value===null||value===undefined)return '—';const units=['B','KB','MB','GB','TB'];let amount=Number(value)||0,index=0;while(amount>=1024&&index<units.length-1){amount/=1024;index++;}return `${amount.toFixed(index?1:0)} ${units[index]}`;};
  const cards=[['Total users',number(metrics.total_users),'Admin and member accounts'],['Members',number(metrics.total_members),'Member directory'],['Upcoming events',number(metrics.upcoming_events),'Published events ahead'],['Pending submissions',number(metrics.pending_submissions),'Applications, registrations, and contacts'],['Media storage',bytes(metrics.media_storage_bytes),'Stored image assets']];
  const traffic=Array.isArray(result.traffic)?result.traffic:[],peak=Math.max(1,...traffic.map(item=>Number(item.views)||0));
  const chart=traffic.length?`<div class="traffic-bars" role="img" aria-label="Page views during the last seven days">${traffic.map(item=>{const views=Number(item.views)||0,date=String(item.date||'');return `<div class="traffic-day" title="${escapeHtml(date)}: ${views.toLocaleString()} views"><div class="traffic-bar-track"><i style="height:${Math.max(4,Math.round(views/peak*100))}%"></i></div><span>${escapeHtml(date.slice(5))}</span><small>${views.toLocaleString()}</small></div>`;}).join('')}</div>`:'<p class="empty-state">Traffic data is not available yet.</p>';
  const activity=Array.isArray(result.activity)?result.activity:[];
  const activityList=activity.length?`<ol class="activity-feed">${activity.map(item=>{const action=String(item.action||'action').replaceAll('_',' '),resource=String(item.resource||'site');const created=item.created_at?new Date(item.created_at):null;const timestamp=created&&!Number.isNaN(created.getTime())?created.toLocaleString():'Time unavailable';return `<li><span class="activity-feed-dot" aria-hidden="true"></span><div><strong>${escapeHtml(action)}</strong><span>${escapeHtml(resource)} · ${escapeHtml(item.actor||'Administrator')}</span><small>${escapeHtml(timestamp)}</small></div></li>`;}).join('')}</ol>`:'<p class="empty-state">Administrative actions will appear here as they are recorded.</p>';
  const quickActions=[['events','Create event','events:update'],['team','Manage team','team:manage'],['members','Add member','members:create'],['media','Upload media','media:upload']].filter(([,label,permission])=>can(permission));
  content.innerHTML=`<section class="stats">${cards.map(([label,value,detail])=>`<article class="panel stat-card dashboard-metric"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(detail)}</small></article>`).join('')}</section><section class="panel"><div class="section-heading"><div><span class="eyebrow">QUICK ACTIONS</span><h3>Manage the site</h3></div></div><div class="dashboard-quick-actions">${quickActions.map(([key,label])=>`<button class="secondary" type="button" data-dashboard-action="${key}">${escapeHtml(label)}</button>`).join('')}</div></section><div class="dashboard-overview-grid"><section class="panel"><div class="section-heading"><div><span class="eyebrow">ANALYTICS</span><h3>Traffic · last 7 days</h3></div></div>${chart}</section><section class="panel"><div class="section-heading"><div><span class="eyebrow">AUDIT TRAIL</span><h3>Recent activity</h3></div>${principal.is_super_admin?'<button id="overviewActivity" class="secondary" type="button">View activity log</button>':''}</div>${activityList}</section></div><section class="panel"><div class="section-heading"><div><span class="eyebrow">LIVE OPERATIONS</span><h3>Recent records</h3></div><button id="overviewRefresh" class="secondary" type="button">Refresh</button></div>${result.recent?.length?table(result.recent):'<p class="empty-state">No recent records yet.</p>'}</section>`;
  content.querySelector('#overviewRefresh')?.addEventListener('click',()=>load('overview'));
  content.querySelector('#overviewActivity')?.addEventListener('click',()=>load('activity'));
  content.querySelectorAll('[data-dashboard-action]').forEach(button=>button.addEventListener('click',async()=>{const key=button.dataset.dashboardAction;await load(key);if(key==='events'||key==='team'){const composer=document.querySelector('.record-composer');if(composer){composer.open=true;composer.scrollIntoView({block:'nearest',behavior:'smooth'});}}else if(key==='members'){const field=document.querySelector('[data-member-create] input[name="full_name"]');field?.focus();}else if(key==='media'){document.querySelector('#mediaUploadForm input[type="file"]')?.focus();}}));
}
async function loadSettings(){
  const content=document.querySelector('#content');content.innerHTML=`<section class="panel"><span class="eyebrow">SITE CONTROL</span><h3>Footer and social destinations</h3><p class="muted">Leave a destination blank to hide it. All links use HTTPS and social links must use official domains. Changes are staged in the live preview until published.</p><form id="siteSettingsForm" class="account-form"><label>Facebook URL<input name="facebook_url" type="url" maxlength="2048"></label><label>Instagram URL<input name="instagram_url" type="url" maxlength="2048"></label><label>Discord invite URL<input name="discord_url" type="url" maxlength="2048"></label><label>Newsletter signup URL<input name="newsletter_url" type="url" maxlength="2048"></label><button type="submit">Save preview draft</button><p id="siteSettingsStatus" role="status" aria-live="polite"></p></form></section><section class="panel"><div class="section-heading"><div><span class="eyebrow">GLOBAL CONTENT MODEL</span><h3>Website content, design, and SEO</h3></div><span class="status-pill">Current website content is the default</span></div><p class="muted">Edit navigation, page copy, the team roster, announcements, footer text, theme colors, and SEO metadata. Text is rendered as text, not HTML; publish only after reviewing the live preview.</p><form id="siteContentForm" class="account-form"><label class="site-content-editor-label">Site content configuration (JSON)<textarea name="content" rows="24" maxlength="90000" spellcheck="false" required></textarea></label><p id="siteContentStatus" role="status" aria-live="polite"></p><button type="submit">Save private preview draft</button></form><section class="version-history"><h4>Version history</h4><div id="siteContentVersions" class="account-list" aria-live="polite"></div></section></section>`;
  content.insertAdjacentHTML('afterbegin','<section class="panel session-lock-settings"><span class="eyebrow">SESSION SECURITY</span><h3>Automatic tab lock</h3><label class="session-lock-choice"><input id="lockOnVisibility" type="checkbox"> Lock and sign out when this tab is hidden</label><p id="lockPolicyStatus" class="muted" role="status">A fresh login is always required when the dashboard is opened again.</p></section>');
  const lockCheckbox=content.querySelector('#lockOnVisibility');lockCheckbox.checked=lockOnVisibility();lockCheckbox.addEventListener('change',()=>{saveVisibilityLock(lockCheckbox.checked);content.querySelector('#lockPolicyStatus').textContent=lockCheckbox.checked?'This tab will be locked when hidden; every re-entry still requires a fresh login.':'Tab switching will not lock this active page; every reload and route re-entry still requires a fresh login.';});
  content.querySelector('#siteSettingsForm button[type="submit"]').textContent='Save footer settings';
  const form=content.querySelector('#siteSettingsForm');try{const settings=await req('/api/super-admin/site-settings');for(const key of Object.keys(settings)){const field=form.elements.namedItem(key);if(field)field.value=settings[key]||'';}}catch(error){form.querySelector('[role="status"]').textContent=error.message;}
  form.addEventListener('submit',event=>{event.preventDefault();form.querySelector('[role="status"]').textContent='Saved as a private preview draft. Publish it from the preview panel when ready.';});
  const siteContentForm=content.querySelector('#siteContentForm');try{const siteContent=await req('/api/super-admin/site-content');siteContentForm.elements.namedItem('content').value=JSON.stringify(siteContent,null,2);const versions=await req('/api/super-admin/content/site-settings/1/versions');const versionList=content.querySelector('#siteContentVersions');if(!versions.length)versionList.innerHTML='<p class="empty-state">The first published site-content edit will create a version.</p>';for(const version of versions){const card=document.createElement('article');card.className='account-card';const summary=document.createElement('p');summary.textContent=`Version ${version.version} · ${new Date(version.created_at).toLocaleString()} · ${version.edited_by}`;const restore=document.createElement('button');restore.type='button';restore.className='secondary';restore.textContent='Restore this version';restore.addEventListener('click',async()=>{if(!window.confirm(`Restore site-content version ${version.version}?`))return;try{await req(`/api/super-admin/content/site-settings/1/versions/${version.version}/restore`,{method:'POST',headers:{'X-CSRF-Token':csrf()}});showToast('Version restored as the current published content.');await loadSettings();}catch(error){showToast(error.message);}});card.append(summary,restore);versionList.append(card);}}catch(error){siteContentForm.querySelector('[role="status"]').textContent=error.message;}
  siteContentForm.addEventListener('submit',event=>{event.preventDefault();siteContentForm.querySelector('[role="status"]').textContent='Saved as a private preview draft. Publish it from the live preview panel.';});
}
async function loadMemberWorkspace(){
  const content=document.querySelector('#content'),permissions=new Set(principal.permissions||[]);let items=[];
  content.innerHTML=`<section class="panel"><span class="eyebrow">MEMBER WORKSPACE</span><h3>Published website items</h3><div id="workspaceItems" class="account-list" aria-live="polite"></div></section>`;
  if(permissions.has('workspace:read')){try{items=await req('/api/member/workspace');}catch(error){content.querySelector('#workspaceItems').textContent=error.message;}}
  const list=content.querySelector('#workspaceItems');if(!items.length&&permissions.has('workspace:read')){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='No published items are available.';list.append(empty);}for(const item of items){const card=document.createElement('article');card.className='account-card';const heading=document.createElement('h4');heading.textContent=item.title;const detail=document.createElement('p');detail.textContent=`${item.kind} · ${item.status}`;card.append(heading,detail);list.append(card);}
  if(!permissions.has('workspace:read')){const notice=document.createElement('p');notice.className='empty-state';notice.textContent='Workspace read access has not been granted.';list.append(notice);}
}
async function loadMemberDrafts(){
  const content=document.querySelector('#content'),permissions=new Set(principal.permissions||[]);content.innerHTML=`<section class="panel"><span class="eyebrow">PRIVATE WORKSPACE</span><h3>My drafts</h3>${permissions.has('drafts:create')?'<form id="memberDraftCreate" class="account-form"><label>Draft title<input name="title" maxlength="160" required></label><label>Summary<input name="summary" maxlength="2000"></label><button>Create draft</button></form>':''}<p id="memberDraftStatus" role="status" aria-live="polite"></p><div id="memberDraftList" class="account-list" aria-live="polite"></div></section>`;
  const list=content.querySelector('#memberDraftList'),status=content.querySelector('#memberDraftStatus');
  const refresh=async()=>{list.replaceChildren();if(!permissions.has('drafts:read')){list.textContent='Draft read access has not been granted.';return;}try{const drafts=await req('/api/member/drafts');if(!drafts.length){list.textContent='No drafts yet.';return;}for(const draft of drafts){const card=document.createElement('article');card.className='account-card';const form=document.createElement('form');form.className='account-form';form.innerHTML='<label>Draft title<input name="title" maxlength="160" required></label><label>Summary<textarea name="summary" maxlength="2000" rows="3"></textarea></label><div class="actions"></div><p class="error" role="alert"></p>';form.elements.namedItem('title').value=draft.title;form.elements.namedItem('summary').value=draft.data?.summary||'';const actions=form.querySelector('.actions');if(permissions.has('drafts:update')){const save=document.createElement('button');save.textContent='Save draft';actions.append(save);form.addEventListener('submit',async event=>{event.preventDefault();try{await req(`/api/member/drafts/${draft.id}`,{method:'PATCH',headers:{'X-CSRF-Token':csrf()},body:JSON.stringify({title:form.elements.namedItem('title').value,data:{summary:form.elements.namedItem('summary').value}})});status.textContent='Draft saved.';await refresh();}catch(error){form.querySelector('[role="alert"]').textContent=error.message;}});}else form.querySelectorAll('input,textarea').forEach(field=>{field.disabled=true;});if(permissions.has('drafts:delete')){const remove=document.createElement('button');remove.type='button';remove.className='danger-button';remove.textContent='Move to Recycle Bin';remove.addEventListener('click',async()=>{if(!window.confirm('Move this draft to the Recycle Bin?'))return;try{await req(`/api/member/drafts/${draft.id}`,{method:'DELETE',headers:{'X-CSRF-Token':csrf()}});await refresh();}catch(error){status.textContent=error.message;}});actions.append(remove);}card.append(form);list.append(card);}}catch(error){status.textContent=error.message;}};
  content.querySelector('#memberDraftCreate')?.addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('button[type="submit"]');
    const body=JSON.stringify({title:form.elements.namedItem('title').value,data:{summary:form.elements.namedItem('summary').value}});
    if(form.dataset.idempotencyBody!==body){form.dataset.idempotencyBody=body;form.dataset.idempotencyKey=newIdempotencyKey();}
    button.disabled=true;
    try{await req('/api/member/drafts',{method:'POST',headers:{'X-CSRF-Token':csrf(),'Idempotency-Key':form.dataset.idempotencyKey},body});form.dataset.idempotencyBody='';form.dataset.idempotencyKey='';form.reset();await refresh();}
    catch(error){status.textContent=error.message;}
    finally{button.disabled=false;}
  });
  await refresh();
}
async function loadMembers(){
  if(!can('members:view'))throw new Error('You do not have permission to view members.');
  const content=document.querySelector('#content'),state=pageState('members');
  content.innerHTML=`<section class="panel"><div class="section-heading"><div><span class="eyebrow">MEMBERSHIP DIRECTORY</span><h3>Member profiles</h3></div><div class="actions"><button type="button" class="secondary" data-member-export>Export CSV</button></div></div><div class="toolbar record-list-controls"><label>Search members<input type="search" data-member-search maxlength="120" value="${escapeHtml(state.search)}" placeholder="Name, email, or reference"></label><label>Membership status<select data-member-status><option value="">All statuses</option>${['active','inactive','suspended'].map(status=>`<option value="${status}"${state.status===status?' selected':''}>${status}</option>`).join('')}</select></label></div><div data-member-list aria-live="polite" aria-busy="true"></div></section>${can('members:create')?`<section class="panel"><h3>Add member</h3><form class="account-form" data-member-create><div class="form-grid"><label>Full name<input name="full_name" maxlength="160" minlength="2" required></label><label>Email<input name="email" type="email" maxlength="254" required></label><label>Phone<input name="phone" type="tel" maxlength="30"></label><label>Category<input name="category" maxlength="64" value="student" required></label><label>Department<input name="department" maxlength="120"></label><label>Class<input name="class_name" maxlength="80"></label><label>Section<input name="section" maxlength="80"></label><label>Stream<input name="stream" maxlength="80"></label><label>Joining date<input name="joining_date" type="date"></label><label>Status<select name="status"><option value="active">Active</option><option value="inactive">Inactive</option><option value="suspended">Suspended</option></select></label></div><label>Internal notes<textarea name="notes" rows="3" maxlength="2000"></textarea></label><p class="error" role="alert"></p><button type="submit">Add member</button></form></section>`:''}${can('members:create')?`<section class="panel"><h3>Import members</h3><p class="muted">CSV needs <code>full_name,email</code>; optional headers: phone, category, department, class, section, stream, joining_date, status, notes. Maximum 1,000 rows and 2 MB.</p><form class="account-form" data-member-import><label>CSV file<input name="file" type="file" accept=".csv,text/csv" required></label><p class="error" role="alert"></p><button type="submit">Import CSV</button></form></section>`:''}<div data-member-editor></div>`;
  const list=content.querySelector('[data-member-list]');
  const params=new URLSearchParams({page:String(state.page),page_size:'50'});if(state.search.trim())params.set('search',state.search.trim());if(state.status)params.set('status',state.status);
  const loadList=async()=>{
    list.setAttribute('aria-busy','true');list.innerHTML='<p class="loading-state" role="status">Loading members…</p>';
    try{
      const result=await req(`/api/admin/records/member?${params}`);
      if(current!=='members')return;
      const rows=result.items.map(member=>`<tr><td>${escapeHtml(member.reference)}</td><td>${escapeHtml(member.name)}</td><td>${escapeHtml(member.email)}</td><td>${escapeHtml(member.data?.category||'')}</td><td>${escapeHtml(member.status)}</td><td>${escapeHtml(member.data?.joining_date||member.created_at?.slice(0,10)||'')}</td><td>${can('members:update')?`<button type="button" class="secondary" data-member-edit="${escapeHtml(member.id)}">Edit</button>`:''}${can('members:delete')?` <button type="button" class="danger-button" data-member-delete="${escapeHtml(member.id)}">Move to Recycle Bin</button>`:''}</td></tr>`).join('');
      list.innerHTML=rows?`<div class="table-scroll"><table class="record-table"><thead><tr><th>Reference</th><th>Name</th><th>Email</th><th>Category</th><th>Status</th><th>Joined</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div>`:'<p class="empty-state">No member profiles match these filters.</p>';
      const pager=document.createElement('div');pager.className='toolbar record-pagination';const label=document.createElement('span');label.textContent=`${result.total} members · page ${result.page} of ${Math.max(1,Math.ceil(result.total/result.page_size))}`;pager.append(label);
      if(result.page>1){const previous=document.createElement('button');previous.type='button';previous.className='secondary';previous.textContent='Previous';previous.addEventListener('click',()=>{state.page--;loadMembers();});pager.append(previous);}
      if(result.page*result.page_size<result.total){const next=document.createElement('button');next.type='button';next.className='secondary';next.textContent='Next';next.addEventListener('click',()=>{state.page++;loadMembers();});pager.append(next);}
      list.append(pager);
      list.querySelectorAll('[data-member-edit]').forEach(button=>button.addEventListener('click',()=>editMember(button.dataset.memberEdit)));
      list.querySelectorAll('[data-member-delete]').forEach(button=>button.addEventListener('click',async()=>{if(!window.confirm('Move this member profile to the Recycle Bin?'))return;button.disabled=true;try{await req(`/api/admin/records/${button.dataset.memberDelete}`,{method:'DELETE',headers:{'X-CSRF-Token':csrf()}});showToast('Member moved to Recycle Bin.');await loadMembers();}catch(error){button.disabled=false;showToast(error.message);}}));
    }catch(error){list.innerHTML=`<section class="record-load-error" role="alert">${escapeHtml(error.message)}</section>`;}
    finally{list.setAttribute('aria-busy','false');}
  };
  const editMember=async id=>{
    const host=content.querySelector('[data-member-editor]');
    try{
      const result=await req(`/api/admin/records/member?page=1&page_size=100`),member=result.items.find(item=>String(item.id)===String(id));if(!member)throw new Error('Member is no longer available.');
      host.innerHTML=`<section class="panel"><h3>Edit ${escapeHtml(member.name)}</h3><form class="account-form" data-member-update><div class="form-grid"><label>Full name<input name="full_name" maxlength="160" minlength="2" required></label><label>Email<input name="email" type="email" maxlength="254" required></label><label>Phone<input name="phone" maxlength="30"></label><label>Category<input name="category" maxlength="64" required></label><label>Department<input name="department" maxlength="120"></label><label>Class<input name="class_name" maxlength="80"></label><label>Section<input name="section" maxlength="80"></label><label>Stream<input name="stream" maxlength="80"></label><label>Joining date<input name="joining_date" type="date"></label><label>Status<select name="status"><option value="active">Active</option><option value="inactive">Inactive</option><option value="suspended">Suspended</option></select></label></div><label>Internal notes<textarea name="notes" rows="3" maxlength="2000"></textarea></label><p class="error" role="alert"></p><div class="actions"><button type="submit">Save changes</button><button type="button" class="secondary" data-member-cancel>Cancel</button></div></form></section>`;
      const form=host.querySelector('form'),data=member.data||{};for(const [field,value] of Object.entries({full_name:member.name,email:member.email,phone:data.phone,category:data.category||'student',department:data.department,class_name:data.class,section:data.section,stream:data.stream,joining_date:data.joining_date,status:member.status,notes:data.notes})){const input=form.elements.namedItem(field);if(input)input.value=value||'';}
      form.addEventListener('submit',async event=>{event.preventDefault();const button=form.querySelector('button[type="submit"]'),error=form.querySelector('[role="alert"]');button.disabled=true;error.textContent='';const values=Object.fromEntries(new FormData(form));if(!values.joining_date)delete values.joining_date;try{await req(`/api/admin/members/${member.id}`,{method:'PATCH',headers:{'X-CSRF-Token':csrf()},body:JSON.stringify(values)});showToast('Member profile updated.');host.replaceChildren();await loadMembers();}catch(problem){error.textContent=problem.message;button.disabled=false;}});
      host.querySelector('[data-member-cancel]').addEventListener('click',()=>host.replaceChildren());host.scrollIntoView({block:'nearest',behavior:'smooth'});
    }catch(error){showToast(error.message);}
  };
  content.querySelector('[data-member-search]')?.addEventListener('input',event=>{state.search=event.target.value;state.page=1;clearTimeout(searchTimer);searchTimer=setTimeout(()=>{if(current==='members')loadMembers();},280);});
  content.querySelector('[data-member-status]')?.addEventListener('change',event=>{state.status=event.target.value;state.page=1;loadMembers();});
  content.querySelector('[data-member-export]')?.addEventListener('click',async event=>{const button=event.currentTarget;button.disabled=true;try{const link=await req('/api/admin/export/member/signed-link',{method:'POST',headers:{'X-CSRF-Token':csrf()}});window.location.assign(window.apiUrl(link.url));}catch(error){showToast(error.message);button.disabled=false;}});
  content.querySelector('[data-member-create]')?.addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('button[type="submit"]'),error=form.querySelector('[role="alert"]'),values=Object.fromEntries(new FormData(form));if(!values.joining_date)delete values.joining_date;button.disabled=true;error.textContent='';try{await req('/api/admin/members',{method:'POST',headers:{'X-CSRF-Token':csrf()},body:JSON.stringify(values)});form.reset();form.elements.namedItem('category').value='student';showToast('Member profile created.');state.page=1;await loadMembers();}catch(problem){error.textContent=problem.message;}finally{button.disabled=false;}});
  content.querySelector('[data-member-import]')?.addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('button[type="submit"]'),error=form.querySelector('[role="alert"]'),file=form.elements.namedItem('file').files[0];if(!file)return;const data=new FormData();data.append('file',file);button.disabled=true;error.textContent='';try{const result=await req('/api/admin/members/import',{method:'POST',headers:{'X-CSRF-Token':csrf()},body:data});showToast(`${result.imported} member profiles imported.`);form.reset();await loadMembers();}catch(problem){error.textContent=problem.message;}finally{button.disabled=false;}});
  await loadList();
}
async function load(key){
  for(const controller of recordRequestControllers.values())controller.abort();recordRequestControllers.clear();
  current=key;buildNav();const heading=document.querySelector('#heading');heading.textContent=pageTitle(key);const content=document.querySelector('#content');content.setAttribute('aria-busy','true');
  try{
    if(key==='overview'){if(principal.role==='member')await loadMemberWorkspace();else await loadOverview();}
    else if(key==='users'){if(!principal.is_super_admin)throw new Error('Super Admin access required.');await AdminUsers.render(content);}
    else if(key==='members')await loadMembers();
    else if(key==='sessions')await AdminSessions.render(content);
    else if(key==='media')await AdminMedia.render(content);
    else if(key==='gallery')await AdminGallery.render(content);
    else if(key==='activity'){if(!principal.is_super_admin)throw new Error('Super Admin access required.');await AdminActivity.render(content);}
    else if(key==='recycle-bin'){if(!principal.is_super_admin)throw new Error('Super Admin access required.');await AdminRecycle.render(content);}
    else if(key==='settings'){if(!principal.is_super_admin)throw new Error('Super Admin access required.');await loadSettings();}
    else if(key==='drafts')await loadMemberDrafts();
    else if(key==='content'||contentResources.includes(key)||key==='submissions'||submissionResources.includes(key)){const resource=contentResources.includes(key)||submissionResources.includes(key)?key:key==='submissions'?'memberships':'content';await loadRecords(resource);}
    else throw new Error('Section not found.');
  }catch(error){content.innerHTML=`<section class="record-load-error" role="alert"><p>${escapeHtml(error.message)}</p><button class="secondary" type="button" data-load-retry="${escapeHtml(key)}">Try again</button></section>`;content.querySelector('[data-load-retry]')?.addEventListener('click',()=>load(key));}
  finally{content.setAttribute('aria-busy','false');}
}
function authenticate(nextPrincipal){
  principal=nextPrincipal;window.adminPrincipal=principal;document.querySelector('#login').classList.add('hidden');document.querySelector('#app').classList.remove('hidden');document.querySelector('#logout').classList.remove('hidden');
  document.querySelector('#loginError').textContent='';
  buildNav();window.dispatchEvent(new CustomEvent('itclub:authenticated',{detail:principal}));
  const hash=location.hash.replace(/^#/,''),first=hash==='users'&&principal.is_super_admin?'users':principal.role==='member'?'overview':'overview';void load(first);
}
async function login(event){event.preventDefault();if(!loginReady)return;const error=document.querySelector('#loginError'),button=event.currentTarget.querySelector('button[type="submit"]');error.textContent='';button.disabled=true;try{const session=await req('/api/auth/login',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)))});failedLoginAttempts=0;authenticate(session);}catch(problem){failedLoginAttempts++;error.textContent=`Sign-in attempt ${failedLoginAttempts} failed. ${problem.message||'Check your credentials and try again.'}`;}finally{button.disabled=!loginReady;}}
function lockDashboard(message='Dashboard locked. Sign in again to continue.',reloadWhenComplete=true){
  if(lockPromise)return lockPromise;
  if(!principal)return Promise.resolve();
  principal=null;window.adminPrincipal=null;window.stopSessionRefresh?.();loginReady=false;
  const app=document.querySelector('#app');app.classList.add('hidden');app.replaceChildren();
  document.querySelector('#login').classList.remove('hidden');document.querySelector('#logout').classList.add('hidden');
  document.querySelector('#loginForm').reset();document.querySelector('#loginForm button[type="submit"]').disabled=true;
  document.querySelector('#loginError').textContent=message;
  lockPromise=req('/api/auth/logout?reason=lock',{method:'POST',headers:{'X-CSRF-Token':csrf()},keepalive:true})
    .catch(problem=>{if(problem.status!==401)document.querySelector('#loginError').textContent='Dashboard is locked, but server sign-out could not be confirmed. Restore the API connection and reload before signing in.';})
    .finally(()=>{lockPromise=null;if(reloadWhenComplete)location.reload();});
  return lockPromise;
}
async function prepareLogin(){
  const button=document.querySelector('#loginForm button[type="submit"]'),error=document.querySelector('#loginError');
  button.disabled=true;
  try{await req('/api/auth/logout',{method:'POST',headers:{'X-CSRF-Token':csrf()}});}
  catch(problem){if(problem.status!==401){error.textContent='The existing session could not be securely cleared. Check the API connection and reload before signing in.';return;}}
  loginReady=true;button.disabled=false;
}
function openCommandSearch(){const dialog=document.querySelector('#commandDialog');if(!dialog.open)dialog.showModal();const input=dialog.querySelector('input');input.value='';input.focus();}

document.querySelector('#loginForm').addEventListener('submit',login);
document.querySelector('#logout').addEventListener('click',()=>{void lockDashboard();});
document.querySelector('#togglePassword').addEventListener('click',event=>{const button=event.currentTarget,input=document.querySelector('#passwordField'),visible=input.type==='password';input.type=visible?'text':'password';button.textContent=visible?'Hide password':'Show password';button.setAttribute('aria-pressed',String(visible));input.focus();});
document.querySelector('#refresh').addEventListener('click',()=>load(current));
document.querySelector('#commandButton').addEventListener('click',openCommandSearch);
document.querySelector('#themeToggle').addEventListener('click',()=>{const light=document.documentElement.dataset.theme!=='light';if(light){document.documentElement.dataset.theme='light';localStorage.setItem('it-club-theme','light');}else{delete document.documentElement.dataset.theme;localStorage.setItem('it-club-theme','dark');}});
document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openCommandSearch();}if(event.key==='Escape')document.querySelector('#commandDialog')?.close();});
document.querySelector('#commandSearch').addEventListener('input',event=>{const term=event.target.value.toLowerCase();document.querySelectorAll('#commandResults button').forEach(button=>button.hidden=!button.textContent.toLowerCase().includes(term));});
window.addEventListener('resize',()=>{if(current==='overview'){const heading=document.querySelector('#heading');if(heading)heading.textContent=pageTitle(current);}});
document.querySelector('#commandResults').addEventListener('click',event=>{const button=event.target.closest('button[data-command]');if(!button)return;document.querySelector('#commandDialog').close();load(button.dataset.command);});
window.addEventListener('hashchange',()=>{if(location.hash==='#users'&&principal?.is_super_admin)load('users');});
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden'&&principal&&lockOnVisibility()){
    reloadAfterVisibilityLock=true;
    void lockDashboard('This dashboard was locked because its tab became hidden.',false).finally(()=>{if(document.visibilityState==='visible'&&reloadAfterVisibilityLock){reloadAfterVisibilityLock=false;location.reload();}});
  }else if(document.visibilityState==='visible'&&reloadAfterVisibilityLock&&!lockPromise){reloadAfterVisibilityLock=false;location.reload();}
});
window.addEventListener('pagehide',()=>{if(!principal)return;principal=null;window.adminPrincipal=null;window.stopSessionRefresh?.();void req('/api/auth/logout?reason=lock',{method:'POST',headers:{'X-CSRF-Token':csrf()},keepalive:true}).catch(()=>{});});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
window.req=req;window.load=load;window.table=table;window.buildNav=buildNav;window.adminNavGroup=adminNavGroup;
void prepareLogin();