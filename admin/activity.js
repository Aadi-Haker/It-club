(() => {
  const writeHeaders=()=>({'X-CSRF-Token':csrf()});
  async function render(container){
    container.innerHTML=`<section class="panel"><div class="section-heading"><div><span class="eyebrow">AUDIT STREAM</span><h3>Activity Log</h3></div><div class="actions"><button id="verifyAuditChain" class="secondary" type="button">Verify audit chain</button><a class="button-link secondary" href="#">Export CSV</a></div></div>
      <p class="privacy-notice"><strong>Privacy:</strong> We log sign-ins, failures, page views, and administrative changes for security and accountability. Public page views are anonymous and expire automatically; security events are retained. Passwords, tokens, and full IP addresses are never stored.</p>
      <div class="toolbar account-filters"><label>Search activity<input id="activitySearch" type="search" maxlength="120" placeholder="User, action, page, or resource"></label><label>Role<select id="activityRole"><option value="">All roles</option><option>super_admin</option><option>admin</option><option>member</option><option>anonymous</option><option>unknown</option></select></label><label>Action<select id="activityAction"><option value="">All actions</option><option>login</option><option>logout</option><option>failed_login</option><option>page_view</option><option>create</option><option>update</option><option>delete</option><option>restore</option><option>block</option><option>unblock</option><option>publish</option><option>clear</option></select></label></div>
      <div class="toolbar bulk-actions"><button id="deleteSelectedActivity" class="secondary" type="button">Delete selected page views</button><button id="clearActivity" class="danger-button" type="button">Clear page views</button><span id="activityStatus" role="status" aria-live="polite"></span></div><div id="activityList" aria-live="polite" aria-busy="false"></div></section>`;
    const list=container.querySelector('#activityList'),status=container.querySelector('#activityStatus'),search=container.querySelector('#activitySearch'),role=container.querySelector('#activityRole'),action=container.querySelector('#activityAction');
    let searchTimer=0;search.addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(refresh,220);});role.addEventListener('change',refresh);action.addEventListener('change',refresh);
    const exportLink=container.querySelector('.button-link');
    exportLink.addEventListener('click',async event=>{event.preventDefault();const params=new URLSearchParams();if(search.value.trim())params.set('search',search.value.trim());try{const result=await req(`/api/super-admin/audit/export/signed-link?${params}`,{method:'POST',headers:writeHeaders()});window.location.assign(API+result.url);}catch(error){status.textContent=error.message;status.className='error';}});
    container.querySelector('#verifyAuditChain').addEventListener('click',async event=>{const button=event.currentTarget;button.disabled=true;status.textContent='Verifying audit integrity…';try{const result=await req('/api/super-admin/audit/integrity');status.className=result.valid?'':'error';status.textContent=result.valid?`Integrity verified across ${result.verified_entries} entries.`:`Integrity check failed after ${result.verified_entries} entries.`;}catch(error){status.className='error';status.textContent=error.message;}finally{button.disabled=false;}});
    container.querySelector('#deleteSelectedActivity').addEventListener('click',()=>clearSelected(false));
    container.querySelector('#clearActivity').addEventListener('click',()=>clearSelected(true));
    await refresh();
    async function refresh(){
      list.setAttribute('aria-busy','true');list.replaceChildren();status.textContent='Loading activity…';
      const params=new URLSearchParams();if(search.value.trim())params.set('search',search.value.trim());if(role.value)params.set('role',role.value);if(action.value)params.set('action',action.value);
      try{const rows=await req(`/api/super-admin/audit?${params}`);if(!rows.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='No activity matches these filters.';list.append(empty);status.textContent='';return;}
        const table=document.createElement('table');table.className='activity-table';table.innerHTML='<thead><tr><th><span class="visually-hidden">Select</span></th><th>Time</th><th>User</th><th>Role</th><th>Action</th><th>Result</th><th>Page</th><th>Resource</th><th>Source (hashed)</th></tr></thead>';
        const body=document.createElement('tbody');for(const row of rows){const tr=document.createElement('tr');const checkCell=document.createElement('td');if(row.action==='page_view'){const check=document.createElement('input');check.type='checkbox';check.value=String(row.id);check.dataset.activitySelect='true';check.setAttribute('aria-label','Select page-view activity');checkCell.append(check);}else checkCell.textContent='—';tr.append(checkCell);for(const value of [new Date(row.created_at).toLocaleString(),row.actor,row.role,row.action,row.result,row.page,row.resource,row.source]){const cell=document.createElement('td');cell.textContent=value||'—';tr.append(cell);}body.append(tr);}table.append(body);list.append(table);status.textContent=`${rows.length} entries shown.`;
      }catch(error){status.textContent=error.message;status.className='error';}
      finally{list.setAttribute('aria-busy','false');}
    }
    async function clearSelected(all){
      const ids=[...list.querySelectorAll('[data-activity-select]:checked')].map(input=>Number(input.value));
      if(!all&&!ids.length){status.textContent='Select page-view entries first.';return;}
      if(!window.confirm(all?'Clear all page views? Security audit events will be retained.':`Delete ${ids.length} selected page-view entries?`))return;
      try{await req('/api/super-admin/audit/clear',{method:'POST',headers:writeHeaders(),body:JSON.stringify(all?{}:{ids})});status.className='';status.textContent='Page views cleared; security audit events were retained.';await refresh();}
      catch(error){status.textContent=error.message;status.className='error';}
    }
  }
  window.AdminActivity={render};
})();