(() => {
  const writeHeaders=()=>({'X-CSRF-Token':csrf()});
  async function render(container){
    container.innerHTML=`<section class="panel"><div class="section-heading"><div><span class="eyebrow">RECOVERY VAULT</span><h3>Recycle Bin</h3></div><span class="status-pill">Soft deleted · recoverable</span></div>
      <p class="muted">Deleted records, content, media, drafts, and accounts are hidden from the public and retained with the acting user and time.</p>
      <div class="toolbar account-filters"><label>Search deleted items<input id="recycleSearch" type="search" maxlength="120" placeholder="Name or type"></label><button id="refreshRecycle" class="secondary" type="button">Refresh</button></div>
      <div id="recycleList" class="recycle-list" aria-live="polite" aria-busy="false"></div>
      <section class="recycle-empty-control"><h4>Empty Recycle Bin</h4><p>This permanently deletes all items. This action is only available to Super Admins and cannot be undone.</p><label>Type <code>EMPTY RECYCLE BIN</code> to confirm<input id="emptyRecycleConfirmation" autocomplete="off" maxlength="32"></label><button id="emptyRecycleBin" class="danger-button" type="button" disabled>Empty Recycle Bin forever</button><p id="recycleStatus" role="status" aria-live="polite"></p></section></section>`;
    const list=container.querySelector('#recycleList'),search=container.querySelector('#recycleSearch'),status=container.querySelector('#recycleStatus'),confirmField=container.querySelector('#emptyRecycleConfirmation'),emptyButton=container.querySelector('#emptyRecycleBin');
    let timer=0;search.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(refresh,220);});container.querySelector('#refreshRecycle').addEventListener('click',refresh);
    confirmField.addEventListener('input',()=>{emptyButton.disabled=confirmField.value!=='EMPTY RECYCLE BIN';});
    emptyButton.addEventListener('click',async()=>{
      if(confirmField.value!=='EMPTY RECYCLE BIN'||!window.confirm('Permanently delete every item in the Recycle Bin?'))return;
      emptyButton.disabled=true;status.textContent='Emptying…';
      try{const result=await req('/api/super-admin/recycle-bin/empty',{method:'POST',headers:writeHeaders(),body:JSON.stringify({confirmation:confirmField.value})});confirmField.value='';status.textContent=`${result.emptied} item(s) permanently removed.`;await refresh();}
      catch(error){status.textContent=error.message;status.className='error';emptyButton.disabled=confirmField.value!=='EMPTY RECYCLE BIN';}
    });
    await refresh();
    async function refresh(){
      list.setAttribute('aria-busy','true');list.replaceChildren();status.textContent='';
      try{const params=new URLSearchParams();if(search.value.trim())params.set('search',search.value.trim());const items=await req(`/api/super-admin/recycle-bin?${params}`);
        if(!items.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='The Recycle Bin is empty.';list.append(empty);return;}
        for(const item of items){const card=document.createElement('article');card.className='recycle-card';const summary=document.createElement('div');const title=document.createElement('strong');title.textContent=item.label||item.type;const detail=document.createElement('p');detail.textContent=`${item.type} · #${item.reference} · deleted by ${item.deleted_by} · ${new Date(item.deleted_at).toLocaleString()}`;summary.append(title,detail);const actions=document.createElement('div');actions.className='account-actions';
          const restore=document.createElement('button');restore.type='button';restore.textContent='Restore';restore.addEventListener('click',async()=>{restore.disabled=true;try{await req(`/api/super-admin/recycle-bin/${item.id}/restore`,{method:'POST',headers:writeHeaders()});window.showToast?.('Item restored.');await refresh();}catch(error){status.textContent=error.message;status.className='error';restore.disabled=false;}});
          const forever=document.createElement('button');forever.type='button';forever.className='danger-button';forever.textContent='Delete forever';forever.addEventListener('click',async()=>{if(!window.confirm(`Permanently delete ${item.label||item.type}?`))return;try{await req(`/api/super-admin/recycle-bin/${item.id}`,{method:'DELETE',headers:writeHeaders()});window.showToast?.('Item permanently deleted.');await refresh();}catch(error){status.textContent=error.message;status.className='error';}});
          actions.append(restore,forever);card.append(summary,actions);list.append(card);
        }
      }catch(error){status.textContent=error.message;status.className='error';}
      finally{list.setAttribute('aria-busy','false');}
    }
  }
  window.AdminRecycle={render};
})();