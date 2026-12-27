(() => {
  const writeHeaders=()=>({'X-CSRF-Token':csrf()});
  async function render(container){
    container.innerHTML=`<section class="panel"><div class="section-heading"><div><span class="eyebrow">AUDIT STREAM</span><h3>Activity Log</h3></div><a class="button-link secondary" href="/api/super-admin/audit/export">Export CSV</a></div>
      <p class="privacy-notice"><strong>Privacy:</strong> We log sign-ins, failures, page views, and administrative changes for security and accountability. Public page views are anonymous; passwords, tokens, and full IP addresses are never stored.</p>
      <div class="toolbar account-filters"><label>Search activity<input id="activitySearch" type="search" maxlength="120" placeholder="User, action, page, or resource"></label><label>Role<select id="activityRole"><option value="">All roles</option><option>super_admin</option><option>admin</option><option>member</option><option>anonymous</option><option>unknown</option></select></label><label>Action<select id="activityAction"><option value="">All actions</option><option>login</option><option>logout</option><option>failed_login</option><option>page_view</option><option>create</option><option>update</option><option>delete</option><option>restore</option><option>block</option><option>unblock</option><option>publish</option><option>clear</option></select></label></div>
      <div class="toolbar bulk-actions"><button id="deleteSelectedActivity" class="secondary" type="button">Delete selected</button><button id="clearActivity" class="danger-button" type="button">Clear all activity</button><span id="activityStatus" role="status" aria-live="polite"></span></div><div id="activityList" aria-live="polite" aria-busy="false"></div></section>`;
    const list=container.querySelector('#activityList'),status=container.querySelector('#activityStatus'),search=container.querySelector('#activitySearch'),role=container.querySelector('#activityRole'),action=container.querySelector('#activityAction');
    let searchTimer=0;search.addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(refresh,220);});role.addEventListener('change',refresh);action.addEventListener('change',refresh);
    const exportLink=container.querySelector('.button-link');
    const syncExport=()=>{const params=new URLSearchParams();if(search.value.trim())params.set('search',search.value.trim());exportLink.href=`${API}/api/super-admin/audit/export?${params}`;};search.addEventListener('input',syncExport);
    container.querySelector('#deleteSelectedActivity').addEventListener('click',()=>clearSelected(false));
    container.querySelector('#clearActivity').addEventListener('click',()=>clearSelected(true));
    await refresh();
    async function refresh(){
      list.setAttribute('aria-busy','true');list.replaceChildren();status.textContent='Loading activity…';
      const params=new URLSearchParams();if(search.value.trim())params.set('search',search.value.trim());if(role.value)params.set('role',role.value);if(action.value)params.set('action',action.value);
      try{const rows=await req(`/api/super-admin/audit?${params}`);if(!rows.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='No activity matches these filters.';list.append(empty);status.textContent='';return;}
        const table=document.createElement('table');table.className='activity-table';table.innerHTML='<thead><tr><th><span class="visually-hidden">Select</span></th><th>Time</th><th>User</th><th>Role</th><th>Action</th><th>Page</th><th>Resource</th></tr></thead>';
        const body=document.createElement('tbody');for(const row of rows){const tr=document.createElement('tr');const check=document.createElement('input');check.type='checkbox';check.value=String(row.id);check.dataset.activitySelect='true';check.setAttribute('aria-label',`Select ${row.action} activity`);const checkCell=document.createElement('td');checkCell.append(check);tr.append(checkCell);for(const value of [new Date(row.created_at).toLocaleString(),row.actor,row.role,row.action,row.page,row.resource]){const cell=document.createElement('td');cell.textContent=value||'—';tr.append(cell);}body.append(tr);}table.append(body);list.append(table);status.textContent=`${rows.length} entries shown.`;
      }catch(error){status.textContent=error.message;status.className='error';}
      finally{list.setAttribute('aria-busy','false');}
    }
    async function clearSelected(all){
      const ids=[...list.querySelectorAll('[data-activity-select]:checked')].map(input=>Number(input.value));
      if(!all&&!ids.length){status.textContent='Select activity entries first.';return;}
      if(!window.confirm(all?'Clear the entire activity log? One audit entry will remain to record this action.':`Delete ${ids.length} selected activity entries?`))return;
      try{await req('/api/super-admin/audit/clear',{method:'POST',headers:writeHeaders(),body:JSON.stringify(all?{}:{ids})});status.className='';status.textContent='Activity cleared; the clear action remains recorded.';await refresh();}
      catch(error){status.textContent=error.message;status.className='error';}
    }
  }
  window.AdminActivity={render};
})();