(() => {
  const writeHeaders=()=>({'X-CSRF-Token':csrf()});
  async function render(container){
    const permissions=new Set(window.adminPrincipal?.permissions||[]),canUpload=window.adminPrincipal?.is_super_admin||permissions.has('media:upload'),canDelete=window.adminPrincipal?.is_super_admin||permissions.has('media:delete');
    container.innerHTML=`<section class="panel"><div class="section-heading"><div><span class="eyebrow">ASSET LIBRARY</span><h3>Media Library</h3></div><span class="status-pill">PNG · JPEG · WebP · 5 MB max</span></div>${canUpload?'<form id="mediaUploadForm" class="toolbar media-upload"><label>Upload media<input name="file" type="file" accept="image/png,image/jpeg,image/webp" required></label><button type="submit">Upload asset</button></form>':'<p class="muted">Upload access has not been granted.</p>'}<p id="mediaStatus" role="status" aria-live="polite"></p><div id="mediaList" class="media-grid" aria-live="polite" aria-busy="false"></div></section>`;
    const list=container.querySelector('#mediaList'),status=container.querySelector('#mediaStatus'),form=container.querySelector('#mediaUploadForm');
    let uploadKey='';
    form?.elements.namedItem('file').addEventListener('change',()=>{uploadKey=newIdempotencyKey();});
    form?.addEventListener('submit',async event=>{
      event.preventDefault();const file=form.elements.namedItem('file').files[0];if(!file)return;
      const data=new FormData();data.append('file',file,file.name);const button=form.querySelector('button[type="submit"]');
      if(!uploadKey)uploadKey=newIdempotencyKey();button.disabled=true;status.textContent='Uploading…';
      try{await req('/api/admin/media',{method:'POST',headers:{...writeHeaders(),'Idempotency-Key':uploadKey},body:data});uploadKey='';form.reset();status.textContent='Asset uploaded.';await refresh();}
      catch(error){status.textContent=error.message;status.className='error';}
      finally{button.disabled=false;}
    });
    await refresh();
    async function refresh(){list.replaceChildren();list.setAttribute('aria-busy','true');try{const items=await req('/api/admin/media');if(!items.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='No media assets uploaded yet.';list.append(empty);return;}for(const item of items){const card=document.createElement('article');card.className='media-card';const image=document.createElement('img');image.src=item.url;image.alt='';image.loading='lazy';const name=document.createElement('code');name.textContent=item.filename;const copy=document.createElement('button');copy.type='button';copy.className='secondary';copy.textContent='Copy public path';copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(`/api/public/media/${item.filename}`);status.textContent='Public media path copied.';}catch{status.textContent=`Public path: /api/public/media/${item.filename}`;}});card.append(image,name,copy);if(canDelete){const remove=document.createElement('button');remove.type='button';remove.className='secondary';remove.textContent='Move to Recycle Bin';remove.addEventListener('click',async()=>{if(!window.confirm(`Move ${item.filename} to the Recycle Bin?`))return;try{await req(`/api/admin/media/${item.filename}`,{method:'DELETE',headers:writeHeaders()});status.textContent='Media moved to Recycle Bin.';await refresh();}catch(error){status.textContent=error.message;status.className='error';}});card.append(remove);}list.append(card);}}catch(error){status.textContent=error.message;status.className='error';}finally{list.setAttribute('aria-busy','false');}}
  }
  window.AdminMedia={render};
})();