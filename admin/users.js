(() => {
  const writeHeaders=()=>({'X-CSRF-Token':csrf()});
  let permissionOptions=null;

  function makeField(labelText,input){const label=document.createElement('label');label.append(document.createTextNode(labelText),input);return label;}
  function makeButton(text,className='',handler){const button=document.createElement('button');button.type='button';button.textContent=text;if(className)button.className=className;button.addEventListener('click',handler);return button;}
  function renderPermissions(container,role,selected){
    container.replaceChildren();
    for(const permission of permissionOptions[role].assignable){
      const label=document.createElement('label');label.className='permission-choice';
      const input=document.createElement('input');input.type='checkbox';input.value=permission;input.checked=selected.includes(permission);
      const description=document.createElement('span');description.textContent=permission.replace(':',' — ').replaceAll('_',' ');
      input.addEventListener('change',()=>{
        const checks=container.querySelectorAll('input');
        const read=[...checks].find(item=>item.value==='drafts:read');
        if(permission==='drafts:read'&&!input.checked)[...checks].filter(item=>item.value.startsWith('drafts:')).forEach(item=>{item.checked=false;});
        else if(permission.startsWith('drafts:')&&permission!=='drafts:read'&&input.checked&&read)read.checked=true;
      });
      label.append(input,description);container.append(label);
    }
  }
  const selectedPermissions=container=>[...container.querySelectorAll('input:checked')].map(input=>input.value);
  const setStatus=(element,message,error=false)=>{element.textContent=message;element.classList.toggle('error',error);};

  async function render(container){
    container.innerHTML=`
      <section class="panel user-create-panel">
        <div class="section-heading"><div><span class="eyebrow">IDENTITY CONTROL</span><h3>Create account</h3></div><span class="status-pill">Argon2id · 14+ characters</span></div>
        <p class="muted">Admin and Member accounts keep permanent passwords. Use an email address as the Account ID to enable self-service password recovery. No Super Admin role can be assigned here.</p>
        <form id="createAccountForm" class="account-form">
          <label>Account ID (email for recovery)<input name="username" autocomplete="off" minlength="3" maxlength="80" pattern="[A-Za-z0-9][A-Za-z0-9._@-]*" required></label>
          <label>Password<input name="password" type="password" autocomplete="new-password" minlength="14" maxlength="256" required></label>
          <label>Role<select name="role"><option value="admin">Admin</option><option value="member">Member</option></select></label>
          <fieldset><legend>Permissions</legend><div id="createPermissions" class="permission-grid"></div></fieldset>
          <button type="submit">Create account</button><p id="createError" class="error" role="alert"></p>
        </form>
      </section>
      <section class="panel">
        <div class="section-heading"><div><span class="eyebrow">ACCESS DIRECTORY</span><h3>Accounts</h3></div><button id="refreshAccounts" class="secondary" type="button">Refresh</button></div>
        <div class="toolbar account-filters"><label>Search accounts<input id="accountSearch" type="search" maxlength="120" placeholder="Account ID"></label><label>Role<select id="accountRole"><option value="">All roles</option><option value="admin">Admin</option><option value="member">Member</option></select></label><label>State<select id="accountState"><option value="">All active states</option><option value="true">Active</option><option value="false">Blocked</option></select></label></div>
        <div class="toolbar bulk-actions"><label>Select action<select id="accountBulkAction"><option value="block">Block</option><option value="unblock">Unblock</option><option value="delete">Move to Recycle Bin</option></select></label><button id="applyAccountBulk" class="secondary" type="button">Apply to selected</button></div>
        <div id="accountList" class="account-list" aria-live="polite" aria-busy="false"></div><p id="accountError" class="error" role="alert"></p>
      </section>`;
    const list=container.querySelector('#accountList'),error=container.querySelector('#accountError'),form=container.querySelector('#createAccountForm');
    try{permissionOptions=await req('/api/super-admin/permissions');}
    catch(problem){setStatus(error,problem.message,true);return;}
    const role=form.elements.namedItem('role');
    renderPermissions(form.querySelector('#createPermissions'),role.value,permissionOptions[role.value].default);
    role.addEventListener('change',()=>renderPermissions(form.querySelector('#createPermissions'),role.value,permissionOptions[role.value].default));
    form.addEventListener('submit',async event=>{
      event.preventDefault();const values=new FormData(form);const createError=form.querySelector('#createError');setStatus(createError,'');
      try{const result=await req('/api/super-admin/accounts',{method:'POST',headers:writeHeaders(),body:JSON.stringify({username:values.get('username'),password:values.get('password'),role:values.get('role'),permissions:selectedPermissions(form.querySelector('#createPermissions'))})});
        form.reset();role.value='admin';renderPermissions(form.querySelector('#createPermissions'),'admin',permissionOptions.admin.default);await refresh();
        if(result.mfa_setup)window.alert(`Admin MFA enrollment secret (shown once):\n${result.mfa_setup.secret}`);
      }catch(problem){setStatus(createError,problem.message,true);}
    });
    const refreshButton=container.querySelector('#refreshAccounts');
    const search=container.querySelector('#accountSearch'),roleFilter=container.querySelector('#accountRole'),stateFilter=container.querySelector('#accountState');
    let searchTimer=0;
    search.addEventListener('input',()=>{window.clearTimeout(searchTimer);searchTimer=window.setTimeout(refresh,220);});
    roleFilter.addEventListener('change',refresh);stateFilter.addEventListener('change',refresh);refreshButton.addEventListener('click',refresh);
    container.querySelector('#applyAccountBulk').addEventListener('click',async()=>{
      const ids=[...list.querySelectorAll('[data-account-select]:checked')].map(input=>Number(input.value));
      if(!ids.length){setStatus(error,'Select at least one account.',true);return;}
      const action=container.querySelector('#accountBulkAction').value;
      if(action==='delete'&&!window.confirm(`Move ${ids.length} account(s) and their drafts into the Recycle Bin?`))return;
      setStatus(error,'');
      try{await req('/api/super-admin/accounts/bulk',{method:'POST',headers:writeHeaders(),body:JSON.stringify({account_ids:ids,action})});await refresh();window.showToast?.('Account changes saved.');}
      catch(problem){setStatus(error,problem.message,true);}
    });
    await refresh();

    async function refresh(){
      list.setAttribute('aria-busy','true');list.replaceChildren();setStatus(error,'');
      const params=new URLSearchParams();if(search.value.trim())params.set('search',search.value.trim());if(roleFilter.value)params.set('role',roleFilter.value);if(stateFilter.value)params.set('active',stateFilter.value);
      try{
        const accounts=await req(`/api/super-admin/accounts?${params}`);
        if(!accounts.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='No accounts match these filters.';list.append(empty);return;}
        accounts.forEach(account=>list.append(renderAccount(account)));
      }catch(problem){setStatus(error,problem.message,true);}
      finally{list.setAttribute('aria-busy','false');}
    }

    function renderAccount(account){
      const card=document.createElement('article');card.className='account-card account-card-control';
      const top=document.createElement('div');top.className='account-card-heading';
      const select=document.createElement('input');select.type='checkbox';select.value=String(account.id);select.dataset.accountSelect='true';select.setAttribute('aria-label',`Select ${account.username}`);
      const heading=document.createElement('h4');heading.textContent=`${account.username} · ${account.role} · ${account.active?'Active':'Blocked'}`;
      top.append(select,heading);card.append(top);
      const form=document.createElement('form');form.className='account-form account-edit-form';
      const username=document.createElement('input');username.value=account.username;username.minLength=3;username.maxLength=80;username.pattern='[A-Za-z0-9][A-Za-z0-9._@-]*';username.required=true;
      form.append(makeField('Account ID',username));
      const role=document.createElement('select');for(const [value,label] of [['admin','Admin'],['member','Member']]){const option=document.createElement('option');option.value=value;option.textContent=label;role.append(option);}role.value=account.role;
      form.append(makeField('Role',role));
      const permissionSet=document.createElement('fieldset'),legend=document.createElement('legend'),permissions=document.createElement('div');legend.textContent='Permissions';permissions.className='permission-grid';permissionSet.append(legend,permissions);form.append(permissionSet);
      renderPermissions(permissions,account.role,account.permissions||[]);role.addEventListener('change',()=>renderPermissions(permissions,role.value,permissionOptions[role.value].default));
      const localError=document.createElement('p');localError.className='error';localError.setAttribute('role','alert');
      const actions=document.createElement('div');actions.className='account-actions';
      actions.append(makeButton('Save access changes','',async()=>{setStatus(localError,'');try{const updated=await req(`/api/super-admin/accounts/${account.id}`,{method:'PATCH',headers:writeHeaders(),body:JSON.stringify({username:username.value,role:role.value,permissions:selectedPermissions(permissions)})});await refresh();if(updated.mfa_setup)window.alert(`Admin MFA enrollment secret (shown once):\n${updated.mfa_setup.secret}`);window.showToast?.('Access changes saved.');}catch(problem){setStatus(localError,problem.message,true);}}));
      actions.append(makeButton(account.active?'Block account':'Unblock account','secondary',async()=>{setStatus(localError,'');try{await req(`/api/super-admin/accounts/${account.id}`,{method:'PATCH',headers:writeHeaders(),body:JSON.stringify({active:!account.active})});await refresh();window.showToast?.(account.active?'Account blocked; sessions revoked.':'Account unblocked.');}catch(problem){setStatus(localError,problem.message,true);}}));
      actions.append(makeButton('Delete account','secondary',async()=>{if(!window.confirm(`Move ${account.username} and their drafts to the Recycle Bin?`))return;try{await req(`/api/super-admin/accounts/${account.id}`,{method:'DELETE',headers:writeHeaders()});await refresh();window.showToast?.('Account and drafts moved to Recycle Bin.');}catch(problem){setStatus(localError,problem.message,true);}}));
      if(account.role==='admin')actions.append(makeButton('Reset MFA setup','secondary',async()=>{if(!window.confirm(`Issue a new MFA enrollment secret for ${account.username}?`))return;try{const result=await req(`/api/super-admin/accounts/${account.id}/reset-mfa`,{method:'POST',headers:writeHeaders()});window.alert(`Admin MFA enrollment secret (shown once):\n${result.mfa_setup.secret}`);await refresh();}catch(problem){setStatus(localError,problem.message,true);}}));
      if(account.role==='admin'&&account.active)actions.append(makeButton('View as Admin','secondary',async()=>{try{await req(`/api/super-admin/impersonate/${account.id}`,{method:'POST',headers:writeHeaders()});location.href='index.html';}catch(problem){setStatus(localError,problem.message,true);}}));
      form.append(actions,localError);
      const passwordDetails=document.createElement('details');passwordDetails.className='password-reset';const summary=document.createElement('summary');summary.textContent='Set a new password';passwordDetails.append(summary);
      const passwordForm=document.createElement('form');passwordForm.className='account-form';const password=document.createElement('input');password.type='password';password.minLength=14;password.maxLength=256;password.autocomplete='new-password';password.required=true;
      const passwordError=document.createElement('p');passwordError.className='error';passwordError.setAttribute('role','alert');const reset=document.createElement('button');reset.textContent='Save password';
      passwordForm.append(makeField('New permanent password',password),reset,passwordError);passwordForm.addEventListener('submit',async event=>{event.preventDefault();try{await req(`/api/super-admin/accounts/${account.id}/reset-password`,{method:'POST',headers:writeHeaders(),body:JSON.stringify({password:password.value})});passwordForm.reset();setStatus(passwordError,'Password updated. All sessions were revoked.');}catch(problem){setStatus(passwordError,problem.message,true);}});
      passwordDetails.append(passwordForm);card.append(passwordDetails,form);
      const created=document.createElement('p');created.className='muted';created.textContent=`Created ${new Date(account.created_at).toLocaleString()} · MFA ${account.role==='admin'?(account.mfa_enabled?'enabled':'not enrolled'):'not required'}`;card.append(created);
      return card;
    }
  }

  window.AdminUsers={render};
})();