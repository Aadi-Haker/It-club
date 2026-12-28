let current='overview';
const resources=['memberships','registrations','events','team','contact','content'];
const titles={overview:'Overview',users:'Users',memberships:'Membership applications',registrations:'Event registrations',events:'Events',team:'Team members',contact:'Contact messages',content:'Website content',media:'Media library',gallery:'Gallery',submissions:'Submissions','recycle-bin':'Recycle Bin',activity:'Activity Log',settings:'Settings',workspace:'Workspace',drafts:'My drafts',sessions:'My devices'};
const contentResources=['events','team','content'];
const submissionResources=['memberships','registrations','contact'];
const recordKinds={memberships:'membership',registrations:'registration',events:'event',team:'team',contact:'contact',content:'content'};
const statusActions={membership:{reviewing:'Review',selected:'Select',not_selected:'Not selected'},registration:{approved:'Approve',rejected:'Reject'},contact:{read:'Mark read',replied:'Mark replied'},event:{draft:'Save draft',published:'Publish',completed:'Complete',cancelled:'Cancel'},team:{draft:'Save draft',published:'Publish',archived:'Archive'},content:{draft:'Save draft',published:'Publish',archived:'Archive'}};
const readPermission={membership:'submissions:read',registration:'submissions:read',contact:'submissions:read',event:'events:read',team:'team:manage',content:'content:read'};
const updatePermission={membership:'submissions:moderate',registration:'submissions:moderate',contact:'submissions:moderate',event:'events:update',team:'team:manage',content:'content:update'};
const deletePermission={membership:'submissions:delete',registration:'submissions:delete',contact:'submissions:delete',event:'events:delete',team:'team:manage',content:'content:delete'};
const recordPages=new Map();
const recordRequestControllers=new Map();
let principal=null;
let searchTimer=0;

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
  const commandResults=document.querySelector('#commandResults');if(commandResults){commandResults.replaceChildren();for(const [key,label] of entries){const command=document.createElement('button');command.type='button';command.dataset.command=key;command.textContent=label;commandResults.append(command);}}
}
function table(rows){
  if(!rows.length)return '<p class="empty-state">No records to display yet.</p>';
  return `<div class="table-scroll"><table class="record-table"><thead><tr><th>Reference</th><th>Type</th><th>Name</th><th>Email</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead><tbody>${rows.map(row=>{
    const kind=row.kind||recordKinds[current]||'';const actions=statusActions[kind]||{};const update=can(updatePermission[kind]);const deleteAllowed=can(deletePermission[kind]);
    const statusButtons=update?Object.entries(actions).filter(([status])=>status!==row.status&&(status!=='published'||can('content:publish')||kind!=='content')).map(([status,label])=>`<button type="button" class="table-action" data-id="${escapeHtml(row.id)}" data-status="${status}">${label}</button>`).join(''):'';
    const editButton=update?`<button type="button" class="secondary" data-edit-record="${escapeHtml(row.id)}">Edit</button>`:'';
    const deleteButton=deleteAllowed?`<button type="button" class="danger-button" data-delete="${escapeHtml(row.id)}">Delete</button>`:'';
    const versionButton=principal?.is_super_admin&&['event','team','content'].includes(kind)&&resources.includes(current)?`<button type="button" class="secondary" data-version-record="${escapeHtml(row.reference)}">Versions</button>`:'';
    return `<tr><td>${escapeHtml(row.reference||row.id)}</td><td>${escapeHtml(kind)}</td><td>${escapeHtml(row.name||'')}</td><td>${escapeHtml(row.email||'')}</td><td>${escapeHtml(row.status||'')}</td><td>${escapeHtml(row.created_at||'')}</td><td><div class="actions">${editButton}${versionButton}${statusButtons}${deleteButton}</div></td></tr>`;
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
  const controls=`${resourceTabs(adminNavGroup(resource))}<div class="toolbar record-list-controls"><label>Search records<input type="search" data-record-search="${resource}" data-admin-search="${resource}" maxlength="120" value="${escapeHtml(state.search)}" placeholder="Name, email, or reference"></label><label>Filter by status<select data-record-status="${resource}"><option value="">All statuses</option>${Object.keys(statusActions[kind]||{}).map(status=>`<option value="${status}"${state.status===status?' selected':''}>${status.replaceAll('_',' ')}</option>`).join('')}</select></label></div><div class="record-results" aria-live="polite" aria-busy="true"></div>`;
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
  button.disabled=true;try{await req(`/api/admin/records/${id}`,{method:'PATCH',headers:{'X-CSRF-Token':csrf()},body:JSON.stringify({status})});showToast(status==='published'?'Content published.':'Status updated.');await loadRecords(current);}catch(error){button.disabled=false;showToast(error.message);}
}
async function deleteRecord(button){
  const id=button.dataset.delete;if(!id||button.disabled)return;
  if(!window.confirm('Move this item to the Recycle Bin? It can be restored by a Super Admin.'))return;
  button.disabled=true;try{await req(`/api/admin/records/${id}`,{method:'DELETE',headers:{'X-CSRF-Token':csrf()}});showToast('Item moved to Recycle Bin.');await loadRecords(current);}catch(error){button.disabled=false;showToast(error.message);}
}
async function loadOverview(){
  const content=document.querySelector('#content');content.innerHTML='<div class="loading-state" role="status">Loading live overview…</div>';
  const result=await req('/api/admin/overview');if(current!=='overview')return;const counts=result.counts||{},values=Object.values(counts),maximum=Math.max(1,...values);
  content.innerHTML=`<section class="stats">${Object.entries(counts).map(([kind,count])=>`<article class="panel stat-card"><span>${escapeHtml(titles[({membership:'memberships',registration:'registrations',event:'events',team:'team',contact:'contact',content:'content'})[kind]]||kind)}</span><strong>${count}</strong><div class="stat-track" role="img" aria-label="${count} ${escapeHtml(kind)} records"><i style="width:${Math.max(3,Math.round(count/maximum*100))}%"></i></div></article>`).join('')}</section><section class="panel"><div class="section-heading"><div><span class="eyebrow">LIVE OPERATIONS</span><h3>Recent records</h3></div><button id="overviewRefresh" class="secondary" type="button">Refresh</button></div>${result.recent?.length?table(result.recent):'<p class="empty-state">No recent records yet.</p>'}</section>`;
  content.querySelector('#overviewRefresh')?.addEventListener('click',()=>load('overview'));
}
async function loadSettings(){
  const content=document.querySelector('#content');content.innerHTML=`<section class="panel"><span class="eyebrow">SITE CONTROL</span><h3>Footer and social destinations</h3><p class="muted">Leave a destination blank to hide it. All links use HTTPS and social links must use official domains. Changes are staged in the live preview until published.</p><form id="siteSettingsForm" class="account-form"><label>Facebook URL<input name="facebook_url" type="url" maxlength="2048"></label><label>Instagram URL<input name="instagram_url" type="url" maxlength="2048"></label><label>Discord invite URL<input name="discord_url" type="url" maxlength="2048"></label><label>Newsletter signup URL<input name="newsletter_url" type="url" maxlength="2048"></label><button type="submit">Save preview draft</button><p id="siteSettingsStatus" role="status" aria-live="polite"></p></form></section><section class="panel"><div class="section-heading"><div><span class="eyebrow">GLOBAL CONTENT MODEL</span><h3>Website content, design, and SEO</h3></div><span class="status-pill">Current website content is the default</span></div><p class="muted">Edit navigation, page copy, the team roster, announcements, footer text, theme colors, and SEO metadata. Text is rendered as text, not HTML; publish only after reviewing the live preview.</p><form id="siteContentForm" class="account-form"><label class="site-content-editor-label">Site content configuration (JSON)<textarea name="content" rows="24" maxlength="90000" spellcheck="false" required></textarea></label><p id="siteContentStatus" role="status" aria-live="polite"></p><button type="submit">Save private preview draft</button></form><section class="version-history"><h4>Version history</h4><div id="siteContentVersions" class="account-list" aria-live="polite"></div></section></section>`;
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
async function load(key){
  for(const controller of recordRequestControllers.values())controller.abort();recordRequestControllers.clear();
  current=key;buildNav();const heading=document.querySelector('#heading');heading.textContent=pageTitle(key);const content=document.querySelector('#content');content.setAttribute('aria-busy','true');
  try{
    if(key==='overview'){if(principal.role==='member')await loadMemberWorkspace();else await loadOverview();}
    else if(key==='users'){if(!principal.is_super_admin)throw new Error('Super Admin access required.');await AdminUsers.render(content);}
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
  buildNav();window.dispatchEvent(new CustomEvent('itclub:authenticated',{detail:principal}));
  const hash=location.hash.replace(/^#/,''),first=hash==='users'&&principal.is_super_admin?'users':principal.role==='member'?'overview':'overview';void load(first);
}
function login(event){event.preventDefault();const error=document.querySelector('#loginError');error.textContent='';req('/api/auth/login',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)))}).then(authenticate).catch(problem=>{error.textContent=problem.message;});}
function logout(){req('/api/auth/logout',{method:'POST',headers:{'X-CSRF-Token':csrf()}}).finally(()=>location.reload());}
function openCommandSearch(){const dialog=document.querySelector('#commandDialog');if(!dialog.open)dialog.showModal();const input=dialog.querySelector('input');input.value='';input.focus();}

document.querySelector('#loginForm').addEventListener('submit',login);
document.querySelector('#logout').addEventListener('click',logout);
document.querySelector('#refresh').addEventListener('click',()=>load(current));
document.querySelector('#commandButton').addEventListener('click',openCommandSearch);
document.querySelector('#themeToggle').addEventListener('click',()=>{const light=document.documentElement.dataset.theme!=='light';if(light){document.documentElement.dataset.theme='light';localStorage.setItem('it-club-theme','light');}else{delete document.documentElement.dataset.theme;localStorage.setItem('it-club-theme','dark');}});
document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openCommandSearch();}if(event.key==='Escape')document.querySelector('#commandDialog')?.close();});
document.querySelector('#commandSearch').addEventListener('input',event=>{const term=event.target.value.toLowerCase();document.querySelectorAll('#commandResults button').forEach(button=>button.hidden=!button.textContent.toLowerCase().includes(term));});
window.addEventListener('resize',()=>{if(current==='overview'){const heading=document.querySelector('#heading');if(heading)heading.textContent=pageTitle(current);}});
document.querySelector('#commandResults').addEventListener('click',event=>{const button=event.target.closest('button[data-command]');if(!button)return;document.querySelector('#commandDialog').close();load(button.dataset.command);});
window.addEventListener('hashchange',()=>{if(location.hash==='#users'&&principal?.is_super_admin)load('users');});
window.req=req;window.load=load;window.table=table;window.buildNav=buildNav;window.adminNavGroup=adminNavGroup;
req('/api/auth/me').then(authenticate).catch(()=>{});