(() => {
  const localApiPort=['3000','8080'].includes(location.port)?'18001':(location.port||'18001');
  const localApiBase=['localhost','127.0.0.1'].includes(location.hostname.toLowerCase())?`${location.protocol}//${location.hostname}:${localApiPort}`:'';
  const configuredApiBase=typeof window.ITCLUB_API_BASE==='string'?window.ITCLUB_API_BASE:localApiBase;
  const apiBase=configuredApiBase.replace(/\/+$/,'');
  const pageName=()=>{const file=(location.pathname.split('/').pop()||'index.html').toLowerCase();return file==='index.html'?'home':file.replace(/\.html$/,'');};
  const plainText=(value,limit=5000)=>typeof value==='string'&&value.length<=limit&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)?value:'';
  const safeHref=value=>{if(typeof value!=='string'||!value||value.length>2048||/[\\\u0000-\u001f]/.test(value))return '';try{const url=new URL(value,location.href);if(url.origin===location.origin&&/\.(?:html)?$/.test(url.pathname))return value;if(url.protocol==='https:'&&!url.username&&!url.password)return url.href;}catch{}return '';};
  const safeImage=value=>{if(typeof value!=='string'||value.length>2048||/[\\\u0000-\u001f]/.test(value))return '';try{const url=new URL(value,location.href);if(url.origin===location.origin&&(url.pathname.startsWith('/assets/')||url.pathname.startsWith('/api/public/media/')))return url.href;}catch{}return '';};
  function setText(root,selector,value){const text=plainText(value);root.querySelectorAll(selector).forEach(element=>{element.replaceChildren(document.createTextNode(text));});}
  function setMeta(name,value,property=false){const key=property?'property':'name';let tag=document.head.querySelector(`meta[${key}="${name}"]`);if(!tag){tag=document.createElement('meta');tag.setAttribute(key,name);document.head.append(tag);}tag.content=plainText(value,500);}
  function pageSection(content){return content?.pages?.[pageName()]||{};}
  const themeStyleId='itclub-site-content-theme';
  let themeStyleUrl='',themeStyleText='';
  function applyTheme(theme){
    if(!theme||typeof theme!=='object')return;
    const accent=theme.accent,secondary=theme.accent_secondary,background=theme.background;
    if(!/^#[\da-f]{6}$/i.test(accent||'')||!/^#[\da-f]{6}$/i.test(secondary||'')||!/^#[\da-f]{6}$/i.test(background||''))return;
    const css=`
      :root:not([data-theme="light"]) {
        --bg: ${background};
        --cyan: ${accent};
        --purple: ${secondary};
        --grad: linear-gradient(90deg, ${secondary} 0%, ${accent} 100%);
        --grad-text: linear-gradient(90deg, ${accent} 0%, ${secondary} 100%);
      }
      :root[data-theme="light"] {
        --bg: #f8fafc;
        --cyan: #0284c7;
        --purple: #8b5cf6;
        --grad: linear-gradient(90deg, #4f46e5 0%, #0284c7 100%);
        --grad-text: linear-gradient(90deg, #0f172a 0%, #4338ca 55%, #0284c7 100%);
      }
    `;
    if(css===themeStyleText)return;
    let style=document.getElementById(themeStyleId);
    if(!style){style=document.createElement('link');style.id=themeStyleId;style.rel='stylesheet';}
    const previousUrl=themeStyleUrl,nextUrl=URL.createObjectURL(new Blob([css],{type:'text/css'}));
    const releasePrevious=()=>{if(previousUrl)URL.revokeObjectURL(previousUrl);};
    style.addEventListener('load',releasePrevious,{once:true});
    style.addEventListener('error',releasePrevious,{once:true});
    style.href=nextUrl;
    themeStyleUrl=nextUrl;themeStyleText=css;
    if(!style.isConnected)document.head.append(style);
  }
  function applyNavigation(content){
    const nav=document.getElementById('navLinks'),items=Array.isArray(content.navigation)?[...content.navigation]:[];
    const gallery=items.find(item=>item&&['gallery.html','/gallery.html'].includes(item.href));if(gallery){gallery.label='Gallery';gallery.href='gallery.html';gallery.visible=true;}else items.push({label:'Gallery',href:'gallery.html',visible:true});
    if(nav){const current=(location.pathname.split('/').pop()||'index.html').toLowerCase();nav.replaceChildren();for(const item of items){if(!item?.visible)continue;const href=safeHref(item.href),label=plainText(item.label,80);if(!href||!label)continue;const li=document.createElement('li'),link=document.createElement('a');link.href=href;link.textContent=label;const target=new URL(href,location.href);if(target.pathname.split('/').pop().toLowerCase()===current){link.classList.add('active');link.setAttribute('aria-current','page');}li.append(link);nav.append(li);}}
    const join=content.join_cta;if(join){const href=safeHref(join.href),label=plainText(join.label,80);document.querySelectorAll('.nav-actions a.btn-gradient').forEach(link=>{if(href)link.href=href;if(label)link.textContent=label;});}
  }
  function applyBrand(content){
    const name=plainText(content.brand?.name,80),image=safeImage(content.brand?.logo);
    document.querySelectorAll('a.brand').forEach(brand=>{const label=brand.querySelector(':scope > span:last-child');if(name&&label)label.textContent=name;const logo=brand.querySelector('.brand-logo');if(image&&logo){logo.src=image;logo.alt=`${name||'IT club'} logo`;}});
    document.querySelectorAll('.club-footer-logo img').forEach(logo=>{if(image)logo.src=image;logo.alt=`${name||'IT club'} logo`;});
  }
  function applyFooter(content){
    const footer=content.footer||{};
    setText(document,'.club-footer-description:not(.club-footer-updates-copy)',footer.description);
    setText(document,'.club-footer-updates-copy',footer.updates);
    const locationRow=document.querySelector('.club-footer-location')?.closest('.club-footer-contact-row');
    const locationValue=locationRow?.querySelector('.club-footer-contact-value');if(locationValue)locationValue.textContent=plainText(footer.location,200);
    const email=document.querySelector('.club-footer-contact-value[href^="mailto:"]');
    if(email){const value=plainText(footer.email,254);if(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)){email.textContent=value;email.href=`mailto:${value}`;}}
    const builder=document.querySelector('.club-footer-copyright a');
    if(builder){builder.textContent=plainText(footer.builder,120);const href=safeHref(footer.builder_url);if(href)builder.href=href;}
    const copyright=document.querySelector('.club-footer-copyright');
    if(copyright){const current=new Date().getFullYear();const link=copyright.querySelector('a');copyright.replaceChildren(document.createTextNode(`© ${current} ${plainText(footer.copyright,180)} | Built by `));if(link)copyright.append(link);}
    const links=document.querySelector('.club-footer-links');
    if(links){const footerLinks=Array.isArray(footer.links)?[...footer.links]:[];const gallery=footerLinks.find(item=>item&&['gallery.html','/gallery.html'].includes(item.href));if(gallery){gallery.label='Gallery';gallery.href='gallery.html';gallery.visible=true;}else footerLinks.push({label:'Gallery',href:'gallery.html',visible:true});links.replaceChildren();for(const item of footerLinks){if(!item?.visible)continue;const href=safeHref(item.href),label=plainText(item.label,80);if(!href||!label)continue;const li=document.createElement('li'),anchor=document.createElement('a');anchor.href=href;anchor.textContent=label;li.append(anchor);links.append(li);}}
  }
  function applySeo(content){const seo=content.seo?.[pageName()];if(!seo)return;const title=plainText(seo.title,200),description=plainText(seo.description,500);if(title)document.title=title;if(description){setMeta('description',description);setMeta('og:description',description,true);setMeta('twitter:description',description);}if(title)setMeta('og:title',title,true);}
  function applyTeamCards(cards,items){
    if(!cards)return;const visible=(Array.isArray(items)?items:[]).filter(member=>member&&member.visible!==false),existing=[...cards.querySelectorAll('.team-card')];
    existing.forEach((card,index)=>{const member=visible[index];if(!member){card.hidden=true;return;}card.hidden=false;card.dataset.group=plainText(member.group,80)||'Other';const name=plainText(member.name,160),role=plainText(member.role,160),bio=plainText(member.bio,1000),image=safeImage(member.image);const heading=card.querySelector('h3'),roleNode=card.querySelector('.team-role'),bioNode=card.querySelector('p');if(heading)heading.textContent=name;if(roleNode)roleNode.textContent=role;if(bioNode)bioNode.textContent=bio;const picture=card.querySelector('picture'),photo=card.querySelector('.team-photo');if(photo){photo.alt=name;if(image)photo.src=image;else photo.removeAttribute('src');}if(picture&&image.startsWith(new URL('/assets/',location.origin).href)){const source=picture.querySelector('source');if(source&&image.endsWith('.jpeg'))source.srcset=image.replace(/\.jpeg$/i,'.webp');}});
    if(visible.length>existing.length){for(const member of visible.slice(existing.length)){const card=document.createElement('article');card.className='team-card';card.dataset.group=plainText(member.group,80)||'Other';const photo=document.createElement('div');photo.className='team-photo-wrap';const image=safeImage(member.image);if(image){const img=document.createElement('img');img.className='team-photo';img.src=image;img.alt=plainText(member.name,160);img.loading='lazy';photo.append(img);}const heading=document.createElement('h3');heading.textContent=plainText(member.name,160);const role=document.createElement('span');role.className='team-role';role.textContent=plainText(member.role,160);const bio=document.createElement('p');bio.textContent=plainText(member.bio,1000);card.append(photo,heading,role,bio);cards.append(card);}}
  }
  function applyProjects(items){
    const grid=document.querySelector('#labs .cards-grid');if(!grid)return;const visible=(Array.isArray(items)?items:[]).filter(item=>item&&item.visible!==false),cards=[...grid.querySelectorAll('.project-card')];
    cards.forEach((card,index)=>{const item=visible[index];if(!item){card.hidden=true;return;}card.hidden=false;const spans=card.querySelectorAll('.event-meta span');if(spans[0])spans[0].textContent=plainText(item.category,80);if(spans[1])spans[1].textContent=plainText(item.metric,80);const title=card.querySelector('h3'),description=card.querySelector('p');if(title)title.textContent=plainText(item.title,160);if(description)description.textContent=plainText(item.description,2000);});
  }
  function applyAnnouncement(content){
    const items=(Array.isArray(content.announcements)?content.announcements:[]).filter(item=>item&&item.visible&&plainText(item.title,160));let banner=document.getElementById('siteAnnouncement');
    if(!items.length){banner?.remove();return;}if(!banner){banner=document.createElement('aside');banner.id='siteAnnouncement';banner.className='site-announcement';banner.setAttribute('aria-label','Club announcement');document.querySelector('.navbar-wrapper')?.after(banner);}
    const item=items[0],title=plainText(item.title,160),message=plainText(item.message,1000),href=safeHref(item.href);banner.replaceChildren();const strong=document.createElement('strong');strong.textContent=title;banner.append(strong);if(message){const text=document.createElement('span');text.textContent=message;banner.append(text);}if(href){const link=document.createElement('a');link.href=href;link.textContent='Learn more';banner.append(link);}
  }
  function applyContent(content){
    if(!content||typeof content!=='object'||Array.isArray(content))return;
    applyTheme(content.theme);applyBrand(content);applyNavigation(content);applySeo(content);
    const page=pageName(),copy=pageSection(content);
    setText(document,'.hero-title,.page-hero h1',copy.hero_title);setText(document,'.hero-subtitle:not(.home-content-extra),.page-hero>p',copy.hero_summary);
    if(page==='home'){
      const homeTeamGrid=document.querySelector('.team-grid'),homeTeamSection=homeTeamGrid?.closest('section');setText(homeTeamSection||document,'.section-header h2',copy.team_title);setText(homeTeamSection||document,'.section-header>a[href="team.html"]',copy.team_link);setText(document,'.quick-links-banner h2',copy.cta_title);setText(document,'.quick-links-banner p',copy.cta_copy);setText(document,'#contact h2',copy.contact_title);setText(document,'#contact .card-desc',copy.contact_copy);
      const team=content.pages?.team?.members||[],featured=(copy.team_featured||[]).map(name=>team.find(member=>member.name===name)).filter(Boolean);applyTeamCards(homeTeamGrid,featured);
    }
    if(page==='events')setText(document,'.section-header h2',copy.schedule_title);
    if(page==='projects'){setText(document,'#labs .section-header h2',copy.section_title);setText(document,'#labs .section-header .card-desc',copy.section_copy);applyProjects(copy.cards);}
    if(page==='team'){setText(document,'main .section-header>h2',copy.section_title);applyTeamCards(document.getElementById('fullTeamGrid'),copy.members);}
    if(page==='join'){setText(document,'.form-page-card h2',copy.form_title);setText(document,'.form-page-card>.card-desc',copy.form_copy);setText(document,'#joinPageForm button[type="submit"]',copy.submit_label);}
    if(page==='results'){setText(document,'#selection-check-title',copy.check_title);setText(document,'.selection-checker .card-desc',copy.check_copy);setText(document,'#published-results-title',copy.section_title);const resultsHeading=document.querySelector('#published-results-title');const resultsCopy=resultsHeading?.parentElement?.querySelector('p');if(resultsCopy)resultsCopy.textContent=plainText(copy.section_copy);setText(document,'.event-empty h3',copy.empty_title);setText(document,'.event-empty>p',copy.empty_copy);}
    if(page==='programs'||page==='community'){setText(document,'main h1',copy.hero_title);setText(document,'main .page-hero p,main .hero-subtitle',copy.hero_summary);}
    applyFooter(content);applyAnnouncement(content);
    window.dispatchEvent(new CustomEvent('itclub:site-content-applied',{detail:{page}}));
  }
  window.applyITClubSiteContent=applyContent;
  window.addEventListener('itclub:footer-ready',()=>{if(window.__itclubSiteContent)applyFooter(window.__itclubSiteContent);});
  window.addEventListener('itclub:published-content-loaded',()=>{if(window.__itclubSiteContent)applyContent(window.__itclubSiteContent);});
  fetch(`${apiBase}/api/public/site-content`,{headers:{Accept:'application/json'},credentials:'omit',cache:'no-store'}).then(response=>response.ok?response.json():null).then(content=>{if(!content)return;window.__itclubSiteContent=content;applyContent(content);window.dispatchEvent(new CustomEvent('itclub:site-content-loaded'));}).catch(()=>{});
})();