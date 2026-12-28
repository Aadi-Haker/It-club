(() => {
  const requestForm=document.querySelector('#resetRequestForm');
  const redeemForm=document.querySelector('#resetRedeemForm');
  const status=document.querySelector('#resetStatus');
  let token=new URLSearchParams(location.hash.slice(1)).get('token')||'';
  if(token){
    history.replaceState(null,'',location.pathname);
    redeemForm.hidden=false;
  }else requestForm.hidden=false;

  async function submit(path,payload,form,successMessage){
    const button=form.querySelector('button[type="submit"]');
    button.disabled=true;
    status.textContent='Working…';
    try{
      const response=await fetch(path,{method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(result.detail||'The request could not be completed.');
      status.textContent=successMessage;
      return true;
    }catch(error){
      status.textContent=error.message||'The request could not be completed. Please try again.';
      return false;
    }finally{button.disabled=false;}
  }

  requestForm.addEventListener('submit',async event=>{
    event.preventDefault();
    const email=requestForm.elements.namedItem('email').value;
    await submit('/api/public/password-reset/request',{email},requestForm,
      'If an eligible account exists, password-reset instructions will be sent.');
  });
  redeemForm.addEventListener('submit',async event=>{
    event.preventDefault();
    const password=redeemForm.elements.namedItem('password').value;
    if(password!==redeemForm.elements.namedItem('confirm_password').value){
      status.textContent='The passwords do not match.';
      return;
    }
    if(!token){status.textContent='This reset link is invalid or expired. Request a new link.';return;}
    const redeemed=await submit('/api/public/password-reset/redeem',{token,password},redeemForm,
      'Password updated. You can now sign in.');
    if(redeemed){token='';redeemForm.reset();redeemForm.hidden=true;}
  });
})();