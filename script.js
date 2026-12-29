// IT Club website interactions. Official records are submitted to the backend API;
// browser storage is used only for the visual theme preference.
const sharedFooterScript=document.createElement('script');sharedFooterScript.src=new URL('footer.js?v=privacy-footer-v1',document.currentScript?.src||location.href).href;sharedFooterScript.async=false;document.head.append(sharedFooterScript);
if(new URLSearchParams(location.search).get('admin-preview')==='1'&&window.parent!==window){const previewBridgeScript=document.createElement('script');previewBridgeScript.src=new URL('admin-preview-bridge.js',document.currentScript?.src||location.href).href;document.head.append(previewBridgeScript);}
const localApiPort=['3000','8080'].includes(location.port)?'18001':(location.port||'18001');
const localApiBase=['localhost','127.0.0.1'].includes(location.hostname)?`${location.protocol}//${location.hostname}:${localApiPort}`:'';
const configuredApiBase=typeof window.ITCLUB_API_BASE==='string'?window.ITCLUB_API_BASE:localApiBase;
const API_BASE = configuredApiBase.replace(/\/+$/, '');
const publicPrefetchPaths=new Set(['/','/index.html','/community.html','/events.html','/gallery.html','/join.html','/privacy.html','/programs.html','/results.html','/team.html']);
const prefetchedPublicPages=new Set(),prefetchTimers=new WeakMap();
function prefetchPublicPage(candidate){
 if(navigator.connection?.saveData||['slow-2g','2g'].includes(navigator.connection?.effectiveType)||document.visibilityState!=='visible')return;
 const href=candidate instanceof HTMLAnchorElement?candidate.href:candidate?.dataset?.href;
 if(!href||candidate.hasAttribute?.('download')||candidate.target&&candidate.target!=='_self'||candidate.relList?.contains('external'))return;
 let target;try{target=new URL(href,location.href);}catch{return;}
 if(target.origin!==location.origin||target.search||!publicPrefetchPaths.has(target.pathname.toLowerCase()))return;
 const currentPath=location.pathname.toLowerCase()==='/'?'/index.html':location.pathname.toLowerCase();
 const targetPath=target.pathname.toLowerCase()==='/'?'/index.html':target.pathname.toLowerCase();
 if(targetPath===currentPath)return;
 target.hash='';
 if(prefetchedPublicPages.has(target.href))return;
 prefetchedPublicPages.add(target.href);
 const hint=document.createElement('link');hint.rel='prefetch';hint.href=target.href;document.head.append(hint);
}
document.addEventListener('pointerover',event=>{
 if(event.pointerType==='touch'||!(event.target instanceof Element))return;
 const candidate=event.target.closest('a[href], [data-href]');
 if(!candidate||candidate.contains(event.relatedTarget))return;
 prefetchTimers.set(candidate,window.setTimeout(()=>prefetchPublicPage(candidate),100));
});
document.addEventListener('pointerout',event=>{
 if(!(event.target instanceof Element))return;
 const candidate=event.target.closest('a[href], [data-href]');
 if(!candidate||candidate.contains(event.relatedTarget))return;
 window.clearTimeout(prefetchTimers.get(candidate));prefetchTimers.delete(candidate);
});
document.addEventListener('focusin',event=>{
 if(event.target instanceof Element){const candidate=event.target.closest('a[href], [data-href]');if(candidate)prefetchPublicPage(candidate);}
});
document.addEventListener('visibilitychange',()=>document.body?.classList.toggle('page-hidden',document.hidden));
const ghostTerminalTrigger=document.querySelector('.terminal-trigger'),ghostTerminalRoot=document.getElementById('ghostTerminal');
if(ghostTerminalTrigger&&ghostTerminalRoot){
 let ghostTerminalReady=false,ghostTerminalPromise=null,ghostActivationPending=false;
 function loadGhostTerminal(){
  if(ghostTerminalReady)return Promise.resolve();
  if(ghostTerminalPromise)return ghostTerminalPromise;
  ghostTerminalPromise=new Promise((resolve,reject)=>{
   const script=document.createElement('script');script.src=new URL('/ghost-terminal.js?v=browser-simulation-v1',location.origin).href;script.async=true;
   script.addEventListener('load',()=>{ghostTerminalReady=true;resolve();},{once:true});
   script.addEventListener('error',()=>reject(new Error('The terminal interface could not be loaded.')),{once:true});
   document.head.append(script);
  }).catch(error=>{ghostTerminalPromise=null;throw error;});
  return ghostTerminalPromise;
 }
 const warmGhostTerminal=()=>{void loadGhostTerminal().catch(()=>{});};
 ghostTerminalTrigger.addEventListener('pointerenter',warmGhostTerminal,{once:true});
 ghostTerminalTrigger.addEventListener('focus',warmGhostTerminal,{once:true});
 ghostTerminalTrigger.addEventListener('click',event=>{
  if(ghostTerminalReady)return;
  event.preventDefault();if(ghostActivationPending)return;
  ghostActivationPending=true;
  void loadGhostTerminal().then(()=>ghostTerminalTrigger.click()).catch(()=>showToast('The terminal interface could not be loaded. Please try again.')).finally(()=>{ghostActivationPending=false;});
 });
}
if('IntersectionObserver' in window){
 const selectionCards=new Set(),selectionInViewport=new WeakMap();
 const selectionObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{
  selectionInViewport.set(entry.target,entry.isIntersecting);
  entry.target.classList.toggle('animation-paused',document.hidden||!entry.isIntersecting);
 }));
 const observeSelectionCards=node=>{
  if(!(node instanceof Element))return;
  const cards=[...(node.matches('.selection-result-card')?[node]:[]),...node.querySelectorAll('.selection-result-card')];
  cards.forEach(card=>{if(selectionCards.has(card))return;selectionCards.add(card);selectionObserver.observe(card);});
 };
 const unobserveSelectionCards=node=>{
  if(!(node instanceof Element))return;
  const cards=[...(node.matches('.selection-result-card')?[node]:[]),...node.querySelectorAll('.selection-result-card')];
  cards.forEach(card=>{selectionObserver.unobserve(card);selectionCards.delete(card);selectionInViewport.delete(card);});
 };
 document.querySelectorAll('.selection-result-card').forEach(observeSelectionCards);
 new MutationObserver(records=>records.forEach(record=>{
  record.addedNodes.forEach(observeSelectionCards);record.removedNodes.forEach(unobserveSelectionCards);
 })).observe(document.body,{childList:true,subtree:true});
 document.addEventListener('visibilitychange',()=>selectionCards.forEach(card=>card.classList.toggle('animation-paused',document.hidden||!selectionInViewport.get(card))));
}
document.querySelectorAll('img[src="assets/logo.jpeg"],img[src="/assets/logo.jpeg"]').forEach(image=>{image.src='assets/logo.png';});
const mobileToggle=document.getElementById('mobileToggle'),navLinks=document.getElementById('navLinks');
if(navLinks){
 const currentPage=location.pathname.split('/').pop()||'index.html';
 navLinks.querySelectorAll('a[href]').forEach(link=>{if(link.getAttribute('href')?.toLowerCase()==='projects.html'||link.textContent.trim().toLowerCase()==='projects')link.closest('li')?.remove();});
 if(!navLinks.querySelector('a[href="index.html#about"],a[href="/index.html#about"]')){
  const item=document.createElement('li'),link=document.createElement('a'),home=navLinks.querySelector('a[href="index.html"],a[href="/index.html"]')?.closest('li');
  link.href='index.html#about';link.textContent='About Us';item.append(link);if(home)home.after(item);else navLinks.prepend(item);
 }
 if(!navLinks.querySelector('a[href="results.html"],a[href="/results.html"]')){
  const item=document.createElement('li'),link=document.createElement('a');link.href='results.html';link.textContent='Results';
  if(currentPage==='results.html'){link.classList.add('active');link.setAttribute('aria-current','page');}item.append(link);navLinks.append(item);
 }
 if(!navLinks.querySelector('a[href="gallery.html"],a[href="/gallery.html"]')){
  const item=document.createElement('li'),link=document.createElement('a');link.href='gallery.html';link.textContent='Gallery';
  if(currentPage==='gallery.html'){link.classList.add('active');link.setAttribute('aria-current','page');}item.append(link);navLinks.append(item);
 }
 const teamLink=navLinks.querySelector('a[href="team.html"],a[href="/team.html"]');if(teamLink)teamLink.textContent='Our Team';
}
const joinCta=document.querySelector('.nav-actions a[href="join.html"],.nav-actions a[href="/join.html"]');if(joinCta)joinCta.textContent='Join Club';
const navLinkLabels={home:'Home',about:'About Us',events:'Events','code-lab':'Code Lab',team:'Our Team',results:'Results',gallery:'Gallery'};
const navScrambleTimers=new WeakMap();
function navThemeKey(link){
 const target=new URL(link.getAttribute('href')||'',location.href),page=target.pathname.replace(/\/+$/,'').split('/').pop()?.toLowerCase();
 if(page==='index.html'&&target.hash==='#about')return 'about';
 return ({'index.html':'home','events.html':'events','programs.html':'code-lab','team.html':'team','results.html':'results','gallery.html':'gallery'})[page]||null;
}
function measureNavLinkWidth(link){
 const baseWidth=Number(link.dataset.navBaseWidth)||link.getBoundingClientRect().width,probe=document.createElement('span');
 probe.style.cssText='position:fixed;left:-10000px;top:0;visibility:hidden;white-space:pre;font:500 .74rem "JetBrains Mono",ui-monospace,monospace;';
 probe.textContent=`> ${link.dataset.navLabel}_`;document.body.append(probe);
 link.dataset.navReservedWidth=String(Math.ceil(Math.max(baseWidth,probe.getBoundingClientRect().width+28)));probe.remove();
}
function setNavLinkWidths(){
 if(!navLinks)return;
 const compact=window.matchMedia('(max-width: 720px)').matches;
 navLinks.querySelectorAll('a[data-nav-theme]').forEach(link=>link.style.setProperty('--nav-link-width',compact?'100%':`${link.dataset.navReservedWidth}px`));
}
function styleNavLinks(){
 if(!navLinks)return;
 navLinks.querySelectorAll('a[href]').forEach(link=>{
  if(link.dataset.navTheme)return;
  const key=navThemeKey(link);if(!key)return;
  const label=navLinkLabels[key],baseWidth=link.getBoundingClientRect().width;
  link.dataset.navTheme=key;link.dataset.navLabel=label;link.dataset.navBaseWidth=String(baseWidth);link.setAttribute('aria-label',label);
  const prompt=document.createElement('span'),text=document.createElement('span'),cursor=document.createElement('span'),scanline=document.createElement('span');
  prompt.className='nav-prompt';prompt.setAttribute('aria-hidden','true');prompt.textContent='> ';
  text.className='nav-label';text.setAttribute('aria-hidden','true');text.textContent=label;
  cursor.className='nav-cursor';cursor.setAttribute('aria-hidden','true');cursor.textContent='_';
  scanline.className='nav-scanline';scanline.setAttribute('aria-hidden','true');link.replaceChildren(prompt,text,cursor,scanline);
  measureNavLinkWidth(link);
 });
 setNavLinkWidths();
}
function scrambleNavLabel(link){
 if(!window.matchMedia('(hover: hover) and (pointer: fine)').matches||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const label=link.querySelector('.nav-label'),realText=link.dataset.navLabel;if(!label||!realText)return;
 const existingTimer=navScrambleTimers.get(link);if(existingTimer)clearInterval(existingTimer);
 const alphabet='01∆<>[]{}#$%';let frame=0;link.classList.add('is-decoding');
 const timer=setInterval(()=>{
  frame++;
  if(frame>=8){clearInterval(timer);navScrambleTimers.delete(link);label.textContent=realText;link.classList.remove('is-decoding');return;}
  label.textContent=[...realText].map((character,index)=>character===' '?' ':alphabet[(frame*5+index*3)%alphabet.length]).join('');
 },32);
 navScrambleTimers.set(link,timer);
}
styleNavLinks();
const activeNavLink=()=>navLinks?.querySelector('a.active')||null;
let navPillTarget=null;
function updateNavPill(link=activeNavLink(),forceAccent=false){
 if(!navLinks)return;
 if(!link||!navLinks.contains(link)){
  navPillTarget=null;navLinks.removeAttribute('data-pill-visible');navLinks.removeAttribute('data-pill-accent');navLinks.style.removeProperty('--nav-pill-color');return;
 }
 const linkRect=link.getBoundingClientRect(),linksRect=navLinks.getBoundingClientRect();
 navPillTarget=link;
 const accented=forceAccent||link.matches(':hover, :focus-visible, :active');
 const pillColor=accented?getComputedStyle(link).getPropertyValue('--nav-color').trim():getComputedStyle(link).color;
 navLinks.style.setProperty('--nav-pill-color',pillColor);
 if(accented)navLinks.setAttribute('data-pill-accent','true');else navLinks.removeAttribute('data-pill-accent');
 navLinks.style.setProperty('--nav-pill-x',`${linkRect.left-linksRect.left}px`);
 navLinks.style.setProperty('--nav-pill-y',`${linkRect.top-linksRect.top}px`);
 navLinks.style.setProperty('--nav-pill-height',`${linkRect.height}px`);
 navLinks.style.setProperty('--nav-pill-scale',String(linkRect.width/Math.max(navLinks.clientWidth,1)));
 navLinks.setAttribute('data-pill-visible','true');
}
function restoreNavPill(){
 const focused=document.activeElement instanceof Element?document.activeElement.closest('.nav-links a:focus-visible'):null;
 updateNavPill(focused&&navLinks?.contains(focused)?focused:activeNavLink());
}
if(navLinks){
 let pressedTouchNavLink=null;
 const setNavOrder=()=>[...navLinks.children].forEach((item,index)=>item.style.setProperty('--nav-index',index));
 setNavOrder();new MutationObserver(()=>{setNavOrder();styleNavLinks();}).observe(navLinks,{childList:true});
 if(window.matchMedia('(hover: hover) and (pointer: fine)').matches){
  navLinks.addEventListener('pointerover',event=>{
   if(event.pointerType==='touch')return;
   const link=event.target instanceof Element?event.target.closest('a'):null;
   if(link&&navLinks.contains(link)){updateNavPill(link);if(!(event.relatedTarget instanceof Node&&link.contains(event.relatedTarget)))scrambleNavLabel(link);}
  });
  navLinks.addEventListener('pointerleave',restoreNavPill);
 }
 navLinks.addEventListener('focusin',event=>{
  const link=event.target instanceof Element?event.target.closest('a'):null;
  if(link&&navLinks.contains(link)){if(link.matches(':focus-visible')){updateNavPill(link);scrambleNavLabel(link);}else restoreNavPill();}
 });
 navLinks.addEventListener('focusout',()=>requestAnimationFrame(restoreNavPill));
 navLinks.addEventListener('pointerdown',event=>{
  if(event.pointerType!=='touch')return;
  const link=event.target instanceof Element?event.target.closest('a'):null;
  if(link&&navLinks.contains(link)){pressedTouchNavLink=link;updateNavPill(link,true);}
 });
 const restorePressedTouchNavLink=()=>{if(!pressedTouchNavLink)return;pressedTouchNavLink=null;restoreNavPill();};
 document.addEventListener('pointerup',restorePressedTouchNavLink);
 document.addEventListener('pointercancel',restorePressedTouchNavLink);
 updateNavPill();
 window.addEventListener('resize',()=>{setNavLinkWidths();updateNavPill(navPillTarget||activeNavLink());},{passive:true});
 document.fonts?.ready.then(()=>{navLinks.querySelectorAll('a[data-nav-theme]').forEach(measureNavLinkWidth);setNavLinkWidths();updateNavPill(navPillTarget||activeNavLink());});
}
if(mobileToggle&&navLinks){
 mobileToggle.setAttribute('aria-expanded','false');
 mobileToggle.addEventListener('click',()=>{const open=navLinks.classList.toggle('open');mobileToggle.setAttribute('aria-expanded',String(open));});
}
const navbarWrapper=document.querySelector('.navbar-wrapper');let lastScrollY=window.scrollY;
if(navbarWrapper){
 navbarWrapper.classList.add('navbar-entering');
 window.addEventListener('scroll',()=>{
  const y=window.scrollY;
  navbarWrapper.classList.toggle('nav-scrolled',y>10);
  if(y<=10||y<lastScrollY)navbarWrapper.classList.remove('nav-hidden');else if(y>lastScrollY)navbarWrapper.classList.add('nav-hidden');
  lastScrollY=y;
 },{passive:true});
}
const themeToggle=document.getElementById('themeToggle');
if(localStorage.getItem('it-club-theme')==='light')document.documentElement.setAttribute('data-theme','light');
if(themeToggle)themeToggle.addEventListener('click',()=>{const light=document.documentElement.getAttribute('data-theme')==='light';if(light){document.documentElement.removeAttribute('data-theme');localStorage.setItem('it-club-theme','dark');showToast('Dark theme enabled');}else{document.documentElement.setAttribute('data-theme','light');localStorage.setItem('it-club-theme','light');showToast('Light theme enabled');}restoreNavPill();});
function showTeamPhotoFallback(image){image.hidden=true;image.closest('.team-photo-wrap')?.querySelector('.team-avatar')?.classList.add('fallback-visible');}
document.querySelectorAll('.team-photo').forEach(image=>{image.addEventListener('error',()=>showTeamPhotoFallback(image),{once:true});if(image.complete&&image.naturalWidth===0)showTeamPhotoFallback(image);});
const toast=document.getElementById('toast');function showToast(msg){if(!toast)return;toast.textContent=msg;toast.classList.add('show');setTimeout(()=>toast.classList.remove('show'),3500);}
function showSubmissionError(target,error){if(!target){showToast(error?.message||'Submission failed. Please try again.');return;}target.textContent=error?.message||'Submission failed. Please try again.';target.hidden=false;}
function showReferenceSuccess(panel,message,reference){if(!panel||typeof reference!=='string'||!reference)return false;panel.replaceChildren();panel.dataset.result='success';const heading=document.createElement('h3');heading.textContent='Submission received';const description=document.createElement('p');description.textContent=message;const row=document.createElement('div');row.className='reference-copy-row';const label=document.createElement('span');label.textContent='Reference';const value=document.createElement('code');value.className='reference-copy-value';value.textContent=reference;const button=document.createElement('button');button.type='button';button.className='btn btn-dark btn-sm';button.textContent='Copy reference';const copyStatus=document.createElement('p');copyStatus.className='reference-copy-status';copyStatus.setAttribute('aria-live','polite');button.addEventListener('click',async()=>{try{if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(reference);else throw new Error('Clipboard access is unavailable');copyStatus.textContent='Reference copied.';}catch{const fallback=document.createElement('textarea');fallback.value=reference;fallback.setAttribute('readonly','');fallback.style.position='fixed';fallback.style.opacity='0';document.body.append(fallback);fallback.select();let copied=false;try{copied=Boolean(document.execCommand?.('copy'));}finally{fallback.remove();}copyStatus.textContent=copied?'Reference copied.':'Copy failed. Select and copy the reference manually.';}});row.append(label,value,button);const warning=document.createElement('p');warning.className='reference-save-warning';warning.textContent='Save this reference for your records. You may need it for follow-up, and it will not be shown again after you leave this page.';panel.append(heading,description,row,warning,copyStatus);panel.hidden=false;panel.focus({preventScroll:true});panel.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'center'});return true;}
const publicCreateKeys=new WeakMap();
function newPublicIdempotencyKey(){if(window.crypto?.randomUUID)return window.crypto.randomUUID();if(window.crypto?.getRandomValues){const bytes=new Uint8Array(24);window.crypto.getRandomValues(bytes);return Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');}throw new Error('Secure request keys are unavailable in this browser.');}
async function apiPost(path,body,idempotencyKey=''){const headers={'Content-Type':'application/json'};if(idempotencyKey)headers['Idempotency-Key']=idempotencyKey;const r=await fetch(API_BASE+path,{method:'POST',headers,body:JSON.stringify(body),credentials:'include',cache:'no-store'});const data=await r.json().catch(()=>({detail:'Unexpected server response'}));if(!r.ok)throw new Error(data.detail||'Submission failed');return data;}
async function publicCreatePost(form,path,body){const serialized=JSON.stringify(body);let state=publicCreateKeys.get(form);if(!state||state.body!==serialized){state={body:serialized,key:newPublicIdempotencyKey()};publicCreateKeys.set(form,state);}return apiPost(path,body,state.key);}
function formValues(form){return Object.fromEntries(new FormData(form).entries());}
const eventTabs=document.querySelectorAll('.tab-btn[data-tab]'),eventsGrid=document.getElementById('eventsGrid'),eventsEmpty=document.getElementById('eventsEmpty');
let activeEventTab=document.querySelector('.tab-btn[data-tab].active')?.dataset.tab||'upcoming';
function applyEventTab(){eventsGrid?.querySelectorAll('.event-card:not(.event-skeleton)').forEach(card=>card.classList.toggle('hidden',card.dataset.category!==activeEventTab));}
eventTabs.forEach(btn=>btn.addEventListener('click',()=>{eventTabs.forEach(tab=>{const active=tab===btn;tab.classList.toggle('active',active);tab.setAttribute('aria-pressed',String(active));});activeEventTab=btn.dataset.tab||'upcoming';applyEventTab();}));
let publicEventsRequest=null;
async function getPublicEvents(){if(!publicEventsRequest)publicEventsRequest=(async()=>{const r=await fetch(API_BASE+'/api/public/events?limit=50',{headers:{Accept:'application/json'},credentials:'omit'});if(!r.ok)throw new Error('Events are unavailable.');const events=await r.json();if(!Array.isArray(events))throw new Error('Unexpected events response.');return events.filter(event=>event&&typeof event.id==='string'&&event.id&&typeof event.title==='string'&&event.title.trim());})();try{return await publicEventsRequest;}catch(error){publicEventsRequest=null;throw error;}}
function makeEventCard(event){
 const category=event.status==='completed'?'past':'upcoming',article=document.createElement('article');article.className='event-card';article.dataset.category=category;article.dataset.eventId=event.id;article.dataset.order=String(Number.isInteger(event.order)?event.order:0);
 const meta=document.createElement('div');meta.className='event-meta';const tag=document.createElement('span');tag.className='pill-tag'+(category==='past'?' muted':'');tag.textContent=category==='past'?'Completed':'Upcoming';meta.append(tag);
 if(typeof event.date==='string'&&event.date){const date=document.createElement('span');date.className='mono';date.textContent=event.date;meta.append(date);}
 article.append(meta);const imageUrl=safeCmsImage(event.image);if(imageUrl){const image=document.createElement('img');image.className='event-card-image';image.src=imageUrl;image.alt='';image.loading='lazy';image.decoding='async';article.append(image);}const title=document.createElement('h3');title.textContent=event.title;article.append(title);
 if(typeof event.description==='string'&&event.description){const description=document.createElement('p');description.textContent=event.description;article.append(description);}
 const footer=document.createElement('div');footer.className='event-footer';
 if(typeof event.location==='string'&&event.location){const location=document.createElement('span');location.className='mono';location.textContent=event.location;footer.append(location);}
 if(category==='past'||event.registration_open===false){const status=document.createElement('span');status.className='status-text';status.textContent=category==='past'?'Archived':'Registration closed';footer.append(status);}
 else{const register=document.createElement('button');register.type='button';register.className='btn btn-gradient btn-sm';register.dataset.registerEvent=event.id;register.dataset.eventTitle=event.title;register.textContent='Register Now';footer.append(register);}
 article.append(footer);return article;
}
function makeEventSkeleton(){const article=document.createElement('article');article.className='event-card event-skeleton';article.setAttribute('aria-hidden','true');[['skeleton-line-short',''],['skeleton-line-title',''],['',''],['skeleton-line-wide','']].forEach(([size])=>{const line=document.createElement('span');line.className=`skeleton-pulse skeleton-line ${size}`.trim();article.append(line);});return article;}
async function loadEventCards(){if(!eventsGrid)return;eventsGrid.setAttribute('aria-busy','true');eventsGrid.replaceChildren(...Array.from({length:3},makeEventSkeleton));if(eventsEmpty)eventsEmpty.hidden=true;try{const cards=(await getPublicEvents()).map(makeEventCard),previewCards=[...eventsGrid.querySelectorAll('[data-admin-preview-record]')];eventsGrid.replaceChildren(...cards,...previewCards);eventsGrid.setAttribute('aria-busy','false');if(eventsEmpty){eventsEmpty.hidden=cards.length>0||previewCards.length>0;eventsEmpty.textContent=cards.length||previewCards.length?'':'No published events yet.';}applyEventTab();document.dispatchEvent(new CustomEvent('itclub:published-content-loaded'));}catch{eventsGrid.replaceChildren();eventsGrid.setAttribute('aria-busy','false');if(eventsEmpty){eventsEmpty.hidden=false;eventsEmpty.replaceChildren(document.createTextNode('Published events could not be loaded. '));const retry=document.createElement('button');retry.type='button';retry.className='text-button';retry.textContent='Try again';retry.addEventListener('click',()=>void loadEventCards());eventsEmpty.append(retry);}}}
if(eventsGrid)void loadEventCards();
const featuredEventTitle=document.getElementById('featuredEventTitle'),featuredEventSummary=document.getElementById('featuredEventSummary'),featuredEventDate=document.getElementById('featuredEventDate'),featuredEventRegister=document.getElementById('featuredEventRegister'),featuredEventCard=document.getElementById('featuredEventCard'),featuredEventSkeleton=document.getElementById('featuredEventSkeleton'),featuredEventRetry=document.getElementById('featuredEventRetry');
async function loadFeaturedEvent(){if(!featuredEventTitle)return;featuredEventCard?.setAttribute('aria-busy','true');if(featuredEventSkeleton)featuredEventSkeleton.hidden=false;if(featuredEventRetry)featuredEventRetry.hidden=true;if(featuredEventRegister)featuredEventRegister.hidden=true;try{const event=(await getPublicEvents()).find(item=>item.status==='published');if(!event){featuredEventTitle.textContent='No published events yet';featuredEventSummary.textContent='Check the event schedule for updates.';featuredEventDate.textContent='';return;}featuredEventTitle.textContent=event.title;featuredEventSummary.textContent=typeof event.description==='string'&&event.description?event.description:'See the event schedule for details.';featuredEventDate.textContent=typeof event.date==='string'?event.date:'';if(featuredEventRegister&&event.registration_open===true){featuredEventRegister.dataset.registerEvent=event.id;featuredEventRegister.dataset.eventTitle=event.title;featuredEventRegister.hidden=false;}}catch{featuredEventTitle.textContent='Event schedule is unavailable';featuredEventSummary.textContent='Please check the Events page for updates.';featuredEventDate.textContent='';if(featuredEventRetry)featuredEventRetry.hidden=false;}finally{featuredEventCard?.setAttribute('aria-busy','false');if(featuredEventSkeleton)featuredEventSkeleton.hidden=true;}}
featuredEventRetry?.addEventListener('click',()=>void loadFeaturedEvent());
if(featuredEventTitle)void loadFeaturedEvent();
const teamFilters=document.querySelectorAll('.tab-btn[data-team-filter]');
teamFilters.forEach(btn=>btn.addEventListener('click',()=>{teamFilters.forEach(b=>b.classList.remove('active'));btn.classList.add('active');document.querySelectorAll('#fullTeamGrid .team-card').forEach(c=>c.classList.toggle('hidden',btn.dataset.teamFilter!=='all'&&c.dataset.group!==btn.dataset.teamFilter));}));
const modal=document.getElementById('registerModal'),registerForm=document.getElementById('registerForm');
document.addEventListener('click',e=>{if(!(e.target instanceof Element))return;const b=e.target.closest('[data-register-event]');if(!b||!modal)return;const eventId=b.dataset.registerEvent,title=b.dataset.eventTitle;if(!eventId)return;document.getElementById('registerModalTitle').textContent='Register: '+(title||'Event');document.getElementById('registerEventId').value=eventId;modal.classList.add('open');modal.setAttribute('aria-hidden','false');});
document.querySelectorAll('[data-close-modal]').forEach(b=>b.addEventListener('click',()=>{modal?.classList.remove('open');modal?.setAttribute('aria-hidden','true');}));
if(modal)modal.addEventListener('click',e=>{if(e.target===modal){modal.classList.remove('open');modal.setAttribute('aria-hidden','true');}});
if(registerForm)registerForm.addEventListener('submit',async e=>{e.preventDefault();const v=formValues(registerForm),errorPanel=document.getElementById('registrationFormError'),successPanel=document.getElementById('registrationSuccess'),submitButton=registerForm.querySelector('button[type="submit"]');if(errorPanel)errorPanel.hidden=true;if(submitButton)submitButton.disabled=true;try{const result=await publicCreatePost(registerForm,'/api/public/registrations',{name:v.name,email:v.email,consent:v.consent==='true',website:v.itclub_form_check??'',data:{event_id:v.event_id,class:v.class_name,section:v.section,stream:v.stream}});if(!showReferenceSuccess(successPanel,'Your event registration was received.',result.id))throw new Error('Registration was received, but its reference could not be displayed. Contact the IT Club team.');publicCreateKeys.delete(registerForm);registerForm.reset();modal.classList.remove('open');modal.setAttribute('aria-hidden','true');}catch(err){showSubmissionError(errorPanel,err);}finally{if(submitButton)submitButton.disabled=false;}});
const joinForm=document.getElementById('joinPageForm');if(joinForm)joinForm.addEventListener('submit',async e=>{e.preventDefault();const v=formValues(joinForm),errorPanel=document.getElementById('joinFormError'),successPanel=document.getElementById('membershipSuccess'),submitButton=joinForm.querySelector('button[type="submit"]');if(errorPanel)errorPanel.hidden=true;if(submitButton)submitButton.disabled=true;try{const result=await publicCreatePost(joinForm,'/api/public/memberships',{name:v.name,email:v.email,consent:v.consent==='true',website:v.itclub_form_check??'',data:{phone:v.phone,class:v.class_name,section:v.section,stream:v.stream,interest:v.interest,portfolio:v.portfolio,motivation:v.motivation}});if(!showReferenceSuccess(successPanel,'Your membership application was received.',result.id))throw new Error('Application was received, but its reference could not be displayed. Contact the IT Club team.');publicCreateKeys.delete(joinForm);joinForm.reset();}catch(err){showSubmissionError(errorPanel,err);}finally{if(submitButton)submitButton.disabled=false;}});
const selectionForm=document.getElementById('selectionCheckForm'),selectionResultCard=document.getElementById('selectionResultCard');
if(selectionForm&&selectionResultCard){
 const selectionReference=selectionForm.elements.namedItem('reference'),resultIcon=document.getElementById('selectionResultIcon'),resultLabel=document.getElementById('selectionResultLabel'),resultTitle=document.getElementById('selectionResultTitle'),resultMessage=document.getElementById('selectionResultMessage');
 const renderSelectionResult=(result,kind=result?.result||'error')=>{
  const views={
   selected:{icon:'✓',label:'YOU’RE SELECTED',title:'Your selection result',message:result?.message||'You are selected for the IT Club. Congratulations!'},
   not_selected:{icon:'☹',label:'SELECTION UPDATE',title:'Your selection result',message:`${result?.message||'You were not selected for the IT Club at this time.'} Thank you for applying, and please keep learning and building with us.`},
   pending:{icon:'…',label:'CHECK BACK SOON',title:'Your result is not published yet',message:result?.message||'Please check back later for an update.'},
   not_found:{icon:'?',label:'NO MATCH FOUND',title:'We couldn’t find a result',message:result?.message||'Check your reference or contact the IT Club team.'},
   checking:{icon:'···',label:'CHECKING OFFICIAL RECORDS',title:'Checking your result…',message:'Please wait while we check your reference.'},
   error:{icon:'!',label:'SEARCH UNAVAILABLE',title:'We couldn’t check your result',message:result?.message||'Please try again later.'},
  };
  const view=views[kind]||views.error;
  selectionResultCard.dataset.result=kind;resultIcon.textContent=view.icon;resultLabel.textContent=view.label;resultTitle.textContent=view.title;resultMessage.textContent=view.message;selectionResultCard.hidden=false;
 };
 selectionReference.addEventListener('input',()=>{selectionResultCard.hidden=true;});
 selectionForm.addEventListener('submit',async e=>{
  e.preventDefault();
  const reference=selectionReference.value.trim();
  if(!/^(?:[A-Fa-f0-9]{12}|[A-Fa-f0-9]{32})$/.test(reference)){renderSelectionResult({message:'Enter the reference ID from your application confirmation.'},'error');selectionReference.focus();return;}
  const button=selectionForm.querySelector('button[type="submit"]'),buttonLabel=button.textContent;
  button.disabled=true;button.textContent='Checking…';renderSelectionResult(null,'checking');
  try{
   const result=await apiPost('/api/public/selection-check',{reference});
   renderSelectionResult(result);
  }catch(error){
   renderSelectionResult({message:error.message||'Your result could not be checked. Please try again later.'},'error');
  }finally{button.disabled=false;button.textContent=buttonLabel;}
 });
}
// The public team roster is read-only; filters operate on the existing roster cards.
(function(){const grid=document.getElementById('fullTeamGrid'),dropdown=document.getElementById('roleDropdown'),menu=document.getElementById('roleDropdownMenu'),btn=document.getElementById('roleDropdownBtn'),label=document.getElementById('roleDropdownLabel');if(!grid||!dropdown||!menu)return;let filter='all';
function rebuild(){const cards=[...grid.querySelectorAll('.team-card')],groups=new Map();cards.forEach(c=>{const g=c.dataset.group||'Other';groups.set(g,(groups.get(g)||0)+1);});menu.replaceChildren();const opts=[['all',`All (${cards.length})`],...Array.from(groups,([g,n])=>[g.toLowerCase(),`${g} (${n})`])];opts.forEach(([value,text])=>{const b=document.createElement('button');b.type='button';b.className='role-option'+(filter===value?' active':'');b.textContent=text;b.addEventListener('click',()=>{filter=value;apply();rebuild();dropdown.classList.remove('open');btn?.setAttribute('aria-expanded','false');});menu.append(b);});const current=opts.find(o=>o[0]===filter);if(label)label.textContent=current?current[1]:opts[0][1];}
function apply(){grid.querySelectorAll('.team-card').forEach(c=>c.classList.toggle('hidden',filter!=='all'&&(c.dataset.group||'').toLowerCase()!==filter));}
btn?.addEventListener('click',e=>{e.stopPropagation();const open=dropdown.classList.toggle('open');btn.setAttribute('aria-expanded',String(open));});document.addEventListener('click',()=>dropdown.classList.remove('open'));document.addEventListener('itclub:team-content-updated',rebuild);rebuild();})();
const contactForm=document.getElementById('contactPageForm');if(contactForm)contactForm.addEventListener('submit',async e=>{e.preventDefault();const v=formValues(contactForm),errorPanel=document.getElementById('contactFormError'),successPanel=document.getElementById('contactSuccess'),submitButton=contactForm.querySelector('button[type="submit"]');if(errorPanel)errorPanel.hidden=true;if(submitButton)submitButton.disabled=true;try{const result=await publicCreatePost(contactForm,'/api/public/contacts',{name:v.name,email:v.email,consent:v.consent==='true',website:v.itclub_form_check??'',data:{subject:v.subject,message:v.message}});if(!showReferenceSuccess(successPanel,'Your message was received.',result.id))throw new Error('Message was received, but its reference could not be displayed. Contact the IT Club team.');publicCreateKeys.delete(contactForm);contactForm.reset();}catch(err){showSubmissionError(errorPanel,err);}finally{if(submitButton)submitButton.disabled=false;}});

// Make dashboard feature cards keyboard and pointer accessible.
document.querySelectorAll('.clickable-card[data-href]').forEach(card=>{const go=()=>location.href=card.dataset.href;card.addEventListener('click',go);card.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go();}});});
// Member profile modal. Social/contact values remain blank until supplied by an authorized editor.
const memberModal=document.getElementById('memberModal'),memberContent=document.getElementById('memberModalContent');
function openMember(card){if(!memberModal||!memberContent)return;const img=card.querySelector('.team-photo'),name=card.querySelector('h3')?.textContent?.trim()||'IT club Member',role=card.querySelector('.team-role')?.textContent?.trim()||'Community Member';const src=img?.getAttribute('src');memberContent.replaceChildren();const wrap=document.createElement('div');wrap.className='member-profile';const photo=document.createElement('img');photo.alt=name;photo.src=src||'assets/logo.png';const info=document.createElement('div');const tag=document.createElement('span');tag.className='eyebrow mono';tag.textContent='MEET THE BUILDER';const h=document.createElement('h2');h.textContent=name;const r=document.createElement('p');r.className='team-role';r.textContent=role;const bio=document.createElement('p');bio.textContent='A member of the IT club community. Connect, collaborate, and build something meaningful.';const links=document.createElement('div');links.className='profile-links';['Instagram','Discord','Facebook','GitHub','Contact number'].forEach(label=>{const item=document.createElement('span');item.textContent=label+' · Not provided';links.append(item);});const hint=document.createElement('p');hint.className='profile-hint';hint.textContent='Social links and contact details can be added by the club team when verified. No personal contact information is published by default.';info.append(tag,h,r,bio,links,hint);wrap.append(photo,info);memberContent.append(wrap);memberModal.classList.add('open');memberModal.setAttribute('aria-hidden','false');}
document.querySelectorAll('.team-card').forEach(card=>{card.setAttribute('tabindex','0');card.setAttribute('role','button');card.addEventListener('click',()=>openMember(card));card.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openMember(card);}});});
document.querySelector('[data-close-member]')?.addEventListener('click',()=>{memberModal?.classList.remove('open');memberModal?.setAttribute('aria-hidden','true');});
memberModal?.addEventListener('click',e=>{if(e.target===memberModal){memberModal.classList.remove('open');memberModal.setAttribute('aria-hidden','true');}});
// Code Lab: load the local isolated runner and keep legacy page behavior out of the host page.
if (document.getElementById("codeEditor")) {
  window.ITCLUB_LEGACY_CODELAB_REPLACED = true;
  const legacyCodeLabScript = document.createElement("script");
  legacyCodeLabScript.src = new URL("code-lab-legacy.js?v=code-lab-docker-v3", document.currentScript?.src || window.location.href).href;
  document.head.append(legacyCodeLabScript);
}
(function () {
  const editor = document.getElementById("codeEditor");
  if (!editor || window.ITCLUB_LEGACY_CODELAB_REPLACED) return;

  const output = document.getElementById("codeOutput");
  const status = document.getElementById("runStatus");
  const title = document.getElementById("editorLanguage");
  const run = document.getElementById("runCode");
  const copy = document.getElementById("copyCode");
  if (!output || !status || !title || !run) return;
  const MAX_SOURCE_BYTES = 1_000_000;
  const MAX_STDIN_BYTES = 1_000_000;
  const MAX_OUTPUT_CHARACTERS = 10_000_000;
  const MAX_OUTPUT_MESSAGE_CHARACTERS = 16_384;
  const RUN_TIMEOUT_MS = 60_000;
  const OUTPUT_TRUNCATION_NOTICE = `\n[Output truncated at ${MAX_OUTPUT_CHARACTERS.toLocaleString()} characters; execution stopped.]`;
  const localLanguages = new Set(["Python", "JavaScript", "HTML", "SQL"]);
  let language = "Python";
  let currentRun = null;
  let currentRunId = 0;
  let capturedOutputLength = 0;

  const privacyNotice = document.querySelector(".editor-note");
  const privacyNoticeTemplate = document.getElementById("codeLabPrivacyNotice");
  if (privacyNotice && privacyNoticeTemplate) {
    privacyNotice.textContent = privacyNoticeTemplate.content.textContent.trim();
    privacyNotice.classList.add("code-lab-local-notice");
  }
  document.querySelectorAll(".language-card").forEach((card) => {
    if (localLanguages.has(card.dataset.language)) return;
    card.disabled = true;
    card.classList.add("language-unavailable");
    const hint = card.querySelector("span");
    if (hint) hint.textContent = "Unavailable: remote compiler needed";
    card.setAttribute("aria-label", `${card.dataset.language} is unavailable because remote compilers are not enabled.`);
  });
  const starters = {
    Python: 'print("Hello, World!")',
    JavaScript: 'console.log("Hello, World!");',
    SQL: "SELECT 'Hello, World!' AS message;",
    HTML: "<!doctype html>\n<h1>Hello, World!</h1>",
  };
  const pythonWorkerSource = `importScripts("https://cdn.jsdelivr.net/pyodide/v0.27.7/full/pyodide.js");
let pyodide,outputLength=0,pendingOutput="",outputLimitSent=false;
const maxOutput=${MAX_OUTPUT_CHARACTERS},maxMessage=${MAX_OUTPUT_MESSAGE_CHARACTERS};
const flushOutput=()=>{while(pendingOutput){const chunk=pendingOutput.slice(0,maxMessage);pendingOutput=pendingOutput.slice(chunk.length);self.postMessage({kind:"output",text:chunk});}};
const write=text=>{const value=String(text),remaining=maxOutput-outputLength;if(remaining<=0){flushOutput();if(!outputLimitSent){outputLimitSent=true;self.postMessage({kind:"output-limit"});}return value.length;}const chunk=value.slice(0,remaining);outputLength+=chunk.length;pendingOutput+=chunk;if(pendingOutput.includes("\\n")||pendingOutput.length>=maxMessage)flushOutput();if(chunk.length<value.length){flushOutput();if(!outputLimitSent){outputLimitSent=true;self.postMessage({kind:"output-limit"});}}return value.length;};
const installPythonStreams=()=>{pyodide.globals.set("__itclub_write_stdout",write);pyodide.globals.set("__itclub_write_stderr",write);pyodide.globals.set("__itclub_flush_stdout",flushOutput);pyodide.globals.set("__itclub_flush_stderr",flushOutput);pyodide.runPython("import sys\\nclass _ITClubTextStream:\\n def __init__(self, write, flush): self._write, self._flush = write, flush\\n def write(self, text): return self._write(text)\\n def flush(self): self._flush()\\n def isatty(self): return False\\n @property\\n def encoding(self): return 'utf-8'\\nsys.stdout = _ITClubTextStream(__itclub_write_stdout, __itclub_flush_stdout)\\nsys.stderr = _ITClubTextStream(__itclub_write_stderr, __itclub_flush_stderr)");};
const makeStdin=text=>{const lines=text.length?text.split(/\\r\\n|\\n|\\r/):[],hasTrailingNewline=/\\r$|\\n$/.test(text);let index=0;return()=>{if(index>=lines.length||(hasTrailingNewline&&index===lines.length-1))return null;return lines[index++];};};
self.onmessage=async({data})=>{if(data?.kind!=="run")return;try{if(!pyodide)pyodide=await loadPyodide({indexURL:"https://cdn.jsdelivr.net/pyodide/v0.27.7/full/"});pendingOutput="";outputLength=0;outputLimitSent=false;pyodide.setStdin({stdin:makeStdin(String(data.stdin??"")),isatty:true});installPythonStreams();await pyodide.runPythonAsync(data.code);flushOutput();self.postMessage({kind:"complete"});}catch(error){flushOutput();self.postMessage({kind:"error",text:String(error)});}};`;
  const javascriptWorkerSource = `let outputLength=0;
const maxOutput=${MAX_OUTPUT_CHARACTERS};
const normalizeError=error=>{const stack=error.stack || String(error);return stack.replace(/itclub-user-snippet\\.js:(\\d+):(\\d+)/g,(_,line,column)=>"itclub-user-snippet.js:"+Math.max(1,Number(line)-2)+":"+column);};
self.onmessage=async({data})=>{if(data?.kind!=="run")return;const format=value=>{if(typeof value==="string")return value;try{return JSON.stringify(value)}catch{return String(value)}};const log=(...values)=>{const text=values.map(format).join(" "),remaining=maxOutput-outputLength;if(remaining<=0){self.postMessage({kind:"output-limit"});return;}const chunk=text.slice(0,remaining);outputLength+=chunk.length;if(chunk)self.postMessage({kind:"output",text:chunk});if(chunk.length<text.length||outputLength>=maxOutput)self.postMessage({kind:"output-limit"});};const safeConsole={log,info:log,warn:log,error:log};try{const execute=new Function("console",data.code+"\\n//# sourceURL=itclub-user-snippet.js");await execute(safeConsole);self.postMessage({kind:"complete"});}catch(error){self.postMessage({kind:"error",text:normalizeError(error)});}};`;

  const editorShell = document.createElement("div");
  editorShell.className = "code-editor-shell";
  const gutter = document.createElement("pre");
  gutter.className = "code-line-numbers";
  gutter.setAttribute("aria-hidden", "true");
  editor.parentNode.insertBefore(editorShell, editor);
  editorShell.append(gutter, editor);
  editor.classList.add("code-editor-input");
  editor.wrap = "off";

  const stdinPanel = document.createElement("div");
  stdinPanel.className = "code-stdin-panel";
  const inputLabel = document.createElement("label");
  inputLabel.htmlFor = "codeStdin";
  inputLabel.textContent = "Program input (one line per Python input() call; grey examples are placeholders)";
  const stdinInput = document.createElement("textarea");
  stdinInput.id = "codeStdin";
  stdinInput.rows = 4;
  stdinInput.spellcheck = false;
  stdinInput.placeholder = "Enter values, one per line\nExample only: 12.5\n42";
  stdinPanel.append(inputLabel, stdinInput);
  editorShell.after(stdinPanel);

  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.id = "codeRunCancel";
  cancel.className = "btn btn-dark btn-sm code-run-cancel";
  cancel.textContent = "■ Cancel run";
  cancel.disabled = true;
  cancel.setAttribute("aria-label", "Cancel code execution");
  run.parentElement.append(cancel);

  const outputHeading = document.querySelector(".output-heading");
  const clear = document.createElement("button");
  clear.type = "button";
  clear.id = "codeOutputClear";
  clear.className = "code-output-action";
  clear.textContent = "Clear output";
  outputHeading.insertBefore(clear, status);

  function updateLineNumbers() {
    const lineHeight = Number.parseFloat(window.getComputedStyle(editor).lineHeight) || 27;
    const topPadding = Number.parseFloat(window.getComputedStyle(editor).paddingTop) || 16;
    const lineCount = countLines(editor.value, editor.value.length);
    const activeLine = countLines(editor.value, editor.selectionStart);
    const firstLine = Math.min(lineCount, Math.max(1, Math.floor(editor.scrollTop / lineHeight) + 1));
    const visibleLineCount = Math.ceil(editor.clientHeight / lineHeight) + 2;
    const lastLine = Math.min(lineCount, firstLine + visibleLineCount - 1);
    gutter.style.flexBasis = `${Math.max(3, String(lineCount).length) + 3}ch`;
    const fragment = document.createDocumentFragment();
    for (let index = firstLine; index <= lastLine; index += 1) {
      const line = document.createElement("span");
      line.className = `code-line-number${index === activeLine ? " is-active" : ""}`;
      line.style.top = `${topPadding + ((index - 1) * lineHeight) - editor.scrollTop}px`;
      line.style.height = `${lineHeight}px`;
      line.textContent = String(index);
      fragment.append(line);
    }
    gutter.replaceChildren(fragment);
  }

  function countLines(value, end) {
    let lines = 1;
    for (let index = 0; index < end; index += 1) {
      if (value.charCodeAt(index) === 10) lines += 1;
    }
    return lines;
  }

  let lineUpdateScheduled = false;
  function scheduleLineNumberUpdate() {
    if (lineUpdateScheduled) return;
    lineUpdateScheduled = true;
    window.requestAnimationFrame(() => {
      lineUpdateScheduled = false;
      updateLineNumbers();
    });
  }

  if (window.ResizeObserver) {
    new ResizeObserver(scheduleLineNumberUpdate).observe(editor);
  } else {
    window.addEventListener("resize", scheduleLineNumberUpdate, { passive: true });
  }

  editor.addEventListener("input", updateLineNumbers);
  editor.addEventListener("keyup", updateLineNumbers);
  editor.addEventListener("click", updateLineNumbers);
  editor.addEventListener("select", updateLineNumbers);
  editor.addEventListener("scroll", scheduleLineNumberUpdate, { passive: true });
  updateLineNumbers();

  function appendOutput(text, runId) {
    if (currentRun?.id !== runId) return false;
    const value = String(text);
    const remaining = MAX_OUTPUT_CHARACTERS - capturedOutputLength;
    const chunk = value.slice(0, Math.max(remaining, 0));
    if (chunk) {
      output.append(document.createTextNode(chunk));
      capturedOutputLength += chunk.length;
    }
    return value.length > chunk.length;
  }

  function appendTruncationNotice() {
    output.append(document.createTextNode(OUTPUT_TRUNCATION_NOTICE));
  }

  function formatError(error) {
    return error instanceof Error ? error.stack || String(error) : String(error);
  }

  function formatExecutionError(error, runnerLanguage) {
    const message = String(error ?? "Execution failed.");
    if (runnerLanguage === "python" && message.includes("EOFError: EOF when reading a line")) {
      return "This program needs more input. Add one value per line in the input box and run again.";
    }
    return message.slice(0, 20_000);
  }

  function formatRunError(error) {
    if (typeof error?.executionOutput === "string") return error.executionOutput.slice(0, 20_000);
    return `Execution error: ${formatError(error).slice(0, 20_000)}`;
  }

  function cancelCurrentRun(message = "Run cancelled by user.", finalStatus = "CANCELLED") {
    const runState = currentRun;
    if (!runState) return;
    currentRun = null;
    window.clearTimeout(runState.timeout);
    runState.controller.abort(new Error(message));
    run.disabled = false;
    cancel.disabled = true;
    status.textContent = finalStatus;
    output.append(document.createTextNode(`${output.textContent ? "\n" : ""}${message}`));
  }

  function runInSandbox(code, workerSource, runnerLanguage, signal, runId, stdinText = "") {
    if (signal.aborted) return Promise.reject(signal.reason || new Error("Run cancelled."));
    const frame = document.createElement("iframe");
    frame.sandbox = "allow-scripts";
    frame.hidden = true;
    frame.title = `${runnerLanguage} code execution sandbox`;
    const channel = `itclub-${runnerLanguage}-${runId}`;

    return new Promise((resolve, reject) => {
      let finished = false;
      const finish = (error, result = {}) => {
        if (finished) return;
        finished = true;
        window.removeEventListener("message", onMessage);
        signal.removeEventListener("abort", onAbort);
        frame.contentWindow?.postMessage({ channel, kind: "cancel" }, "*");
        frame.remove();
        if (error) reject(error);
        else resolve(result);
      };
      const onAbort = () => finish(signal.reason instanceof Error ? signal.reason : new Error("Run cancelled."));
      const onMessage = (event) => {
        if (event.source !== frame.contentWindow || event.data?.channel !== channel || currentRun?.id !== runId) return;
        if (event.data.kind === "ready") {
          frame.contentWindow.postMessage({ channel, kind: "run", workerSource, code, stdin: stdinText }, "*");
          return;
        }
        if (event.data.kind === "output") {
          if (appendOutput(event.data.text ?? "", runId)) {
            appendTruncationNotice();
            finish(null, { truncated: true });
          }
          return;
        }
        if (event.data.kind === "output-limit") {
          appendTruncationNotice();
          finish(null, { truncated: true });
          return;
        }
        if (event.data.kind === "error") {
          const text = formatExecutionError(event.data.text, runnerLanguage);
          const error = new Error(text);
          if (runnerLanguage === "python") error.executionOutput = text;
          finish(error);
          return;
        }
        if (event.data.kind === "complete") finish();
      };
      window.addEventListener("message", onMessage);
      signal.addEventListener("abort", onAbort, { once: true });
      frame.src = `/code-runner.html?channel=${encodeURIComponent(channel)}`;
      document.body.append(frame);
    });
  }

  function boundedResultText(text) {
    const value = String(text || "");
    if (value.length <= MAX_OUTPUT_CHARACTERS) return { text: value, truncated: false };
    return { text: `${value.slice(0, MAX_OUTPUT_CHARACTERS)}${OUTPUT_TRUNCATION_NOTICE}`, truncated: true };
  }

  async function execute() {
    if (currentRun) cancelCurrentRun("Run superseded by a newer request.", "CANCELLED");
    const code = editor.value;
    if (new TextEncoder().encode(code).byteLength > MAX_SOURCE_BYTES) {
      output.textContent = "Execution error: source is limited to 1 MB.";
      status.textContent = "ERROR";
      return;
    }
    const stdinText = stdinInput.value;
    if (new TextEncoder().encode(stdinText).byteLength > MAX_STDIN_BYTES) {
      output.textContent = "Execution error: program input is limited to 1 MB.";
      status.textContent = "ERROR";
      return;
    }

    output.replaceChildren();
    capturedOutputLength = 0;
    status.textContent = "RUNNING";
    run.disabled = true;
    cancel.disabled = false;
    const controller = new AbortController();
    const runState = { id: ++currentRunId, controller, timeout: null };
    currentRun = runState;
    runState.timeout = window.setTimeout(() => {
      if (currentRun === runState) cancelCurrentRun(`Execution timed out after ${RUN_TIMEOUT_MS / 1000} seconds.`, "TIMEOUT");
    }, RUN_TIMEOUT_MS);

    try {
      let result = { text: "", error: false, truncated: false };
      if (language === "JavaScript" || language === "Python") {
        if (language === "Python") status.textContent = "LOADING PYTHON";
        result = await runInSandbox(
          code,
          language === "Python" ? pythonWorkerSource : javascriptWorkerSource,
          language.toLowerCase(),
          controller.signal,
          runState.id,
          stdinText,
        );
      } else if (language === "HTML") {
        const frame = document.createElement("iframe");
        frame.sandbox = "";
        frame.className = "html-preview";
        frame.title = "HTML snippet preview";
        frame.srcdoc = code;
        output.replaceChildren(frame);
        result.visual = true;
      } else if (language === "SQL") {
        const match = code.match(/SELECT\s+['"]([^'"]+)['"]\s+AS\s+(\w+)/i);
        if (!match) throw new Error("This SQL demo currently supports SELECT text AS column_name.");
        result.text = `${match[2]}\n${match[1]}`;
      } else {
        throw new Error(`${language} requires a remote compiler, which is not available in this Code Lab.`);
      }

      if (currentRun !== runState) return;
      if (result.text) {
        const bounded = boundedResultText(result.text);
        output.textContent = bounded.text;
        result.truncated = result.truncated || bounded.truncated;
      }
      if (!output.textContent && !result.visual) output.textContent = "Program finished (no output).";
      status.textContent = result.error ? "ERROR" : result.truncated ? "OUTPUT LIMIT" : result.visual ? "PREVIEW" : "COMPLETED";
    } catch (error) {
      if (currentRun !== runState) return;
      const detail = formatRunError(error);
      if (appendOutput(`${output.textContent ? "\n" : ""}${detail}`, runState.id)) appendTruncationNotice();
      status.textContent = "ERROR";
    } finally {
      if (currentRun === runState) {
        window.clearTimeout(runState.timeout);
        currentRun = null;
        run.disabled = false;
        cancel.disabled = true;
      }
    }
  }

  document.querySelectorAll(".language-card").forEach((card) => card.addEventListener("click", () => {
    if (currentRun) cancelCurrentRun("Run cancelled because the language changed.", "CANCELLED");
    document.querySelectorAll(".language-card").forEach((item) => item.classList.remove("active"));
    card.classList.add("active");
    language = card.dataset.language;
    title.textContent = language;
    stdinPanel.hidden = language !== "Python";
    editor.value = card.dataset.code || starters[language] || "";
    updateLineNumbers();
    output.textContent = `Ready to run your ${language} program.`;
    status.textContent = "READY";
  }));

  if (copy) copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(editor.value);
      copy.textContent = "Copied";
      window.setTimeout(() => { copy.textContent = "Copy"; }, 1400);
    } catch {
      output.textContent = "Clipboard access is unavailable in this browser.";
    }
  });

  clear.addEventListener("click", () => {
    if (currentRun) cancelCurrentRun("Run cancelled because output was cleared.", "CANCELLED");
    output.replaceChildren();
    capturedOutputLength = 0;
    if (!currentRun) output.textContent = "Output cleared.";
  });
  cancel.addEventListener("click", () => cancelCurrentRun());

  // Editor conveniences: paired delimiters, quote pairing, auto-indent, Tab indentation, and closing-pair skip.
  editor.addEventListener("keydown", (event) => {
    const pairs = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'", "`": "`" };
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const value = editor.value;
    if (event.key === "Tab") {
      event.preventDefault();
      const before = value.slice(0, start);
      const after = value.slice(end);
      editor.value = `${before}    ${after}`;
      editor.setSelectionRange(start + 4, start + 4);
      updateLineNumbers();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const line = value.slice(0, start).split("\n").pop() || "";
      const indent = (line.match(/^\s*/) || [""])[0];
      const extra = /[([{]\s*$/.test(line) ? "    " : "";
      editor.setRangeText(`\n${indent}${extra}`, start, end, "end");
      updateLineNumbers();
      return;
    }
    if (pairs[event.key]) {
      if (start === end && value[start] === pairs[event.key]) {
        event.preventDefault();
        editor.setSelectionRange(start + 1, start + 1);
        updateLineNumbers();
        return;
      }
      event.preventDefault();
      editor.setRangeText(`${event.key}${value.slice(start, end)}${pairs[event.key]}`, start, end, "select");
      if (start === end) editor.setSelectionRange(start + 1, start + 1);
      else editor.setSelectionRange(start + 1, start + 1 + (end - start));
      updateLineNumbers();
      return;
    }
    if (event.key === "Backspace" && start === end && pairs[value[start - 1]] === value[start]) {
      event.preventDefault();
      editor.setRangeText("", start - 1, start + 1, "end");
      updateLineNumbers();
    }
  });

  run?.addEventListener("click", execute);
  const first = document.querySelector('.language-card[data-language="Python"]');
  if (first) {
    first.classList.add("active");
    title.textContent = "Python";
  }
  stdinPanel.hidden = language !== "Python";
})();

function safeCmsImage(value){
 if(typeof value!=='string'||!value.trim())return'';
 try{const url=new URL(value,location.origin);if(url.origin===location.origin&&(url.pathname.startsWith('/assets/')||url.pathname.startsWith('/api/public/media/')))return url.href;}catch{}
 return'';
}
async function getPublishedCmsItems(path){
 const response=await fetch(API_BASE+path,{headers:{Accept:'application/json'},credentials:'omit'});
 if(!response.ok)throw new Error('Published website content is unavailable.');
 const items=await response.json();if(!Array.isArray(items))throw new Error('Unexpected published content response.');return items;
}
function renderPublishedTeam(items){
 const grid=document.getElementById('fullTeamGrid');if(!grid)return;
 grid.querySelectorAll('[data-site-record-id]').forEach(card=>card.remove());
 items.filter(item=>item&&typeof item.id==='string'&&typeof item.title==='string').forEach(item=>{
  const card=document.createElement('article');card.className='team-card';card.dataset.siteRecordId=item.id;card.dataset.group=typeof item.group==='string'&&item.group?item.group:'Other';card.dataset.order=String(Number.isInteger(item.order)?item.order:0);
  const wrap=document.createElement('div');wrap.className='team-photo-wrap';const imageUrl=safeCmsImage(item.image);
  if(imageUrl){const image=document.createElement('img');image.className='team-photo';image.src=imageUrl;image.alt=item.title;image.loading='lazy';image.decoding='async';image.width=1080;image.height=1350;image.addEventListener('error',()=>showTeamPhotoFallback(image),{once:true});wrap.append(image);}
  const avatar=document.createElement('div');avatar.className='team-avatar'+(imageUrl?'':' fallback-visible');avatar.setAttribute('aria-hidden','true');avatar.textContent='IT';wrap.append(avatar);card.append(wrap);
  const name=document.createElement('h3');name.textContent=item.title;const role=document.createElement('span');role.className='team-role';role.textContent=typeof item.role==='string'&&item.role?item.role:'IT Club member';const bio=document.createElement('p');bio.textContent=typeof item.bio==='string'?item.bio:'';card.append(name,role,bio);grid.append(card);
 });
 document.dispatchEvent(new CustomEvent('itclub:team-content-updated'));
 document.dispatchEvent(new CustomEvent('itclub:published-content-loaded'));
}
async function loadPublishedTeamRecords(){try{renderPublishedTeam(await getPublishedCmsItems('/api/public/team?limit=50'));}catch{}}
async function loadPublishedHomeContent(){
 if(!document.querySelector('[data-home-content-title],[data-home-content-summary]'))return;
 try{const response=await fetch(API_BASE+'/api/public/content/home',{headers:{Accept:'application/json'},credentials:'omit'});if(!response.ok)return;const content=await response.json();
  const isPlaceholderCopy=content.title?.trim()==='Welcome'&&content.summary?.trim()==='Public announcement';
  if(!isPlaceholderCopy&&typeof content.title==='string'&&content.title.trim())document.querySelector('[data-home-content-title]')?.replaceChildren(document.createTextNode(content.title));
  if(!isPlaceholderCopy&&typeof content.summary==='string'&&content.summary.trim())document.querySelector('[data-home-content-summary]')?.replaceChildren(document.createTextNode(content.summary));
  for(const key of ['description','announcement','message']){const element=document.querySelector(`[data-home-content-${key}]`),value=content[key];if(element){element.hidden=typeof value!=='string'||!value.trim();if(!element.hidden)element.textContent=value;}}
  const image=document.querySelector('[data-home-content-image]'),imageUrl=safeCmsImage(content.image);if(image){image.hidden=!imageUrl;if(imageUrl)image.src=imageUrl;else image.removeAttribute('src');}
 }catch{}finally{document.dispatchEvent(new CustomEvent('itclub:published-content-loaded'));}
}
if(document.getElementById('fullTeamGrid'))void loadPublishedTeamRecords();
void loadPublishedHomeContent();
