'use strict';
const APP_VERSION='1.0.2';
const $=id=>document.getElementById(id), app=$('app');
const defaults=['Netflix','TV4 Play','SVT Play','Max'];
const defaultCategories=[t("text.action"),t("text.children_family"),t("text.documentary"),t("text.drama"),t("text.comedy"),t("text.crime"),t("text.romance"),t("text.science_fiction"),t("text.horror"),t("text.thriller"),t("text.adventure")];
let categories=[],searchText='',searchCategory='',editReturn='list',editPosition=null;let db,screen='list',sort='service',filter='active',draftStatus='rest',editing=null,openRow=null,photoBlob=null,photoURL=null,cropSource=null,cropRect=null,services=[],entries=[],draft={title:"",service:"",note:""};
const escapeHTML=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let listPhotoURLs=[];
const BATCH_SIZE=25;
let listPeriod='all',searchPeriod='all',searchRating='',activeBatch=null;
const batchLimits={list:BATCH_SIZE,search:BATCH_SIZE};
let selectingSearch=false,selectedEntries=new Set(),sharePreview=null,shareImportBusy=false;
// Text changes are stored separately so an existing photo is never rewritten.
let entryEdits=new Map();
function releaseListPhotos(){const old=listPhotoURLs;listPhotoURLs=[];setTimeout(()=>{for(const u of old)URL.revokeObjectURL(u)},5000)}
function releasePreview(){if(photoURL){const old=photoURL;photoURL=null;setTimeout(()=>URL.revokeObjectURL(old),5000)}}
const uid=()=>crypto.randomUUID?.()||String(Date.now()+Math.random());
function notify(t){document.querySelector('.toast')?.remove();let d=document.createElement('div');d.className='toast';d.textContent=t;document.body.append(d);setTimeout(()=>d.remove(),2600)}
function openDB(){return new Promise((resolve,reject)=>{let req=indexedDB.open('VadSagJagLocal',3);req.onupgradeneeded=()=>{let d=req.result;if(!d.objectStoreNames.contains('entries'))d.createObjectStore('entries',{keyPath:'id'});if(!d.objectStoreNames.contains('services'))d.createObjectStore('services',{keyPath:'name'});if(!d.objectStoreNames.contains('entryEdits'))d.createObjectStore('entryEdits',{keyPath:'id'});if(!d.objectStoreNames.contains('categories')){const store=d.createObjectStore('categories',{keyPath:'name'});for(const name of defaultCategories)store.put({name})}};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
const DAY=86400000;
const backupKey='VadSagJag.backupReminder';
let reminder={interval:7,last:0,changed:Date.now(),since:Date.now(),snooze:0};
try{let saved=JSON.parse(localStorage.getItem(backupKey)||'null');if(saved)reminder={...reminder,...saved}}catch(e){}
function saveReminder(){try{localStorage.setItem(backupKey,JSON.stringify(reminder))}catch(e){console.warn(t("text.could_not_save_reminder_settings"),e)}}
saveReminder();
function markChanged(){reminder.changed=Math.max(Date.now(),reminder.last+1);saveReminder()}
function backupDue(){return reminder.interval>0&&reminder.changed>reminder.last&&Date.now()>=Math.max(reminder.snooze,(reminder.last||reminder.since)+reminder.interval*DAY)}
function reminderHTML(){return backupDue()?`<div class="panel backup-reminder"><strong>${escapeHTML(t("text.time_to_back_up"))}</strong><p>${escapeHTML(t("text.you_have_changes_that_have_not_been_backed_up"))}</p><button class="full" id="backupNow">${escapeHTML(t("text.back_up_now"))}</button><button class="full secondary" id="backupLater">${escapeHTML(t("text.remind_me_tomorrow"))}</button></div>`:''}
function bindReminder(){if($('backupNow'))$('backupNow').onclick=()=>navigate('backup');if($('backupLater'))$('backupLater').onclick=()=>{reminder.snooze=Date.now()+DAY;saveReminder();renderList()}}
function backupExported(snapshot){reminder.last=snapshot;reminder.snooze=0;saveReminder();if(screen==='backup')renderBackup()}
function transact(store,mode,fn){return new Promise((resolve,reject)=>{let tx=db.transaction(store,mode),r=fn(tx.objectStore(store));tx.oncomplete=()=>{if(mode==='readwrite')markChanged();resolve(r?.result)};tx.onerror=()=>reject(tx.error)})}
async function refresh(){categories=(await transact('categories','readonly',s=>s.getAll())).map(x=>x.name).sort((a,b)=>a.localeCompare(b,uiLocale()));services=(await transact('services','readonly',s=>s.getAll())).map(x=>x.name).sort((a,b)=>a.localeCompare(b,uiLocale()));entryEdits=new Map((await transact('entryEdits','readonly',s=>s.getAll())).map(x=>[x.id,x]));entries=(await transact('entries','readonly',s=>s.getAll())).map(e=>({...e,...(entryEdits.get(e.id)||{})})).sort((a,b)=>b.created-a.created)}
function navigate(to,position=null){
 if(screen==='search'&&to!=='search'){selectingSearch=false;selectedEntries.clear()}
 if(screen==='shareImport'&&to!=='shareImport')sharePreview=null;
 if((screen==='list'||screen==='search')&&to!==screen)releaseListPhotos();
 stopBatch();
 if(!position&&(to==='list'||to==='search'))batchLimits[to]=BATCH_SIZE;
 screen=to;openRow=null;render();
 if(position)restorePosition(position);else scrollTopOfView();
}
function resultsScroller(){return screen==='search'?app.querySelector('.search-results'):app}
function sidebarScroller(){return screen==='search'?app.querySelector('.search-sidebar'):null}
function findVisibleRow(id){return id?[...app.querySelectorAll('.entry')].find(row=>row.dataset.id===id):null}
function scrollTopOfView(){app.scrollTop=0;const results=resultsScroller(),sidebar=sidebarScroller();if(results)results.scrollTop=0;if(sidebar)sidebar.scrollTop=0}
function capturePosition(id=null){
 const scroller=resultsScroller(),sidebar=sidebarScroller(),row=findVisibleRow(id);
 return {screen,id,mainTop:app.scrollTop,top:scroller?.scrollTop||0,sidebarTop:sidebar?.scrollTop||0,offset:row&&scroller?row.getBoundingClientRect().top-scroller.getBoundingClientRect().top:null};
}
function restorePosition(position,revealActions=false){
 if(!position||position.screen!==screen)return false;
 const scroller=resultsScroller(),sidebar=sidebarScroller();
 if(!scroller)return false;
 if(position.id)ensureRenderedRow(position.id);
 if(sidebar)sidebar.scrollTop=position.sidebarTop;
 app.scrollTop=position.mainTop;
 scroller.scrollTop=position.top;
 const row=findVisibleRow(position.id);
 if(!row)return false;
 const view=scroller.getBoundingClientRect(),rect=row.getBoundingClientRect();
 const maxOffset=Math.max(0,scroller.clientHeight-Math.min(rect.height,56));
 const minOffset=-Math.max(0,rect.height-Math.min(rect.height,56));
 const target=Math.max(minOffset,Math.min(maxOffset,position.offset??0));
 scroller.scrollTop+=rect.top-view.top-target;
 if(revealActions){
  const actions=row.nextElementSibling;
  if(actions?.classList.contains('actions')){
   const bottom=actions.getBoundingClientRect().bottom;
   const limit=scroller.getBoundingClientRect().top+scroller.clientHeight;
   if(bottom>limit-8)scroller.scrollTop+=bottom-limit+8;
  }
 }
 return true;
}
function renderKeepingPosition(id){const position=capturePosition(id);render();restorePosition(position)}
function positionNewEntry(id){
 const row=ensureRenderedRow(id);
 if(!row)return false;
 const group=row.previousElementSibling;
 // Keep the new post and, if space permits, its service heading visible.
 const offset=sort==='service'&&group?.classList.contains('group')?row.getBoundingClientRect().top-group.getBoundingClientRect().top+8:8;
 return restorePosition({screen:'list',id,mainTop:0,top:0,sidebarTop:0,offset});
}

function render(){updateChrome();const headings={list:'VadSågJag',menu:t("nav.menu"),services:t("menu.services"),categories:t("menu.categories"),data:t("menu.database"),search:t("text.search_entries"),capture:t("text.take_a_photo"),crop:t("text.crop_the_photo"),edit:editing?t("text.edit_programme"):t("text.new_entry"),help:t("menu.help"),about:t("text.about_vads_gjag"),backup:t("text.backup"),shareImport:t("menu.importShare"),language:t("menu.language")};$('heading').textContent=headings[screen]||'VadSågJag';$('back').style.visibility=screen==='list'?'hidden':'visible';$('fab').classList.toggle('hidden',screen!=='list');$('navList').classList.toggle('active',screen==='list'||screen==='search');$('searchBtn').classList.toggle('hidden',screen!=='list'&&screen!=='search');$('navMenu').classList.toggle('active',screen==='menu'||screen==='services'||screen==='categories'||screen==='data'||screen==='shareImport'||screen==='language');const views={list:renderList,menu:renderMenu,services:renderServices,categories:renderCategories,data:renderDataInfo,search:renderSearch,capture:renderCapture,crop:renderCrop,edit:renderEdit,help:renderHelp,about:renderAbout,backup:renderBackup,shareImport:renderShareImport,language:renderLanguage};views[screen]?.()}
const labels={get active(){return t("status.active")},get rest(){return t("status.rest")},get done(){return t("status.done")},get pending(){return t("status.pending")}};
const statusOf=e=>Object.hasOwn(labels,e.status)?e.status:e.active===true?'active':'rest';
const validRating=r=>r===null||Number.isInteger(r)&&(r===-1||r>=1&&r<=5);
const ratingOf=e=>validRating(e?.rating)?e.rating:null;
const ratingText=r=>r===null?t("text.no_rating"):r===-1?t("rating.thumbDown"):t(r===1?"rating.thumbUpOne":"rating.thumbUpMany",{count:r});
const ratingShareText=r=>r===null?'':r===-1?'👎':'👍'.repeat(r);
function thumbIcon(down=false){
 return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><g${down?' transform="translate(0 24) scale(1 -1)"':''}><path d="M7 10v10H4a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2h3Z"/><path d="M7 10l5-8a3 3 0 0 1 3 3l-1 4h6a2 2 0 0 1 2 2.4l-1.6 7A2 2 0 0 1 18.5 20H7"/></g></svg>`;
}
function ratingIcons(r){return r===null?'':`<span class="rating-icons" role="img" aria-label="${escapeHTML(t("text.rating")+ratingText(r))}">${Array.from({length:Math.abs(r)},()=>`<span class="rating-dot" aria-hidden="true">${thumbIcon(r===-1)}</span>`).join('')}</span>`;}
function visibleRating(e){return statusOf(e)==='done'?ratingIcons(ratingOf(e)):''}
/* IMDb information is optional and stored independently of the user's own rating. */
const imdbRatingOf=e=>typeof e?.imdbRating==='number'&&Number.isFinite(e.imdbRating)&&e.imdbRating>=1&&e.imdbRating<=10&&Math.abs(e.imdbRating*10-Math.round(e.imdbRating*10))<1e-8?e.imdbRating:null;
const validImdbId=id=>typeof id==='string'&&/^tt\d{1,15}$/.test(id);
function imdbFields(e){
 const rating=imdbRatingOf(e);
 return {imdbRating:rating,imdbId:rating!==null&&validImdbId(e?.imdbId)?e.imdbId:null,imdbRatingDate:rating!==null&&Number.isFinite(e?.imdbRatingDate)&&e.imdbRatingDate>0&&e.imdbRatingDate<=8640000000000000?e.imdbRatingDate:null,ratingSource:rating!==null?(e?.ratingSource==='OMDb'?'OMDb':'manual'):null};
}
function imdbExportFields(e){return imdbRatingOf(e)===null?{}:imdbFields(e)}
function importImdbFields(e){
 if(e.imdbRating==null)return {};
 if(imdbRatingOf(e)===null)throw Error(t("text.invalid_imdb_rating"));
 if(e.imdbId!=null&&!validImdbId(e.imdbId))throw Error(t("text.invalid_imdb_id"));
 if(e.imdbRatingDate!=null&&(!Number.isFinite(e.imdbRatingDate)||e.imdbRatingDate<=0||e.imdbRatingDate>8640000000000000))throw Error(t("text.invalid_imdb_rating_date"));
 if(e.ratingSource!=null&&!['manual','OMDb'].includes(e.ratingSource))throw Error(t("text.unknown_imdb_rating_source"));
 return imdbFields(e);
}
function imdbText(e){const value=imdbRatingOf(e);return value===null?'':value.toFixed(1)}
function imdbBadge(e){const value=imdbText(e);return value?'<span class="imdb-badge"><strong>IMDb</strong> '+value+'</span>':''}
function imdbDetails(e){const fields=imdbFields(e);return fields.imdbRating===null?'':(fields.ratingSource==='OMDb'?t("text.retrieved_via_omdb"):t("text.entered_manually"))+(fields.imdbRatingDate?' · '+new Date(fields.imdbRatingDate).toLocaleDateString(uiLocale()):'')}
function readImdbInput(value,previous){
 const text=String(value??'').trim();
 if(!text)return imdbFields(null);
 if(!/^\d{1,2}([.,]\d)?$/.test(text))throw Error(t("text.enter_an_imdb_rating_of_1_10_with_at_most_one_decimal_place"));
 const n=Number(text.replace(',','.'));
 if(imdbRatingOf({imdbRating:n})===null)throw Error(t("text.enter_an_imdb_rating_of_1_10"));
 if(n===imdbRatingOf(previous))return imdbFields(previous);
 return {imdbRating:n,imdbId:null,imdbRatingDate:Date.now(),ratingSource:'manual'};
}

/* TMDB ratings, independent of legacy IMDb and own ratings. */
const tmdbRatingOf=e=>typeof e?.tmdbRating==='number'&&Number.isFinite(e.tmdbRating)&&e.tmdbRating>=0&&e.tmdbRating<=10&&Math.abs(e.tmdbRating*10-Math.round(e.tmdbRating*10))<1e-8?e.tmdbRating:null;
const validTmdbId=id=>Number.isSafeInteger(id)&&id>0;
const validTmdbType=t=>t==='movie'||t==='tv';
function tmdbFields(e){
 const rating=tmdbRatingOf(e),linked=rating!==null&&validTmdbId(e?.tmdbId)&&validTmdbType(e?.tmdbType);
 return {tmdbRating:rating,tmdbId:linked?e.tmdbId:null,tmdbType:linked?e.tmdbType:null,tmdbRatingDate:rating!==null&&Number.isFinite(e?.tmdbRatingDate)&&e.tmdbRatingDate>0&&e.tmdbRatingDate<=8640000000000000?e.tmdbRatingDate:null,tmdbRatingSource:rating!==null?(linked&&e?.tmdbRatingSource==='TMDB'?'TMDB':'manual'):null};
}
function tmdbExportFields(e){return tmdbRatingOf(e)===null?{}:tmdbFields(e)}
function importTmdbFields(e){
 if(e.tmdbRating==null)return {};
 if(tmdbRatingOf(e)===null)throw Error(t("text.invalid_tmdb_rating"));
 if((e.tmdbId!=null||e.tmdbType!=null)&&!(validTmdbId(e.tmdbId)&&validTmdbType(e.tmdbType)))throw Error(t("text.invalid_tmdb_id_or_programme_type"));
 if(e.tmdbRatingDate!=null&&(!Number.isFinite(e.tmdbRatingDate)||e.tmdbRatingDate<=0||e.tmdbRatingDate>8640000000000000))throw Error(t("text.invalid_tmdb_rating_date"));
 if(e.tmdbRatingSource!=null&&!['manual','TMDB'].includes(e.tmdbRatingSource))throw Error(t("text.unknown_tmdb_rating_source"));
 if(e.tmdbRatingSource==='TMDB'&&!validTmdbId(e.tmdbId))throw Error(t("text.missing_tmdb_id"));
 return tmdbFields(e);
}
function tmdbText(e){const value=tmdbRatingOf(e);return value===null?'':value.toFixed(1)}
function tmdbBadge(e){const value=tmdbText(e);return value?'<span class="imdb-badge tmdb-badge"><strong>TMDB</strong> '+value+'</span>':''}
function tmdbDetails(e){const f=tmdbFields(e);return f.tmdbRating===null?'':(f.tmdbRatingSource==='TMDB'?t("text.retrieved_from_tmdb"):t("text.entered_manually"))+(f.tmdbType?' · '+(f.tmdbType==='tv'?t("text.tv_series"):t("text.film")):'')+(f.tmdbRatingDate?' · '+new Date(f.tmdbRatingDate).toLocaleDateString(uiLocale()):'')}
function readTmdbInput(value,previous){
 const text=String(value??'').trim();
 if(!text)return tmdbFields(null);
 if(!/^\d{1,2}([.,]\d)?$/.test(text))throw Error(t("text.enter_a_tmdb_rating_of_0_10_with_at_most_one_decimal_place"));
 const n=Number(text.replace(',','.'));
 if(tmdbRatingOf({tmdbRating:n})===null)throw Error(t("text.enter_a_tmdb_rating_of_0_10"));
 if(n===tmdbRatingOf(previous))return tmdbFields(previous);
 return {...tmdbFields(null),tmdbRating:n,tmdbRatingDate:Date.now(),tmdbRatingSource:'manual'};
}

function classificationPatch(e,status,rating){
 const statusChanged=status!==statusOf(e)||!e.statusChanged;
 if(!statusChanged&&(status!=='done'||rating===ratingOf(e)))return null;
 const patch={status,active:status==='active',statusChanged:statusChanged?Date.now():e.statusChanged};
 if(status==='done')patch.rating=rating;
 return patch;
}
const categoryOf=e=>Array.isArray(e.categories)?e.categories:[];
const lengthText=m=>m===0?t("text.unknown_duration"):Number.isInteger(m)&&m>0?[Math.floor(m/60)?Math.floor(m/60)+t("text.h"):'',m%60?m%60+t("text.min"):''].filter(Boolean).join(' '):'';
const metaText=e=>[categoryOf(e).join(' / '),e.year===0?t("text.unknown_year"):e.year||'',lengthText(e.durationMinutes)].filter(Boolean).join(' · ');
const statusDate=e=>Number.isFinite(e.statusChanged)&&e.statusChanged>0?new Date(e.statusChanged).toLocaleDateString(uiLocale()):t("text.unknown_date");
const folded=s=>String(s??'').toLocaleLowerCase(uiLocale()).trim();
function knownClassificationDate(e){return Number.isFinite(e.statusChanged)&&e.statusChanged>0&&Number.isFinite(new Date(e.statusChanged).getTime())}
function matchesPeriod(e,period,now=Date.now()){
 if(period==='all')return true;
 if(statusOf(e)!=='done')return false;
 const known=knownClassificationDate(e);
 if(period==='unknown')return !known;
 if(!known)return false;
 const date=new Date(e.statusChanged);
 if(period==='last30')return e.statusChanged>=now-30*DAY&&e.statusChanged<=now;
 if(period==='last12'){const cutoff=new Date(now);cutoff.setFullYear(cutoff.getFullYear()-1);return e.statusChanged>=cutoff.getTime()&&e.statusChanged<=now}
 return String(date.getFullYear())===period;
}
function periodOptions(selected){
 const years=new Set(entries.filter(e=>statusOf(e)==='done'&&knownClassificationDate(e)).map(e=>String(new Date(e.statusChanged).getFullYear())));
 if(/^\d{4}$/.test(selected))years.add(selected);
 const choices=[['all',t("text.all_years")], ...[...years].sort((a,b)=>Number(b)-Number(a)).map(y=>[y,y]),['last30',t("text.last_30_days")],['last12',t("text.last_12_months")],['unknown',t("text.unknown_date")]];
 return choices.map(([v,label])=>`<option value="${v}" ${v===selected?'selected':''}>${label}</option>`).join('');
}
function findEntries(query,category,period='all',ratingMode=''){
 const q=folded(query),now=Date.now();
 const found=entries.filter(e=>matchesPeriod(e,period,now)&&(!category||categoryOf(e).includes(category))&&(!q||[e.title,e.service,e.note,...categoryOf(e)].some(t=>folded(t).includes(q))));
 if(ratingMode==='tmdb')return found.filter(e=>tmdbRatingOf(e)!==null).sort((a,b)=>tmdbRatingOf(b)-tmdbRatingOf(a)||(b.created||0)-(a.created||0));
 if(ratingMode==='imdb')return found.filter(e=>imdbRatingOf(e)!==null).sort((a,b)=>imdbRatingOf(b)-imdbRatingOf(a)||(b.created||0)-(a.created||0));
 if(ratingMode==='own')return found.filter(e=>ratingOf(e)!==null).sort((a,b)=>ratingOf(b)-ratingOf(a)||(b.created||0)-(a.created||0));
 return found;
}
function listEntries(){
 const now=Date.now(),visible=entries.filter(e=>(filter==='all'||statusOf(e)===filter)&&(filter!=='done'||matchesPeriod(e,listPeriod,now)));
 if(sort==='date')return visible;
 return visible.slice().sort((a,b)=>(a.service||'').localeCompare(b.service||'',uiLocale()));
}
const systemImage=()=> 'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#fff1b8"/><rect x="280" y="45" width="80" height="100" rx="8" fill="none" stroke="#66501c" stroke-width="6"/><path d="M295 70h50m-50 22h50m-50 22h35" stroke="#66501c" stroke-width="5"/><text x="320" y="220" text-anchor="middle" font-family="sans-serif" font-size="64" fill="#66501c">${escapeHTML(t("status.pending"))}</text><text x="320" y="270" text-anchor="middle" font-family="sans-serif" font-size="28" fill="#66501c">${escapeHTML(t("text.find_out_more_later"))}</text></svg>`);
function rowHTML(e){
 let src=e.photo?URL.createObjectURL(e.photo):systemImage();if(e.photo)listPhotoURLs.push(src);
 const id=escapeHTML(e.id),title=escapeHTML(e.title||t("text.untitled")),selecting=screen==='search'&&selectingSearch,selected=selectedEntries.has(e.id);
 const img=`<img src="${src}" loading="lazy" decoding="async" alt="${escapeHTML(t("text.photo_of_programme"))}">`;
 const thumb=selecting?`<div class="thumb-button selection-thumb">${img}<span class="selection-tick" aria-hidden="true">${selected?'✓':''}</span></div>`:`<button class="thumb-button" data-photo="${id}" aria-label="${escapeHTML(t("text.enlarge_image_for"))}${title}">${img}</button>`;
 return `<div class="entry entry-${statusOf(e)}${selecting?' selection-entry':''}" data-id="${id}" tabindex="0" role="${selecting?'checkbox':'button'}" ${selecting?`aria-checked="${selected}" aria-label="${escapeHTML(t("text.select"))}${title}"`:`aria-label="${escapeHTML(t("text.show_options_for"))}${title}"`}>${thumb}<div class="content"><strong>${title}</strong><small>${escapeHTML(e.service||t("text.unknown_service"))} · ${new Date(e.created).toLocaleDateString(uiLocale())}</small><small class="status-label">${labels[statusOf(e)]} · ${statusDate(e)}</small>${metaText(e)?`<small>${escapeHTML(metaText(e))}</small>`:''}${tmdbBadge(e)}${imdbBadge(e)}${screen==='search'&&searchRating==='own'?ratingIcons(ratingOf(e)):visibleRating(e)}${e.note?`<small>${escapeHTML(e.note)}</small>`:''}</div><span class="arrow">‹</span></div>${!selecting&&openRow===e.id?actionHTML(e.id):''}`;
}
// Keep searching in the entire in-memory index; render images and rows in batches.
function stopBatch(){if(activeBatch?.observer)activeBatch.observer.disconnect();activeBatch=null}
function batchMarkup(items,from,to,grouped,counts){
 let html='';
 for(let i=from;i<to;i++){
  const e=items[i],service=e.service||'';
  if(grouped&&(i===0||(items[i-1].service||'')!==service))html+=`<div class="group">${escapeHTML(service||t("text.unknown_service"))} (${counts.get(service)})</div>`;
  html+=rowHTML(e);
 }
 return html;
}
function startBatch(items,root,more,grouped,view){
 stopBatch();
 const counts=new Map();
 if(grouped)for(const e of items){const key=e.service||'';counts.set(key,(counts.get(key)||0)+1)}
 const state={items,root,more,grouped,view,counts,count:0,observer:null,scroller:resultsScroller()};
 activeBatch=state;
 more.onclick=()=>appendBatch(state);
 appendBatch(state,batchLimits[view]);
}
function appendBatch(state,target=state.count+BATCH_SIZE){
 if(state!==activeBatch)return;
 const end=Math.min(state.items.length,Math.max(state.count,target));
 if(end>state.count){
  const template=document.createElement('template');
  template.innerHTML=batchMarkup(state.items,state.count,end,state.grouped,state.counts);
  bindEntryRows(template.content);
  state.root.append(template.content);
  state.count=end;
  batchLimits[state.view]=Math.max(BATCH_SIZE,end);
 }
 const remaining=state.items.length-state.count;
 state.more.hidden=remaining===0;
 state.more.textContent=remaining>0?t("text.show_more")+Math.min(BATCH_SIZE,remaining)+t("text.of")+remaining+t("text.remaining"):'';
 if(state.observer){state.observer.disconnect();state.observer=null}
 if(remaining&&typeof IntersectionObserver==='function'){
  const observer=new IntersectionObserver(records=>{if(state===activeBatch&&state.observer===observer&&records.some(record=>record.isIntersecting))appendBatch(state)}, {root:state.scroller,rootMargin:'0px 0px 120px 0px'});
  state.observer=observer;
  observer.observe(state.more);
 }
}
function ensureRenderedRow(id){
 let row=findVisibleRow(id);
 if(row||!activeBatch||!id)return row;
 const index=activeBatch.items.findIndex(e=>e.id===id);
 if(index>=activeBatch.count){appendBatch(activeBatch,Math.ceil((index+1)/BATCH_SIZE)*BATCH_SIZE);row=findVisibleRow(id)}
 return row;
}
function renderList(){
 stopBatch();releaseListPhotos();
 const visible=listEntries();
 let html=`<div class="toolbar"><button class="${sort==='service'?'active':''}" data-sort="service">${escapeHTML(t("text.by_service"))}</button><button class="${sort==='date'?'active':''}" data-sort="date">${escapeHTML(t("text.newest_first"))}</button></div><div class="toolbar filters">${[['all',t("text.all")],['active',t("status.active")],['rest',t("status.rest")],['done',t("status.done")],['pending',t("status.pending")]].map(([k,v])=>`<button data-filter="${k}" class="${filter===k?'active':''}">${v}</button>`).join('')}</div>`;
 if(filter==='done')html+=`<div class="period-control"><label for="listPeriod">${escapeHTML(t("text.watched_during"))}</label><select id="listPeriod">${periodOptions(listPeriod)}</select></div>`;
 html+=`<div id="listItems"></div><button id="listMore" class="full secondary load-more" hidden>${escapeHTML(t("text.show_more_2"))}</button>`;
 app.innerHTML=reminderHTML()+html;bindReminder();
 if(!visible.length)$('listItems').innerHTML=`<div class="empty"><h2>${escapeHTML(t("text.no_entries_in_this_view"))}</h2><p>${escapeHTML(t("text.choose_a_different_filter_or_all_to_see_other_entries"))}</p></div>`;
 startBatch(visible,$('listItems'),$('listMore'),sort==='service','list');
 const reset=()=>{openRow=null;batchLimits.list=BATCH_SIZE;render();scrollTopOfView()};
 app.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{filter=b.dataset.filter;reset()});
 app.querySelectorAll('[data-sort]').forEach(b=>b.onclick=()=>{sort=b.dataset.sort;reset()});
 if($('listPeriod'))$('listPeriod').onchange=e=>{listPeriod=e.target.value;reset()};
}
function actionHTML(id){return `<div class="actions"><button class="secondary" data-edit="${escapeHTML(id)}">${escapeHTML(t("action.edit"))}</button><button class="danger" data-delete="${escapeHTML(id)}">${escapeHTML(t("action.delete"))}</button></div>`}
function bindActions(root){
 root.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>startEdit(b.dataset.edit));
 root.querySelectorAll('[data-delete]').forEach(b=>b.onclick=async()=>{
  if(confirm(t("text.delete_this_programme"))){
   const position=capturePosition();
   await transact('entries','readwrite',s=>s.delete(b.dataset.delete));
   await transact('entryEdits','readwrite',s=>s.delete(b.dataset.delete));
   await refresh();openRow=null;render();restorePosition(position);notify(t("text.programme_deleted"));
  }
 });
}
function toggleRowActions(row,forceOpen=false){
 const id=row.dataset.id,position=capturePosition(id),show=forceOpen||openRow!==id;
 for(const panel of app.querySelectorAll('.actions'))panel.remove();
 openRow=show?id:null;
 if(show){row.insertAdjacentHTML('afterend',actionHTML(id));bindActions(row.nextElementSibling)}
 restorePosition(position,show);
}
function bindEntryRows(root){
 root.querySelectorAll('.entry').forEach(el=>{
  if(el.classList.contains('selection-entry')){el.onclick=()=>toggleSelected(el.dataset.id);el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();toggleSelected(el.dataset.id)}};return}
  let x=0,y=0,suppressUntil=0;
  el.onclick=()=>{if(Date.now()>=suppressUntil)toggleRowActions(el)};
  el.onkeydown=e=>{if(e.target===el&&(e.key==='Enter'||e.key===' ')){e.preventDefault();toggleRowActions(el)}};
  el.addEventListener('touchstart',e=>{x=e.touches[0].clientX;y=e.touches[0].clientY},{passive:true});
  el.addEventListener('touchend',e=>{const t=e.changedTouches[0];if(x-t.clientX>55&&x-t.clientX>Math.abs(y-t.clientY)){e.preventDefault();suppressUntil=Date.now()+500;toggleRowActions(el,true)}},{passive:false});
 });
 root.querySelectorAll('[data-photo]').forEach(b=>b.onclick=event=>{event.stopPropagation();showPhoto(b.dataset.photo)});
 bindActions(root);
}
function renderSearch(){
 stopBatch();
 if(searchCategory&&!categories.includes(searchCategory))searchCategory='';
 if(searchRating==='imdb'&&!entries.some(e=>imdbRatingOf(e)!==null))searchRating='';
 app.innerHTML=`<div class="search-layout"><aside class="search-sidebar"><label class="sr-only" for="searchText">${escapeHTML(t("text.search_programmes"))}</label><input id="searchText" type="search" placeholder="${escapeHTML(t("text.search"))}" autocomplete="off" value="${escapeHTML(searchText)}"><div class="period-control search-period"><label for="searchPeriod">${escapeHTML(t("text.watched_during"))}</label><select id="searchPeriod">${periodOptions(searchPeriod)}</select><small class="muted">${escapeHTML(t("text.all_years_all_statuses"))}</small></div><div class="rating-filters"><button data-rating-filter="tmdb" class="category-button">${escapeHTML(t("text.tmdb_ratings"))}<span aria-hidden="true">↓</span></button>${entries.some(e=>imdbRatingOf(e)!==null)?`<button data-rating-filter="imdb" class="category-button imdb-filter">${escapeHTML(t("text.imdb_ratings"))}<span aria-hidden="true">↓</span></button>`:''}<button data-rating-filter="own" class="category-button">${escapeHTML(t("text.my_ratings"))}<span aria-hidden="true">↓</span></button></div><div class="search-categories"><button data-category="" class="category-button">${escapeHTML(t("text.all_categories"))}</button>${categories.map(c=>`<button data-category="${escapeHTML(c)}" class="category-button">${escapeHTML(c)}</button>`).join('')}</div></aside><section class="search-results" aria-label="${escapeHTML(t("text.search_results"))}"><div class="search-result-header"><p id="resultCount" class="muted" aria-live="polite"></p><button id="selectSearch" class="secondary" aria-pressed="${selectingSearch}">${selectingSearch?t("action.cancel"):t("action.select")}</button></div><div id="resultList"></div><button id="searchMore" class="full secondary load-more" hidden>${escapeHTML(t("text.show_more_2"))}</button></section>${selectingSearch?`<div class="selection-bar"><button id="shareSelected" aria-label="${escapeHTML(t("text.share_selected_entries"))}"><span class="share-glyph" aria-hidden="true">↥</span>${escapeHTML(t("text.share"))}</button><span id="selectionCount" aria-live="polite"></span><button class="secondary" id="selectAllResults">${escapeHTML(t("text.select_all"))}</button></div>`:''}</div>`;
 const buttons=[...app.querySelectorAll('[data-category]')],ratingButtons=[...app.querySelectorAll('[data-rating-filter]')];
 function update(reset=false){
  stopBatch();releaseListPhotos();
  if(reset){openRow=null;batchLimits.search=BATCH_SIZE;resultsScroller().scrollTop=0}
  const found=findEntries(searchText,searchCategory,searchPeriod,searchRating);
  $('resultCount').textContent=found.length+' '+(found.length===1?t("text.result"):t("text.results"));
  $('resultList').innerHTML=found.length?'':`<p class="muted">${escapeHTML(t("text.no_results"))}</p>`;
  buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.category===searchCategory)));
  ratingButtons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.ratingFilter===searchRating)));
  startBatch(found,$('resultList'),$('searchMore'),false,'search');
  updateSelectionUI();
 }
 $('selectSearch').onclick=()=>{const position=capturePosition();selectingSearch=!selectingSearch;selectedEntries.clear();openRow=null;renderSearch();restorePosition(position)};
 if($('shareSelected'))$('shareSelected').onclick=()=>prepareSelectedShare();
 if($('selectAllResults'))$('selectAllResults').onclick=()=>{const found=findEntries(searchText,searchCategory,searchPeriod,searchRating);const all=found.length&&found.every(e=>selectedEntries.has(e.id));for(const e of found){if(all)selectedEntries.delete(e.id);else selectedEntries.add(e.id)}updateSelectionUI()};
 $('searchText').addEventListener('input',e=>{searchText=e.target.value;update(true)});
 $('searchPeriod').onchange=e=>{searchPeriod=e.target.value;update(true)};
 buttons.forEach(b=>b.onclick=()=>{searchCategory=b.dataset.category;update(true)});
 ratingButtons.forEach(b=>b.onclick=()=>{searchRating=searchRating===b.dataset.ratingFilter?'':b.dataset.ratingFilter;update(true)});
 update();
}
function chooseRating(e,parent){
 return new Promise(resolve=>{
  let selected=ratingOf(e);
  const overlay=document.createElement('div');overlay.className='photo-overlay rating-overlay';
  overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-labelledby','ratingHeading');
  overlay.innerHTML=`<div class="photo-modal rating-modal"><div class="photo-head"><h2 id="ratingHeading">${escapeHTML(t("text.rate_the_programme"))}</h2></div><p class="muted">${escapeHTML(t("text.what_did_you_think_of"))}${escapeHTML(e.title||t("text.the_programme"))}?</p><div class="rating-options">${[-1,1,2,3,4,5,null].map(r=>`<button class="secondary rating-option" data-rating="${r===null?'none':r}" aria-label="${escapeHTML(r===null?t("text.no_rating"):t("text.rating")+ratingText(r))}" aria-pressed="${r===selected}">${r===null?t("text.no_rating"):ratingIcons(r)}</button>`).join('')}</div><button class="full" id="saveRating">${escapeHTML(t("text.save_as_watched"))}</button><button class="full secondary" id="cancelRating">${escapeHTML(t("action.cancel"))}</button></div>`;
  parent.inert=true;document.body.append(overlay);
  const options=[...overlay.querySelectorAll('[data-rating]')];
  let closed=false;
  const finish=value=>{if(closed)return;closed=true;overlay.remove();parent.inert=false;resolve(value)};
  options.forEach(button=>button.onclick=()=>{selected=button.dataset.rating==='none'?null:Number(button.dataset.rating);options.forEach(b=>b.setAttribute('aria-pressed',String(b===button)))});
  overlay.querySelector('#saveRating').onclick=()=>finish(selected);
  overlay.querySelector('#cancelRating').onclick=()=>finish(undefined);
  overlay.onclick=ev=>{if(ev.target===overlay)finish(undefined)};
  overlay.addEventListener('keydown',ev=>{if(ev.key==='Escape'){ev.preventDefault();finish(undefined)}});
  options.find(b=>b.getAttribute('aria-pressed')==='true')?.focus();
 });
}
function showPhoto(id){
 let e=entries.find(e=>e.id===id);if(!e)return;let url=e.photo?URL.createObjectURL(e.photo):systemImage();
 let overlay=document.createElement('div');overlay.className='photo-overlay';
 overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label',t("text.enlarged_programme_image"));
 overlay.innerHTML=`<div class="photo-modal"><div class="photo-head"><strong>${escapeHTML(e.title||t("text.programme_image"))}</strong><button class="secondary" id="closePhoto">${escapeHTML(t("text.close"))}</button></div><img src="${url}" alt="${escapeHTML(t("text.programme_image"))}"><p>${escapeHTML(e.service||t("text.unknown_service"))}${metaText(e)?'<br>'+escapeHTML(metaText(e)):''}</p><p id="photoStatusDate" class="muted">${escapeHTML(t("text.status_changed"))}${statusDate(e)}</p><div id="photoRating">${visibleRating(e)}</div>${tmdbBadge(e)?`<div class="photo-imdb">${tmdbBadge(e)}<small class="muted">${escapeHTML(tmdbDetails(e))}</small></div>`:''}${imdbBadge(e)?`<div class="photo-imdb">${imdbBadge(e)}<small class="muted">${escapeHTML(imdbDetails(e))}</small></div>`:''}<div class="status-grid">${Object.entries(labels).map(([k,v])=>`<button class="status-${k}" data-status="${k}" aria-pressed="${statusOf(e)===k}">${escapeHTML(t("text.mark_as"))}${v}</button>`).join('')}</div><button class="full secondary" id="sharePhoto">${escapeHTML(t("action.share"))}</button></div>`;
 document.body.append(overlay);let busy=false;
 const close=()=>{if(busy)return;if(url.startsWith('blob:'))URL.revokeObjectURL(url);overlay.remove()};
 overlay.querySelector('#closePhoto').onclick=close;
 const buttons=[...overlay.querySelectorAll('[data-status]')];
 buttons.forEach(btn=>btn.onclick=async()=>{
  if(busy)return;busy=true;buttons.forEach(b=>b.disabled=true);
  try{
   const status=btn.dataset.status;
   const rating=status==='done'?await chooseRating(e,overlay):undefined;
   if(status==='done'&&rating===undefined)return; // Avbryt changes neither status nor rating.
   const patch=classificationPatch(e,status,rating);
   if(!patch)return;
   await transact('entryEdits','readwrite',s=>s.put({...entryEdits.get(id),id,...patch}));
   await refresh();e=entries.find(x=>x.id===id);
   buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.status===statusOf(e))));
   overlay.querySelector('#photoStatusDate').textContent=t("text.status_changed")+statusDate(e);
   overlay.querySelector('#photoRating').innerHTML=visibleRating(e);
   openRow=null;renderKeepingPosition(id);
  }catch(err){console.error(err);notify(t("text.could_not_save_status_or_rating"))}
  finally{busy=false;buttons.forEach(b=>b.disabled=false);if(overlay.isConnected)btn.focus({preventScroll:true})}
 });
 overlay.querySelector('#sharePhoto').onclick=()=>shareEntry(e);
 overlay.onclick=ev=>{if(ev.target===overlay)close()};
 overlay.querySelector('#closePhoto').focus();
}
async function shareEntry(e){const text=[e.title||t("text.programme_recommendation"),e.service||t("text.unknown_service"),metaText(e),tmdbText(e)?'TMDB: '+tmdbText(e):'',imdbText(e)?'IMDb: '+imdbText(e):'',statusOf(e)==='done'&&ratingOf(e)!==null?t("text.rating_2")+ratingShareText(ratingOf(e)):'',e.note].filter(Boolean).join(' – ');try{let file=e.photo?new File([e.photo],'VadSagJag.'+(e.photo.type==='image/png'?'png':e.photo.type==='image/webp'?'webp':'jpg'),{type:e.photo.type}):null;if(file&&navigator.canShare?.({files:[file],text}))await navigator.share({files:[file],text});else if(navigator.share){if(file&&!confirm(t("text.image_sharing_is_not_supported_here_share_text_only")))return;await navigator.share({text})}else{await navigator.clipboard.writeText(text);notify(t("text.text_copied_paste_it_into_messages"))}}catch(err){if(err.name!=='AbortError')notify(t("text.could_not_share_programme"))}}
function updateChrome(){
 document.documentElement.lang=uiLanguage();
 const texts={navListLabel:'nav.list',navTopLabel:'nav.top',navMenuLabel:'nav.menu'};
 for(const [id,key] of Object.entries(texts)){const node=$(id);if(node)node.textContent=t(key)}
 for(const [id,key] of Object.entries({back:'nav.back',searchBtn:'nav.search',menuBtn:'nav.menu',fab:'nav.add',navTop:'nav.topAria'}))$(id)?.setAttribute('aria-label',t(key));
}
function renderLanguage(){
 const options=[['auto',t('language.auto')],['sv',t('language.optionSv')],['en',t('language.optionEn')]];
 app.innerHTML=`<div class="panel"><h2>${escapeHTML(t('menu.language'))}</h2><p>${escapeHTML(t('language.help'))}</p><label class="field" for="languageChoice">${escapeHTML(t('menu.language'))}</label><select id="languageChoice">${options.map(([value,label])=>`<option value="${value}" ${value===languageChoice?'selected':''}>${escapeHTML(label)}</option>`).join('')}</select><p class="muted" aria-live="polite">${escapeHTML(t('language.current',{language:t('language.'+uiLanguage())}))}</p><button id="languageBack" class="full secondary">${escapeHTML(t('text.back_to_menu'))}</button></div>`;
 $('languageChoice').onchange=e=>{const saved=saveLanguageChoice(e.target.value);render();notify(t(saved?'language.saved':'language.error'))};
 $('languageBack').onclick=()=>navigate('menu');
}
function renderMenu(){app.innerHTML=`<p class="muted">${escapeHTML(t("text.choose_what_you_would_like_to_do"))}</p><button class="menu-item" id="manage">${escapeHTML(t("text.manage_services"))}<span>›</span></button><button class="menu-item" id="manageCategories">${escapeHTML(t("text.manage_categories"))}<span>›</span></button><button class="menu-item" id="manageEntries">${escapeHTML(t("text.manage_entries"))}<span>›</span></button><button class="menu-item" id="add">${escapeHTML(t("text.add_new_entry"))}<span>›</span></button><button class="menu-item" id="backup">${escapeHTML(t("text.back_up"))}<span>›</span></button><button class="menu-item" id="importShare">${escapeHTML(t("text.import_shared_entries"))}<span>›</span></button><button class="menu-item" id="dataInfo">${escapeHTML(t("text.database_information"))}<span>›</span></button><button class="menu-item" id="languageMenu">${escapeHTML(t("menu.language"))}<span>›</span></button><button class="menu-item" id="help">${escapeHTML(t("text.help"))}<span>›</span></button><button class="menu-item" id="about">${escapeHTML(t("text.about_the_app"))}<span>›</span></button>`;$('manage').onclick=()=>navigate('services');$('manageCategories').onclick=()=>navigate('categories');$('manageEntries').onclick=()=>navigate('list');$('add').onclick=startNew;$('backup').onclick=()=>navigate('backup');$('dataInfo').onclick=()=>navigate('data');$('importShare').onclick=()=>navigate('shareImport');$('languageMenu').onclick=()=>navigate('language');$('help').onclick=()=>navigate('help');$('about').onclick=()=>navigate('about')}
function renderServices(){app.innerHTML=`<div class="panel"><p class="muted">${escapeHTML(t("text.add_your_own_channels_and_streaming_services"))}</p>${services.map(s=>`<div class="service-row"><strong>${escapeHTML(s)}</strong><button class="danger" data-remove="${escapeHTML(s)}" aria-label="${escapeHTML(t("text.delete"))}${escapeHTML(s)}">${escapeHTML(t("action.delete"))}</button></div>`).join('')}<label class="field" for="serviceName">${escapeHTML(t("text.new_service"))}</label><input id="serviceName" placeholder="${escapeHTML(t("text.e_g_viaplay"))}" maxlength="70"><button class="full" id="addService">${escapeHTML(t("text.add_service"))}</button></div>`;$('addService').onclick=async()=>{let name=$('serviceName').value.trim();if(!name)return notify(t("text.enter_the_service_name"));if(services.some(s=>s.toLowerCase()===name.toLowerCase()))return notify(t("text.the_service_already_exists"));await transact('services','readwrite',s=>s.put({name}));await refresh();render()};app.querySelectorAll('[data-remove]').forEach(b=>b.onclick=async()=>{let name=b.dataset.remove;if(entries.some(e=>e.service===name))return notify(t("text.the_service_is_used_by_saved_entries"));if(confirm(t("text.delete")+name+'?')){await transact('services','readwrite',s=>s.delete(name));await refresh();render()}})}
function renderCategories(){
 app.innerHTML=`<div class="panel"><p class="muted">${escapeHTML(t("text.add_your_own_categories_an_entry_can_have_up_to_two"))}</p>${categories.map(c=>`<div class="service-row category-row"><strong>${escapeHTML(c)}</strong><button class="danger" data-remove-category="${escapeHTML(c)}">${escapeHTML(t("action.delete"))}</button></div>`).join('')}<label class="field" for="categoryName">${escapeHTML(t("text.new_category"))}</label><input id="categoryName" maxlength="70" placeholder="${escapeHTML(t("text.e_g_historical_drama"))}"><button class="full" id="addCategory">${escapeHTML(t("text.add_category"))}</button></div>`;
 $('addCategory').onclick=async()=>{const name=$('categoryName').value.trim();if(!name)return notify(t("text.enter_the_category_name"));if(categories.some(c=>folded(c)===folded(name)))return notify(t("text.the_category_already_exists"));try{await transact('categories','readwrite',s=>s.put({name}));await refresh();render()}catch(err){notify(t("text.could_not_save_category"))}};
 app.querySelectorAll('[data-remove-category]').forEach(b=>b.onclick=async()=>{const name=b.dataset.removeCategory;if(entries.some(e=>categoryOf(e).includes(name)))return notify(t("text.the_category_is_used_by_saved_entries"));if(confirm(t("text.delete")+name+'?')){try{await transact('categories','readwrite',s=>s.delete(name));await refresh();render()}catch(err){notify(t("text.could_not_delete_category"))}}});
}
function startNew(){editReturn='list';editPosition=null;releasePreview();editing=null;draftStatus='rest';draft={title:'',service:services[0]||'',note:'',categories:[],year:null,durationMinutes:null,...imdbFields(null),...tmdbFields(null)};photoBlob=null;photoURL=null;navigate('capture')}
function startEdit(id){editReturn=screen==='search'?'search':'list';editPosition=capturePosition(id);releasePreview();editing=entries.find(e=>e.id===id);draftStatus=statusOf(editing);draft={title:editing.title||'',service:editing.service||'',note:editing.note||'',categories:categoryOf(editing),year:editing.year??null,durationMinutes:editing.durationMinutes??null,...imdbFields(editing),...tmdbFields(editing)};photoBlob=editing.photo;photoURL=photoBlob?URL.createObjectURL(photoBlob):null;navigate('edit')}
function renderCapture(){app.innerHTML=`<div class="panel"><h2>${escapeHTML(t("text.add_image"))}</h2><p>${escapeHTML(t("text.make_sure_the_programme_title_is_visible_in_the_photo_you_can_cro"))}</p><button class="full" id="take">${escapeHTML(t("text.take_a_new_photo"))}</button><button class="full secondary" id="choosePhoto">${escapeHTML(t("text.choose_from_photo_library"))}</button><button class="full secondary" id="skipPhoto">${escapeHTML(t("text.add_without_photo_to_investigate"))}</button><button class="full secondary" id="cancel">${escapeHTML(t("action.cancel"))}</button></div>`;$('take').onclick=()=>{$('cameraInput').value='';$('cameraInput').click()};$('choosePhoto').onclick=()=>{$('libraryInput').value='';$('libraryInput').click()};$('skipPhoto').onclick=()=>{releasePreview();photoBlob=null;draftStatus='pending';if(!editing)draft.service='';navigate('edit')};$('cancel').onclick=()=>editing?navigate('edit'):navigate('list')}
async function onPhotoSelected(e){let file=e.target.files?.[0];if(!file)return;try{if(cropSource?.close)cropSource.close();cropSource=await createImageBitmap(file);cropRect=null;navigate('crop')}catch(err){console.error(err);notify(t("text.could_not_read_the_image_try_another_photo"))}}
$('cameraInput').addEventListener('change',onPhotoSelected);
$('libraryInput').addEventListener('change',onPhotoSelected);
function renderCrop(){
 app.innerHTML=`<section class="crop-screen" id="cropScreen"><h2>${escapeHTML(t("text.choose_image_area"))}</h2><p class="muted">${escapeHTML(t("text.drag_the_frame_to_move_it_drag_any_of_the_four_yellow_corners_to_"))}</p><div class="crop-wrap" id="cropWrap"><div class="crop-stage" id="cropStage"><img id="cropImg" alt="${escapeHTML(t("text.photo_to_crop"))}"><div class="crop-selection" id="selection" hidden><span class="crop-handle nw" data-corner="nw"></span><span class="crop-handle ne" data-corner="ne"></span><span class="crop-handle sw" data-corner="sw"></span><span class="crop-handle se" data-corner="se"></span></div></div></div><div class="crop-bottom"><button id="usePhoto" disabled>${escapeHTML(t("text.use_image"))}</button><button class="secondary" id="retake">${escapeHTML(t("text.choose_another_image"))}</button></div></section>`;
 const stage=$('cropStage'),selection=$('selection'),img=$('cropImg'),use=$('usePhoto'),cropScreen=$('cropScreen');
 let start=null,previousW=0,previousH=0;
 cropRect=null;
 // Only intercept gestures inside the crop screen; leave page zoom elsewhere available.
 for(const type of ['gesturestart','gesturechange','gestureend'])cropScreen.addEventListener(type,e=>e.preventDefault(),{passive:false});
 stage.style.width=`min(100%, ${46*cropSource.width/cropSource.height}dvh)`;
 function syncCrop(){
  const {width:w,height:h}=stage.getBoundingClientRect();
  if(!w||!h)return false;
  if(!cropRect){
   const rw=w*.88,rh=h*.76;
   cropRect={x:(w-rw)/2,y:(h-rh)/2,w:rw,h:rh};
  }else if(previousW!==w||previousH!==h){
   cropRect={x:cropRect.x*w/previousW,y:cropRect.y*h/previousH,w:cropRect.w*w/previousW,h:cropRect.h*h/previousH};
   start=null;
  }
  previousW=w;previousH=h;
  return true;
 }
 function drawCrop(){
  Object.assign(selection.style,{left:cropRect.x/previousW*100+'%',top:cropRect.y/previousH*100+'%',width:cropRect.w/previousW*100+'%',height:cropRect.h/previousH*100+'%'});
 }
 let canvas=document.createElement('canvas');canvas.width=cropSource.width;canvas.height=cropSource.height;canvas.getContext('2d').drawImage(cropSource,0,0);
 img.onload=()=>{if(!stage.isConnected||!syncCrop())return;drawCrop();selection.hidden=false;use.disabled=false};
 img.src=canvas.toDataURL('image/jpeg',.8);
 selection.addEventListener('pointerdown',e=>{
  if(start||use.disabled||e.button!==0||!syncCrop())return;
  e.preventDefault();start={x:e.clientX,y:e.clientY,rect:{...cropRect},corner:e.target.dataset.corner,pointer:e.pointerId};
  selection.setPointerCapture(e.pointerId);
 });
 selection.addEventListener('pointermove',e=>{
  if(!start||e.pointerId!==start.pointer)return;
  e.preventDefault();
  if(!syncCrop()||!start)return;
  const w=previousW,h=previousH,dx=e.clientX-start.x,dy=e.clientY-start.y,r=start.rect;
  cropRect=start.corner?dragCorner(r,start.corner,dx,dy,w,h):{...r,x:Math.max(0,Math.min(w-r.w,r.x+dx)),y:Math.max(0,Math.min(h-r.h,r.y+dy))};
  drawCrop();
 });
 for(const type of ['pointerup','pointercancel','lostpointercapture'])selection.addEventListener(type,e=>{if(start?.pointer===e.pointerId)start=null});
 $('retake').onclick=()=>navigate('capture');
 use.onclick=async()=>{
  if(use.disabled||!syncCrop())return;
  use.disabled=true;
  const sx=cropRect.x/previousW*cropSource.width,sy=cropRect.y/previousH*cropSource.height,sw=cropRect.w/previousW*cropSource.width,sh=cropRect.h/previousH*cropSource.height;
  let scale=Math.min(1,1100/sw),out=document.createElement('canvas');out.width=Math.max(1,Math.round(sw*scale));out.height=Math.max(1,Math.round(sh*scale));out.getContext('2d').drawImage(cropSource,sx,sy,sw,sh,0,0,out.width,out.height);
  photoBlob=await new Promise(r=>out.toBlob(r,'image/jpeg',.83));
  if(!photoBlob){use.disabled=false;notify(t("text.could_not_save_image"));return}
  releasePreview();photoURL=URL.createObjectURL(photoBlob);cropSource.close?.();navigate('edit');
 };
}
function dragCorner(r,corner,dx,dy,w,h){
 const east=corner.includes('e'),south=corner.includes('s'),ax=east?r.x:r.x+r.w,ay=south?r.y:r.y+r.h;
 const maxW=east?w-ax:ax,maxH=south?h-ay:ay;
 const nw=Math.min(maxW,Math.max(Math.min(32,maxW),r.w+(east?dx:-dx)));
 const nh=Math.min(maxH,Math.max(Math.min(32,maxH),r.h+(south?dy:-dy)));
 return {x:east?ax:ax-nw,y:south?ay:ay-nh,w:nw,h:nh};
}
const yearLimit=()=>new Date().getFullYear()+5;
function categoryOptions(selected){return `<option value="">${escapeHTML(t("text.no_category"))}</option>`+categories.map(c=>`<option value="${escapeHTML(c)}" ${selected===c?'selected':''}>${escapeHTML(c)}</option>`).join('')}
function yearOptions(year){return `<option value="">${escapeHTML(t("text.choose_year"))}</option><option value="0" `+(year===0?'selected':'')+`>${escapeHTML(t("text.unknown_year"))}</option>`+Array.from({length:yearLimit()-1879},(_,i)=>yearLimit()-i).map(y=>`<option value="${y}" ${year===y?'selected':''}>${y}</option>`).join('')}
function durationOptions(value,max,unit){return Array.from({length:max+1},(_,i)=>`<option value="${i}" ${i===value?'selected':''}>${i} ${unit}</option>`).join('')}
function readDetails(){
 const y=$('releaseYear').value,h=$('durationHours').value,m=$('durationMins').value;
 const cats=[$('category1').value,$('category2').value].filter(Boolean);
 return {categories:[...new Set(cats)],year:y===''?null:Number(y),durationMinutes:h===''?null:h==='unknown'?0:Number(h)*60+Number(m)};
}
function renderEdit(){let e=editing;app.innerHTML=`<div class="panel">${photoURL?`<img class="preview" src="${photoURL}" alt="${escapeHTML(t("text.cropped_programme_image"))}">`:`<img class="preview" src="${systemImage()}" alt="${escapeHTML(t("text.to_investigate_placeholder"))}">`}<button class="full secondary" id="changePhoto">📷 ${photoURL?t("text.change_image"):t("text.choose_image")}</button><label class="field" for="title">${escapeHTML(t("text.title_optional"))}</label><input id="title" maxlength="150" placeholder="${escapeHTML(t("text.programme_title"))}" value="${escapeHTML(draft.title)}"><label class="field" for="service">${escapeHTML(t("text.service"))}</label><select id="service"><option value="" ${!draft.service?'selected':''}>${escapeHTML(t("text.unknown_service"))}</option>${services.map(s=>`<option value="${escapeHTML(s)}" ${draft.service===s?'selected':''}>${escapeHTML(s)}</option>`).join('')}</select><button class="full secondary" id="inlineService">${escapeHTML(t("text.add_a_new_service"))}</button><div id="inlineServicePanel" class="hint hidden"><label class="field" for="newInlineService">${escapeHTML(t("text.new_service_name"))}</label><input id="newInlineService" maxlength="70" placeholder="${escapeHTML(t("text.e_g_viaplay"))}"><div class="row"><button id="saveInlineService">${escapeHTML(t("text.add"))}</button><button class="secondary" id="cancelInlineService">${escapeHTML(t("action.cancel"))}</button></div></div><label class="field" for="category1">${escapeHTML(t("text.category_1"))}</label><select id="category1">${categoryOptions(draft.categories?.[0])}</select><label class="field" for="category2">${escapeHTML(t("text.category_2_optional"))}</label><select id="category2">${categoryOptions(draft.categories?.[1])}</select><label class="field" for="releaseYear">${escapeHTML(t("text.release_year"))}</label><select id="releaseYear">${yearOptions(draft.year)}</select><label class="field" for="durationHours">${escapeHTML(t("text.duration"))}</label><div class="row duration-row"><select id="durationHours" aria-label="${escapeHTML(t("text.hours"))}"><option value="">${escapeHTML(t("text.choose_duration"))}</option><option value="unknown" ${draft.durationMinutes===0?'selected':''}>${escapeHTML(t("text.unknown_duration"))}</option>${durationOptions(draft.durationMinutes>0?Math.floor(draft.durationMinutes/60):null,24,t("text.h_2"))}</select><select id="durationMins" aria-label="${escapeHTML(t("text.minutes"))}">${durationOptions(draft.durationMinutes>0?draft.durationMinutes%60:0,59,t("text.min_2"))}</select></div><p class="muted">${escapeHTML(t("text.enter_a_year_and_duration_or_choose_unknown_for_to_investigate_th"))}</p><label class="field" for="tmdbRatingInput">${escapeHTML(t("text.tmdb_rating_optional"))}</label><div class="row imdb-edit"><input id="tmdbRatingInput" inputmode="decimal" maxlength="4" placeholder="0–10" value="${tmdbText(draft)}"><button id="fetchTmdb" class="secondary" type="button">${escapeHTML(t("text.get_rating"))}</button></div><p id="tmdbDraftInfo" class="muted">${escapeHTML(tmdbDetails(draft)||t("text.enter_manually_or_retrieve_from_tmdb"))}</p><details class="legacy-rating" ${imdbRatingOf(draft)!==null?'open':''}><summary>${escapeHTML(t("text.imdb_rating_manual"))}</summary><label class="field" for="imdbRatingInput">${escapeHTML(t("text.imdb_rating_optional"))}</label><input id="imdbRatingInput" inputmode="decimal" maxlength="4" placeholder="1–10" value="${imdbText(draft)}"><p id="imdbDraftInfo" class="muted">${escapeHTML(imdbDetails(draft)||t("text.enter_manually_previous_imdb_ratings_are_retained"))}</p></details><label class="field" for="note">${escapeHTML(t("text.notes_optional"))}</label><textarea id="note" placeholder="${escapeHTML(t("text.e_g_season_2_episode_4"))}">${escapeHTML(draft.note)}</textarea><button class="full" id="save">${escapeHTML(t("action.save"))}</button><button class="full secondary" id="abort">${escapeHTML(t("action.cancel"))}</button></div>`;
 const limitCategoryChoices=()=>{for(const [id,other] of [['category1','category2'],['category2','category1']])for(const opt of $(id).options)opt.disabled=!!opt.value&&opt.value===$(other).value};
 $('category1').onchange=limitCategoryChoices;$('category2').onchange=limitCategoryChoices;limitCategoryChoices();
 const durationState=()=>{$('durationMins').disabled=$('durationHours').value==='unknown'||$('durationHours').value===''};$('durationHours').onchange=durationState;durationState();
 const remember=()=>{let input=$('imdbRatingInput');try{const info=readImdbInput(input.value,draft);input=$('tmdbRatingInput');const tmdb=readTmdbInput(input.value,draft);draft={title:$('title').value,service:$('service').value,note:$('note').value,...readDetails(),...info,...tmdb};return true}catch(err){notify(err.message);if(input.id==='imdbRatingInput')input.closest('details').open=true;input.focus();return false}};
 $('imdbRatingInput').oninput=()=>{try{const info=readImdbInput($('imdbRatingInput').value,draft);$('imdbDraftInfo').textContent=imdbDetails(info)||t("text.enter_manually_previous_imdb_ratings_are_retained")}catch(err){$('imdbDraftInfo').textContent=err.message}};
 $('tmdbRatingInput').oninput=()=>{try{const info=readTmdbInput($('tmdbRatingInput').value,draft);$('tmdbDraftInfo').textContent=tmdbDetails(info)||t("text.enter_manually_or_retrieve_from_tmdb")}catch(err){$('tmdbDraftInfo').textContent=err.message}};
 $('fetchTmdb').onclick=()=>{if(!$('title').value.trim())return notify(t("text.enter_a_title_to_get_a_tmdb_rating"));if(!remember())return;openTmdbLookup(draft.title,draft.year,fields=>{if(screen!=='edit'||!$('tmdbRatingInput'))return;draft={...draft,...fields};$('tmdbRatingInput').value=tmdbText(draft);$('tmdbDraftInfo').textContent=tmdbDetails(draft)})};
 $('changePhoto').onclick=()=>{if(remember())navigate('capture')};$('abort').onclick=()=>{releasePreview();navigate(editReturn,editPosition);editing=null;editPosition=null};
 $('inlineService').onclick=()=>{$('inlineServicePanel').classList.remove('hidden');$('newInlineService').focus()};
 $('cancelInlineService').onclick=()=>{$('inlineServicePanel').classList.add('hidden')};
 $('saveInlineService').onclick=async()=>{let name=$('newInlineService').value.trim();if(!name)return notify(t("text.enter_the_service_name"));if(services.some(s=>s.toLowerCase()===name.toLowerCase()))return notify(t("text.the_service_already_exists"));if(!remember())return;try{await transact('services','readwrite',s=>s.put({name}));await refresh();draft.service=name;renderEdit();notify(t("text.service_added"))}catch(err){notify(t("text.could_not_add_service"))}};
 $('save').onclick=async()=>{if(!remember())return;if(!draft.service&&draftStatus!=='pending'&&(!e||e.service))return notify(t("text.choose_a_service"));if(!photoBlob&&!draft.title.trim())return notify(t("text.enter_a_title_for_a_programme_without_a_photo"));if(draftStatus!=='pending'&&draft.year===null)return notify(t("text.choose_a_release_year_or_unknown_year"));if(draftStatus!=='pending'&&draft.durationMinutes===null)return notify(t("text.choose_a_duration_or_unknown_duration"));if($('durationHours').value==='0'&&$('durationMins').value==='0')return notify(t("text.choose_a_duration_greater_than_zero_or_unknown_duration"));let obj={id:e?.id||uid(),title:draft.title.trim(),service:draft.service,note:draft.note.trim(),photo:photoBlob||null,status:draftStatus,active:draftStatus==='active',created:e?.created||Date.now(),categories:draft.categories,year:draft.year,durationMinutes:draft.durationMinutes,statusChanged:!e||draftStatus!==statusOf(e)?Date.now():e.statusChanged??null,rating:ratingOf(e),...imdbFields(draft),...tmdbFields(draft)};let btn=$('save');btn.disabled=true;try{if(e && photoBlob===e.photo){await transact('entryEdits','readwrite',s=>s.put({...entryEdits.get(e.id),id:e.id,title:obj.title,service:obj.service,note:obj.note,status:obj.status,active:obj.active,categories:obj.categories,year:obj.year,durationMinutes:obj.durationMinutes,statusChanged:obj.statusChanged,rating:obj.rating,...imdbFields(obj),...tmdbFields(obj)}));}else{await new Promise((resolve,reject)=>{let tx=db.transaction(['entries','entryEdits'],'readwrite');tx.objectStore('entries').put(obj);if(e)tx.objectStore('entryEdits').delete(e.id);tx.oncomplete=()=>{markChanged();resolve()};tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error)})}await refresh();editing=null;releasePreview();photoBlob=null;if(!e||filter!=='all'&&filter!==draftStatus)filter=draftStatus;const position=editPosition;editPosition=null;
 navigate(editReturn,position);if(!e)positionNewEntry(obj.id);
 if(e&&editReturn==='search'&&!findVisibleRow(obj.id))notify(t("text.saved_the_entry_no_longer_matches_the_search"));
 else if(e&&editReturn==='list'&&!findVisibleRow(obj.id))notify(t("text.saved_the_entry_no_longer_matches_this_view"));
 else notify(t("text.saved"))}catch(err){btn.disabled=false;console.error(err);notify(err?.name==='QuotaExceededError'?t("text.storage_is_full_your_previous_entry_is_still_saved"):t("text.could_not_save_try_again"))}}}
function blobToDataURL(blob){return new Promise((resolve,reject)=>{let r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(blob)})}
function dataURLToBlob(value){if(typeof value!=='string'||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value))throw Error(t("text.invalid_image_in_backup"));let parts=value.split(','),bytes=atob(parts[1]),array=new Uint8Array(bytes.length);for(let i=0;i<bytes.length;i++)array[i]=bytes.charCodeAt(i);return new Blob([array],{type:parts[0].slice(5).split(';')[0]})}
async function exportBackup(){let button=$('exportBackup');button.disabled=true;try{await refresh();let snapshot=Math.max(Date.now(),reminder.changed);let all=entries,allServices=await transact('services','readonly',s=>s.getAll());let saved=[];for(let e of all){saved.push({id:e.id,title:e.title||'',service:e.service||'',note:e.note||'',status:statusOf(e),active:statusOf(e)==='active',created:e.created,categories:categoryOf(e),year:e.year??null,durationMinutes:e.durationMinutes??null,statusChanged:e.statusChanged??null,rating:ratingOf(e),...imdbExportFields(e),...tmdbExportFields(e),photo:e.photo?await blobToDataURL(e.photo):null})}let backup={format:'VadSagJag-backup',version:2,categories:[...categories],exported:new Date().toISOString(),services:allServices.map(x=>x.name),entries:saved};let file=new File([JSON.stringify(backup)],'VadSagJag-sakerhetskopia-'+new Date().toISOString().slice(0,10)+'.json',{type:'application/json'});if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:t("text.vads_gjag_backup")})}else{let url=URL.createObjectURL(file),a=document.createElement('a');a.href=url;a.download=file.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);notify(t("text.backup_downloaded"))}backupExported(snapshot)}catch(err){if(err?.name!=='AbortError'){console.error(err);notify(t("text.could_not_export_backup"))}}finally{if($('exportBackup'))$('exportBackup').disabled=false}}
async function importBackup(file){let btn=$('importButton');btn.disabled=true;try{let data=JSON.parse(await file.text());if(data?.format!=='VadSagJag-backup'||![1,2].includes(data.version)||!Array.isArray(data.entries)||!Array.isArray(data.services))throw Error(t("text.unrecognised_file_format"));if(data.entries.length>20000||data.services.length>1000)throw Error(t("text.too_many_entries"));let names=[];for(let name of data.services){if(typeof name!=='string'||!name.trim()||name.length>70)throw Error(t("text.invalid_service"));names.push(name)}let catNames=data.version===1?[...defaultCategories]:data.categories;
 if(!Array.isArray(catNames)||catNames.length>1000||catNames.some(c=>typeof c!=='string'||!c.trim()||c.length>70))throw Error(t("text.invalid_categories"));
 catNames=[...new Set(catNames)];
 let restored=[];for(let e of data.entries){if(!e||typeof e.id!=='string'||!e.id||typeof e.title!=='string'||typeof e.service!=='string'||typeof e.note!=='string'||!Number.isFinite(e.created)||e.title.length>150||e.note.length>100000)throw Error(t("text.invalid_entry"));let cats=data.version===2?e.categories??[]:[],year=data.version===2?e.year??null:null,duration=data.version===2?e.durationMinutes??null:null,changed=data.version===2?e.statusChanged??null:null,rating=e.rating??null;
 if(!validRating(rating))throw Error(t("text.invalid_rating"));
 if(!Array.isArray(cats)||cats.length>2||new Set(cats).size!==cats.length||cats.some(c=>typeof c!=='string'||!c.trim()||c.length>70))throw Error(t("text.invalid_category_in_entry"));
 if(year!==null&&(!Number.isInteger(year)||year!==0&&(year<1880||year>9999)))throw Error(t("text.invalid_year"));
 if(duration!==null&&(!Number.isInteger(duration)||duration<0||duration>1499))throw Error(t("text.invalid_duration"));
 if(changed!==null&&(!Number.isFinite(changed)||changed<=0||changed>8640000000000000))throw Error(t("text.invalid_status_date"));
 for(const c of cats)if(!catNames.includes(c))catNames.push(c);
 restored.push({...importImdbFields(e),...importTmdbFields(e),categories:cats,year,durationMinutes:duration,statusChanged:changed,rating,id:e.id,title:e.title,service:e.service,note:e.note,status:statusOf(e),active:statusOf(e)==='active',created:e.created,photo:e.photo===null?null:dataURLToBlob(e.photo)});if(e.service&&!names.includes(e.service))names.push(e.service)}if(new Set(restored.map(x=>x.id)).size!==restored.length)throw Error(t("text.duplicate_entries_in_backup"));if(!confirm(t("text.restore")+restored.length+t("text.programmes_this_replaces_all_programmes_services_and_categories_c")))return;
 await new Promise((resolve,reject)=>{let tx=db.transaction(['entries','services','entryEdits','categories'],'readwrite');tx.objectStore('entries').clear();tx.objectStore('services').clear();tx.objectStore('entryEdits').clear();tx.objectStore('categories').clear();for(const name of catNames)tx.objectStore('categories').put({name});for(let name of names)tx.objectStore('services').put({name});for(let e of restored)tx.objectStore('entries').put(e);tx.oncomplete=()=>{markChanged();resolve()};tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error(t("text.import_cancelled")))});await refresh();navigate('list');notify(t("text.backup_restored"))}catch(err){console.error(err);notify(t("text.import_failed")+(err?.message||t("text.unknown_error"))+t("text.previous_data_should_remain_intact"))}finally{if($('importButton'))$('importButton').disabled=false}}
/* Sharing is additive and uses its own format; full backup/restore is unchanged. */
const SHARE_FORMAT='VadSagJag-share', SHARE_MAX_BYTES=150*1024*1024;
function updateSelectionUI(){
 if(screen!=='search'||!selectingSearch||!$('selectionCount'))return;
 const found=findEntries(searchText,searchCategory,searchPeriod,searchRating),visibleIds=new Set(found.map(e=>e.id));
 const count=selectedEntries.size,hidden=[...selectedEntries].filter(id=>!visibleIds.has(id)).length;
 $('selectionCount').textContent=count?t(count===1?'selection.one':'selection.many',{count})+(hidden?' '+t('selection.hidden',{count:hidden}):''):t("text.select_items");
 $('shareSelected').disabled=!count;
 $('selectAllResults').disabled=!found.length;
 $('selectAllResults').textContent=found.length&&found.every(e=>selectedEntries.has(e.id))?t("text.deselect_all"):t("text.select_all");
 for(const row of app.querySelectorAll('.selection-entry')){
  const checked=selectedEntries.has(row.dataset.id);
  row.setAttribute('aria-checked',String(checked));row.querySelector('.selection-tick').textContent=checked?'✓':'';
 }
}
function toggleSelected(id){if(!selectingSearch)return;if(selectedEntries.has(id))selectedEntries.delete(id);else selectedEntries.add(id);updateSelectionUI()}
function localDateStamp(date=new Date()){return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')}
async function makeShareFile(items){
 if(!items.length||items.length>20000)throw Error(t("text.select_between_1_and_20_000_entries"));
 const bytes=items.reduce((sum,e)=>sum+(e.photo?.size||0),0);
 if(bytes*4/3>SHARE_MAX_BYTES)throw Error(t("text.the_shared_file_is_too_large_share_fewer_entries_at_a_time"));
 const saved=[];
 for(const e of items)saved.push({id:e.id,title:e.title||'',service:e.service||'',note:e.note||'',status:statusOf(e),active:statusOf(e)==='active',created:e.created,categories:[...categoryOf(e)],year:e.year??null,durationMinutes:e.durationMinutes??null,statusChanged:e.statusChanged??null,rating:ratingOf(e),...imdbExportFields(e),...tmdbExportFields(e),photo:e.photo?await blobToDataURL(e.photo):null});
 const data={format:SHARE_FORMAT,version:1,exported:new Date().toISOString(),entries:saved,services:[...new Set(saved.map(e=>e.service).filter(Boolean))],categories:[...new Set(saved.flatMap(e=>e.categories))]};
 const file=new File([JSON.stringify(data)],'VadSagJag_Delning_'+localDateStamp()+'.json',{type:'application/json'});
 if(file.size>SHARE_MAX_BYTES)throw Error(t("text.the_shared_file_is_too_large_share_fewer_entries_at_a_time"));
 return file;
}
function downloadShare(file){const url=URL.createObjectURL(file),a=document.createElement('a');a.href=url;a.download=file.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
async function prepareSelectedShare(){
 const items=entries.filter(e=>selectedEntries.has(e.id));if(!items.length)return;
 const overlay=document.createElement('div');overlay.className='photo-overlay';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-labelledby','shareHeading');
 overlay.innerHTML=`<div class="photo-modal share-dialog"><h2 id="shareHeading">${escapeHTML(t("text.share_entries"))}</h2><p id="shareMessage" role="status">${escapeHTML(t("text.preparing_shared_file"))}</p><p class="muted">${escapeHTML(t("text.the_file_contains_images_services_categories_statuses_ratings_and"))}</p><button class="full" id="shareFileNow" disabled>${escapeHTML(t("text.share_file"))}</button><button class="full secondary" id="downloadShareFile" disabled>${escapeHTML(t("text.save_file"))}</button><button class="full secondary" id="cancelShareFile">${escapeHTML(t("action.close"))}</button></div>`;
 document.body.append(overlay);
 const shareBtn=overlay.querySelector('#shareFileNow'),saveBtn=overlay.querySelector('#downloadShareFile'),message=overlay.querySelector('#shareMessage'),cancel=overlay.querySelector('#cancelShareFile');
 const close=()=>overlay.remove();cancel.onclick=close;overlay.addEventListener('keydown',e=>{if(e.key==='Escape')close()});cancel.focus();
 try{
  const file=await makeShareFile(items);if(!overlay.isConnected)return;
  message.textContent=t(items.length===1?'share.one':'share.many',{count:items.length})+' · '+fmtBytes(file.size);
  let canShare=false;try{canShare=typeof navigator.share==='function'&&Boolean(navigator.canShare?.({files:[file]}))}catch{}
  shareBtn.disabled=!canShare;shareBtn.hidden=!canShare;saveBtn.disabled=false;
  if(!canShare)message.textContent+=t("text.save_the_file_and_share_it_from_files");
  shareBtn.onclick=async()=>{shareBtn.disabled=true;saveBtn.disabled=true;try{await navigator.share({files:[file],title:t("text.vads_gjag_shared_entries")});close()}catch(err){if(err?.name!=='AbortError')message.textContent=t("text.could_not_share_the_file_here_choose_save_file_instead")}finally{shareBtn.disabled=false;saveBtn.disabled=false}};
  saveBtn.onclick=()=>{try{downloadShare(file);message.textContent=t("text.shared_file_downloaded_share_it_from_files_or_downloads")}catch(err){message.textContent=t("text.could_not_save_file")}};
 }catch(err){if(overlay.isConnected)message.textContent=err?.message||t("text.could_not_create_shared_file")}
}
function validShareName(n){return typeof n==='string'&&n.trim().length>0&&n.length<=70}
function validShareDate(n){return Number.isFinite(n)&&Math.abs(n)<=8640000000000000}
function parseShare(data){
 if(data?.format!==SHARE_FORMAT||data.version!==1||!Array.isArray(data.entries)||!Array.isArray(data.services)||!Array.isArray(data.categories))throw Error(t("text.choose_a_vads_gjag_shared_file_not_a_backup"));
 if(!data.entries.length||data.entries.length>20000||data.services.length>1000||data.categories.length>1000)throw Error(t("text.invalid_number_of_entries_services_or_categories"));
 if(!data.services.every(validShareName)||!data.categories.every(validShareName))throw Error(t("text.invalid_services_or_categories"));
 const ids=new Set(),restored=[];
 for(const e of data.entries){
  if(!e||typeof e.id!=='string'||!e.id.trim()||e.id.length>200||/[\x00-\x1f\x7f]/.test(e.id)||ids.has(e.id))throw Error(t("text.invalid_or_duplicate_entry_id"));
  if(typeof e.title!=='string'||e.title.length>150||typeof e.service!=='string'||(e.service!==''&&!validShareName(e.service))||typeof e.note!=='string'||e.note.length>100000||!validShareDate(e.created)||!Object.hasOwn(labels,e.status))throw Error(t("text.invalid_entry_2"));
  const cats=e.categories,year=e.year??null,duration=e.durationMinutes??null,changed=e.statusChanged??null,rating=e.rating??null;
  if(!Array.isArray(cats)||cats.length>2||!cats.every(validShareName)||new Set(cats.map(folded)).size!==cats.length)throw Error(t("text.invalid_category_in_entry_2"));
  if(year!==null&&(!Number.isInteger(year)||year!==0&&(year<1880||year>9999)))throw Error(t("text.invalid_year_2"));
  if(duration!==null&&(!Number.isInteger(duration)||duration<0||duration>1499))throw Error(t("text.invalid_duration_2"));
  if(changed!==null&&(!validShareDate(changed)||changed<=0))throw Error(t("text.invalid_status_date_2"));
  if(!validRating(rating))throw Error(t("text.invalid_rating_2"));
  const photo=e.photo===null?null:dataURLToBlob(e.photo);
  if(photo&&!photo.size)throw Error(t("text.invalid_image"));
  ids.add(e.id);
  restored.push({id:e.id,title:e.title,service:e.service,note:e.note,status:e.status,active:e.status==='active',created:e.created,categories:[...cats],year,durationMinutes:duration,statusChanged:changed,rating,...importImdbFields(e),...importTmdbFields(e),photo});
 }
 return restored;
}
const shareDuplicateKey=e=>folded(e.title)&&Number.isInteger(e.year)&&e.year>0&&folded(e.service)?JSON.stringify([folded(e.title),e.year,folded(e.service)]):null;
function planShareImport(incoming,existing,serviceNames,categoryNames,includePossible=false,editIds=[]){
 const ids=new Set([...existing.map(e=>e.id),...editIds]),keys=new Set(existing.map(shareDuplicateKey).filter(Boolean));
 const serviceMap=new Map(serviceNames.map(n=>[folded(n),n])),catMap=new Map(categoryNames.map(n=>[folded(n),n]));
 const newServices=[],newCategories=[],add=[],same=[],possible=[];
 function mapName(n,map,newNames){if(!n)return '';const key=folded(n);if(map.has(key))return map.get(key);const clean=n.trim();map.set(key,clean);newNames.push(clean);return clean}
 for(const e of incoming){
  if(ids.has(e.id)){same.push(e);continue}
  const key=shareDuplicateKey(e);
  if(key&&keys.has(key)){possible.push(e);if(!includePossible)continue}
  const service=mapName(e.service,serviceMap,newServices),categories=[...new Set(e.categories.map(n=>mapName(n,catMap,newCategories)))];
  add.push({...e,service,categories});ids.add(e.id);if(key)keys.add(key);
 }
 return {add,same,possible,newServices,newCategories};
}
function sharePlanSignature(plan){return JSON.stringify([plan.add.map(e=>[e.id,e.service,e.categories]),plan.same.map(e=>e.id),plan.possible.map(e=>e.id),plan.newServices,plan.newCategories])}
function renderShareImport(){
 const preview=sharePreview;
 if(!preview){
  app.innerHTML=`<div class="panel"><h2>${escapeHTML(t("text.choose_a_shared_file"))}</h2><p>${escapeHTML(t("text.choose_a_json_file_shared_from_vads_gjag_new_entries_will_be_adde"))}</p><p class="hint"><strong>${escapeHTML(t("text.existing_entries_are_not_changed"))}</strong>${escapeHTML(t("text.to_restore_a_full_backup_use_back_up_in_the_menu"))}</p><label for="shareImportFile" class="field">${escapeHTML(t("text.shared_file"))}</label><input id="shareImportFile" type="file" accept=".json,application/json" aria-label="${escapeHTML(t("text.choose_shared_file"))}"><button class="full" id="readShare">${escapeHTML(t("text.preview"))}</button><button class="full secondary" id="leaveShareImport">${escapeHTML(t("text.back_to_menu"))}</button><p id="shareImportMessage" role="status" class="muted"></p></div>`;
  $('leaveShareImport').onclick=()=>navigate('menu');
  $('readShare').onclick=async()=>{const btn=$('readShare'),file=$('shareImportFile').files?.[0],message=$('shareImportMessage');if(!file){message.textContent=t("text.choose_a_shared_file_first");return}btn.disabled=true;message.textContent=t("text.reading_file");
   try{if(file.size>SHARE_MAX_BYTES)throw Error(t("text.the_file_is_too_large_ask_the_sender_to_share_fewer_entries_at_a_"));const incoming=parseShare(JSON.parse(await file.text()));await refresh();if(screen!=='shareImport'||$('readShare')!==btn)return;sharePreview={name:file.name,incoming,includePossible:false};renderShareImport();app.scrollTop=0}
   catch(err){if(message.isConnected)message.textContent=t("text.could_not_read_shared_file")+(err?.message||t("text.unknown_error_2")) }
   finally{if(btn.isConnected)btn.disabled=false}
  };return;
 }
 const plan=planShareImport(preview.incoming,entries,services,categories,preview.includePossible,[...entryEdits.keys()].filter(id=>!entries.some(e=>e.id===id)));
 const names=list=>list.length?'<p class="muted share-names">'+list.map(escapeHTML).join(', ')+'</p>':'';
 app.innerHTML=`<div class="panel"><h2>${escapeHTML(t("text.preview_shared_entries"))}</h2><p class="share-names"><strong>`+escapeHTML(preview.name)+'</strong><br>'+preview.incoming.length+`${escapeHTML(t("text.entries_in_the_file"))}</p>`
  +`<div class="info-row"><span>${escapeHTML(t("text.new_entries_to_add"))}</span><strong>`+plan.add.length+'</strong></div>'
  +`<div class="info-row"><span>${escapeHTML(t("text.already_present_same_id"))}</span><strong>`+plan.same.length+'</strong></div>'
  +`<div class="info-row"><span>${escapeHTML(t("text.possible_duplicates"))}</span><strong>`+plan.possible.length+'</strong></div>'
  +(plan.possible.length?`<p class="muted">${escapeHTML(t("text.same_title_known_year_and_service_these_are_skipped_by_default"))}</p><div class="share-duplicates">`+plan.possible.map(e=>'<div>'+escapeHTML(e.title||t("text.untitled"))+' · '+escapeHTML(e.year)+' · '+escapeHTML(e.service)+'</div>').join('')+'</div><label class="share-check"><input id="includePossible" type="checkbox" '+(preview.includePossible?'checked':'')+`>${escapeHTML(t("text.also_import_possible_duplicates"))}</label>`:'')
  +`<div class="info-row"><span>${escapeHTML(t("text.new_services"))}</span><strong>`+plan.newServices.length+'</strong></div>'+names(plan.newServices)
  +`<div class="info-row"><span>${escapeHTML(t("text.new_categories"))}</span><strong>`+plan.newCategories.length+'</strong></div>'+names(plan.newCategories)
  +`<p class="hint"><strong>${escapeHTML(t("text.existing_entries_are_not_changed_2"))}</strong>${escapeHTML(t("text.statuses_ratings_and_notes_for_new_entries_are_included_from_the_"))}</p><button id="commitShare" class="full" `+(!plan.add.length||shareImportBusy?'disabled':'')+`>${escapeHTML(t("text.import"))}`+plan.add.length+' '+(plan.add.length===1?t("text.new_entry_2"):t("text.new_entries"))+`</button><button id="cancelShareImport" class="full secondary">${escapeHTML(t("action.cancel"))}</button><p id="shareImportMessage" class="muted" role="status">`+(!plan.add.length?t("text.no_new_entries_to_import"):'')+'</p></div>';
 if($('includePossible'))$('includePossible').onchange=e=>{preview.includePossible=e.target.checked;const y=app.scrollTop;renderShareImport();app.scrollTop=y};
 $('cancelShareImport').onclick=()=>{if(!shareImportBusy){sharePreview=null;renderShareImport();app.scrollTop=0}};
 $('commitShare').onclick=async()=>{
  if(shareImportBusy||!plan.add.length)return;shareImportBusy=true;$('commitShare').disabled=true;$('cancelShareImport').disabled=true;if($('includePossible'))$('includePossible').disabled=true;
  const message=$('shareImportMessage');message.textContent=t("text.importing");
  let committed=false;
  try{
   const count=await commitShareImport(preview.incoming,preview.includePossible,sharePlanSignature(plan));committed=true;
   await refresh();sharePreview=null;if(screen==='shareImport'){filter='all';sort='date';navigate('list')}else render();
   notify(count===1?t("text.one_new_entry_imported"):count+t("text.new_entries_imported"));
  }catch(err){
   console.error(err);
   if(committed){sharePreview=null;if(screen==='shareImport')renderShareImport();notify(t("text.import_saved_restart_the_app_to_show_the_new_entries"))}
   else if(screen==='shareImport'&&sharePreview===preview){try{await refresh()}catch{}shareImportBusy=false;renderShareImport();$('shareImportMessage').textContent=t("text.import_cancelled_2")+(err?.message||t("text.previous_entries_are_unchanged"))}
   else notify(t("text.import_cancelled_existing_entries_are_unchanged"));
  }finally{shareImportBusy=false}
 };
}
function commitShareImport(incoming,includePossible,expectedSignature){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(['entries','services','entryEdits','categories'],'readwrite');
  const stores={entries:tx.objectStore('entries'),services:tx.objectStore('services'),entryEdits:tx.objectStore('entryEdits'),categories:tx.objectStore('categories')};
  let reason=null,count=0,pending=4;
  const requests=Object.fromEntries(Object.entries(stores).map(([k,store])=>[k,store.getAll()]));
  tx.oncomplete=()=>{if(count)markChanged();resolve(count)};
  tx.onabort=()=>reject(reason||tx.error||Error(t("text.import_cancelled_3")));
  tx.onerror=()=>{ /* Abort rolls back every write, including services/categories. */ };
  for(const request of Object.values(requests))request.onsuccess=()=>{
   if(--pending)return;
   try{
    const edits=new Map(requests.entryEdits.result.map(e=>[e.id,e]));
    const all=requests.entries.result.map(e=>({...e,...(edits.get(e.id)||{})}));
    const plan=planShareImport(incoming,all,requests.services.result.map(x=>x.name),requests.categories.result.map(x=>x.name),includePossible,[...edits.keys()]);
    if(sharePlanSignature(plan)!==expectedSignature){reason=Error(t("text.the_database_changed_after_the_preview_check_the_updated_selectio"));tx.abort();return}
    for(const n of plan.newServices)stores.services.add({name:n});
    for(const n of plan.newCategories)stores.categories.add({name:n});
    for(const e of plan.add)stores.entries.add(e);
    count=plan.add.length;
   }catch(err){reason=err;try{tx.abort()}catch{}}
  };
 });
}

function fmtBytes(bytes){
 if(!Number.isFinite(bytes)||bytes<0)return t("text.unknown");
 const unit=bytes>=1e9?['GB',1e9]:bytes>=1e6?['MB',1e6]:bytes>=1e3?['kB',1e3]:[t("text.bytes"),1];
 return (bytes/unit[1]).toLocaleString(uiLocale(),{maximumFractionDigits:unit[1]===1?0:1})+' '+unit[0];
}
function databaseStats(items,serviceNames,categoryNames){
 const byStatus={active:0,rest:0,done:0,pending:0},byYear=new Map(),doneYears=new Map();
 let photos=0,imageBytes=0,largest=null,encodedBytes=0;
 const records=items.map(e=>{
  byStatus[statusOf(e)]++;
  const created=new Date(e.created),year=Number.isFinite(created.getTime())?String(created.getFullYear()):t("text.unknown_date");
  byYear.set(year,(byYear.get(year)||0)+1);
  if(statusOf(e)==='done'){const y=knownClassificationDate(e)?String(new Date(e.statusChanged).getFullYear()):t("text.unknown_date");doneYears.set(y,(doneYears.get(y)||0)+1)}
  if(e.photo){photos++;imageBytes+=e.photo.size;if(!largest||e.photo.size>largest.photo.size)largest=e;
   // Replace JSON null with a quoted data URL. Base64 length is four per three bytes.
   encodedBytes+=4*Math.ceil(e.photo.size/3)+('data:'+e.photo.type+';base64,').length+2-4}
  return {id:e.id,title:e.title||'',service:e.service||'',note:e.note||'',status:statusOf(e),active:statusOf(e)==='active',created:e.created,categories:categoryOf(e),year:e.year??null,durationMinutes:e.durationMinutes??null,statusChanged:e.statusChanged??null,rating:ratingOf(e),...imdbExportFields(e),...tmdbExportFields(e),photo:null};
 });
 const exportBytes=new TextEncoder().encode(JSON.stringify({format:'VadSagJag-backup',version:2,categories:categoryNames,exported:new Date().toISOString(),services:serviceNames,entries:records})).length+encodedBytes;
 return {total:items.length,photos,imageBytes,largest,exportBytes,byStatus,byYear,doneYears};
}
function renderDataInfo(){
 const stats=databaseStats(entries,services,categories);
 const line=(label,value)=>`<div class="info-row"><span>${escapeHTML(label)}</span><strong>${escapeHTML(value)}</strong></div>`;
 const years=map=>[...map.entries()].sort((a,b)=>a[0]===t("text.unknown_date")?1:b[0]===t("text.unknown_date")?-1:Number(b[0])-Number(a[0])).map(([y,n])=>line(y,n)).join('')||`<p class="muted">${escapeHTML(t("text.no_entries_yet"))}</p>`;
 app.innerHTML=`<div class="panel"><h2>${escapeHTML(t("text.storage"))}</h2>${line(t("text.number_of_entries"),stats.total)}${line(t("text.number_of_photos"),stats.photos)}${line(t("text.image_storage_actual_size"),fmtBytes(stats.imageBytes))}${line(t("text.largest_image"),stats.largest?fmtBytes(stats.largest.photo.size):t("text.no_image"))}${stats.largest?`<p class="muted info-largest">${escapeHTML(stats.largest.title||t("text.untitled"))}</p>`:''}${line(t("text.estimated_backup_size"),fmtBytes(stats.exportBytes))}${line(t("text.average_per_entry_export"),stats.total?fmtBytes(stats.exportBytes/stats.total):'–')}<p class="muted">${escapeHTML(t("text.image_sizes_are_measured_directly_in_the_database_export_size_is_"))}</p><h2>${escapeHTML(t("text.web_storage"))}</h2><div id="storageInfo"><p class="muted">${escapeHTML(t("text.reading_browser_storage_information"))}</p></div><p class="muted">${escapeHTML(t("text.browser_figures_are_estimates_for_this_site_including_any_cache_f"))}</p></div><div class="panel"><h2>${escapeHTML(t("text.entries_by_status"))}</h2>${Object.keys(labels).map(k=>line(labels[k],stats.byStatus[k])).join('')}<h2>${escapeHTML(t("text.added_by_year"))}</h2>${years(stats.byYear)}<h2>${escapeHTML(t("text.watched_by_status_year"))}</h2>${years(stats.doneYears)}</div><button class="full secondary" id="dataBack">${escapeHTML(t("text.back_to_menu"))}</button>`;
 $('dataBack').onclick=()=>navigate('menu');
 const target=$('storageInfo');
 (async()=>{
  let estimate=null,persistent=null;
  try{if(navigator.storage?.estimate)estimate=await navigator.storage.estimate()}catch(err){}
  try{if(navigator.storage?.persisted)persistent=await navigator.storage.persisted()}catch(err){}
  if(!target.isConnected)return;
  const usage=estimate?.usage,quota=estimate?.quota;
  target.innerHTML=line(t("text.estimated_site_storage"),fmtBytes(usage))+line(t("text.estimated_storage_quota"),fmtBytes(quota))+line(t("text.remaining_quota"),Number.isFinite(usage)&&Number.isFinite(quota)?fmtBytes(Math.max(0,quota-usage)):t("text.unknown"))+line(t("text.persistent_web_storage"),persistent===true?t("text.granted"):persistent===false?t("text.not_granted"):t("text.unknown"));
 })();
}
function renderBackup(){app.innerHTML=`<div class="panel"><h2>${escapeHTML(t("text.save_a_backup"))}</h2><p>${escapeHTML(t("text.export_all_your_programmes_photos_services_categories_ratings_and"))}</p><p class="hint">${escapeHTML(t("text.on_iphone_choose"))}<strong>${escapeHTML(t("text.save_to_files"))}</strong>${escapeHTML(t("text.in_the_share_menu_choose_icloud_drive_if_available_and_tap_save"))}</p><button class="full" id="exportBackup">${escapeHTML(t("text.export_backup"))}</button><h2>${escapeHTML(t("text.reminder"))}</h2><p id="lastBackup"></p><label class="field" for="backupInterval">${escapeHTML(t("text.reminder_interval"))}</label><select id="backupInterval"><option value="3">${escapeHTML(t("text.every_3_days"))}</option><option value="7">${escapeHTML(t("text.every_7_days"))}</option><option value="14">${escapeHTML(t("text.every_14_days"))}</option><option value="30">${escapeHTML(t("text.every_30_days"))}</option><option value="0">${escapeHTML(t("text.no_reminder"))}</option></select><p class="muted">${escapeHTML(t("text.reminders_appear_only_when_data_has_changed_the_export_date_does_"))}</p><h2>${escapeHTML(t("text.restore_from_file"))}</h2><p class="muted"><strong>${escapeHTML(t("text.warning"))}</strong>${escapeHTML(t("text.restoring_replaces_all_programmes_services_and_categories_in_the_"))}</p><input type="file" id="backupFile" accept=".json,application/json" aria-label="${escapeHTML(t("text.choose_backup"))}"><button class="full secondary" id="importButton">${escapeHTML(t("text.import_backup"))}</button></div>`;$('lastBackup').textContent=reminder.last?t("text.last_export")+new Date(reminder.last).toLocaleString(uiLocale()):t("text.no_export_recorded_yet");$('backupInterval').value=String(reminder.interval);$('backupInterval').onchange=e=>{reminder.interval=Number(e.target.value);reminder.snooze=0;saveReminder()};$('exportBackup').onclick=exportBackup;$('importButton').onclick=()=>{let file=$('backupFile').files?.[0];if(!file)return notify(t("text.choose_a_backup_first"));importBackup(file)}}
function renderHelp(){app.innerHTML=`<div class="panel"><h2>${escapeHTML(t("text.remember_your_series_and_tv_programmes"))}</h2><h2>${escapeHTML(t("text.features"))}</h2><h3>${escapeHTML(t("language.helpHeading"))}</h3><p>${escapeHTML(t("language.helpText"))}</p><h3>${escapeHTML(t("menu.services"))}</h3><p>${escapeHTML(t("text.a_service_is_for_example_netflix_or_svt_play_it_links_a_programme"))}</p><h3>${escapeHTML(t("menu.categories"))}</h3><p>${escapeHTML(t("text.add_your_own_categories_such_as_comedy_or_drama_choose_up_to_two_"))}</p><h3>${escapeHTML(t("menu.entries"))}</h3><p>${escapeHTML(t("text.shows_the_home_screen_list_see_below"))}</p><h3>${escapeHTML(t("entry.new"))}</h3><p>${escapeHTML(t("text.works_like_on_the_home_screen_an_entry_can_be_a_series_tv_program"))}</p><p>${escapeHTML(t("text.you_can_also_add_a_to_investigate_entry_that_needs_more_informati"))}</p><h3>${escapeHTML(t("search.tmdbRatings"))}</h3><p>${escapeHTML(t("text.when_adding_or_editing_enter_a_tmdb_rating_0_10_at_most_one_decim"))}</p><h3>${escapeHTML(t("menu.importShare"))}</h3><p>${escapeHTML(t("text.choose_a_shared_file_sent_by_another_user_preview_new_entries_exi"))}</p><h3>${escapeHTML(t("menu.database"))}</h3><p>${escapeHTML(t("text.shows_entry_counts_image_size_estimated_backup_size_status_and_ye"))}</p><h3>${escapeHTML(t("menu.backup"))}</h3><p>${escapeHTML(t("text.all_information_is_stored_locally_on_your_phone_and_may_be_lost_i"))}</p><h2>${escapeHTML(t("text.home_screen_list"))}</h2><p>${escapeHTML(t("text.shows_saved_entries_with_different_filters_watching_by_default_en"))}</p><p>${escapeHTML(t("text.swipe_left_to_edit_or_delete_entries"))}</p><p>${escapeHTML(t("text.the_list_and_search_results_show_25_entries_at_a_time_and_load_mo"))}</p><h3>${escapeHTML(t("nav.search"))}</h3><p>${escapeHTML(t("text.tap_the_magnifying_glass_search_by_title_service_notes_or_categor"))}</p><p>${escapeHTML(t("text.tap_select_next_to_the_result_count_to_select_one_or_more_entries"))}</p><p>${escapeHTML(t("text.tap_top_in_the_navigation_bar_to_go_to_the_start_of_the_list_or_s"))}</p><h3>${escapeHTML(t("text.statuses"))}</h3><p>${escapeHTML(t("text.the_date_shows_when_the_status_was_last_selected_or_changed_for_o"))}</p><p class="hint status-rest"><strong>${escapeHTML(t("text.watchlist_white"))}</strong><br>${escapeHTML(t("text.entries_waiting_to_be_watched"))}</p><p class="hint status-active"><strong>${escapeHTML(t("text.watching_light_red"))}</strong><br>${escapeHTML(t("text.entries_you_have_started_watching"))}</p><p class="hint status-done"><strong>${escapeHTML(t("text.watched_green"))}</strong><br>${escapeHTML(t("text.entries_you_have_finished_watching_when_marking_as_watched_choose"))}</p><p class="hint status-pending"><strong>${escapeHTML(t("text.to_investigate_yellow"))}</strong><br>${escapeHTML(t("text.entries_to_investigate_later"))}</p><button class="full secondary" id="helpBack">${escapeHTML(t("text.back_to_menu"))}</button></div>`;$('helpBack').onclick=()=>navigate('menu')}
/* Explicit, private-only requests: no API key or title is transmitted until the user asks. */
const tmdbKeyName='VadSagJag.tmdbKey';
function getTmdbKey(){try{return localStorage.getItem(tmdbKeyName)||''}catch{return ''}}
function storeTmdbKey(key){try{if(key)localStorage.setItem(tmdbKeyName,key);else localStorage.removeItem(tmdbKeyName);return true}catch{return false}}
const validTmdbKey=key=>typeof key==='string'&&(/^[a-f0-9]{32}$/i.test(key)||/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)&&key.length<=2048);
async function tmdbRequest(key,type,params){
 if(!validTmdbType(type)||!validTmdbKey(key))throw Error(t("text.check_your_tmdb_key"));
 const url=new URL('https://api.themoviedb.org/3/search/'+type);
 const headers={Accept:'application/json'};
 if(key.includes('.'))headers.Authorization='Bearer '+key;else url.searchParams.set('api_key',key);
 for(const [k,v] of Object.entries(params))if(v!==''&&v!=null)url.searchParams.set(k,String(v));
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
 try{
  const res=await fetch(url.href,{headers,signal:controller.signal,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
  if(res.status===401||res.status===403)throw Error(t("text.tmdb_rejected_the_key_check_your_api_key"));
  if(res.status===429)throw Error(t("text.tmdb_rate_limit_reached_wait_a_moment_and_try_again"));
  if(!res.ok)throw Error(t("text.tmdb_did_not_respond_correctly_try_again"));
  const data=await res.json();
  if(!data||!Array.isArray(data.results))throw Error(t("text.invalid_response_from_tmdb"));
  return data;
 }catch(err){
  if(err.name==='AbortError')throw Error(t("text.tmdb_timed_out_try_again"));
  if(err.name==='TypeError')throw Error(t("text.cannot_contact_tmdb_check_your_internet_connection_or_enter_the_r"));
  throw err;
 }finally{clearTimeout(timer)}
}
function tmdbHit(type,h){
 if(!validTmdbType(type)||!validTmdbId(h?.id)||h.adult===true)return null;
 const title=type==='tv'?h.name:h.title,original=type==='tv'?h.original_name:h.original_title,year=String((type==='tv'?h.first_air_date:h.release_date)||'').slice(0,4);
 if(typeof title!=='string'||!title.trim())return null;
 const votes=Number.isSafeInteger(h.vote_count)&&h.vote_count>0?h.vote_count:0;
 const raw=h.vote_average,rating=votes&&typeof raw==='number'&&Number.isFinite(raw)&&raw>=0&&raw<=10?Math.round(raw*10)/10:null;
 return {id:h.id,type,title,original:typeof original==='string'?original:'',year:/^\d{4}$/.test(year)?year:'',rating,votes,popularity:Number.isFinite(h.popularity)?h.popularity:0};
}
async function searchTmdb(key,title,year,type,page=1,available=null){
 const types=type==='all'?['movie','tv']:[type];
 const results=await Promise.all(types.filter(t=>!available||page<=available[t]).map(async t=>{
  const params={query:title,language:uiLocale(),include_adult:false,page};
  if(year)params[t==='movie'?'primary_release_year':'first_air_date_year']=year;
  const data=await tmdbRequest(key,t,params);
  return {type:t,hits:data.results.map(h=>tmdbHit(t,h)).filter(Boolean),pages:Number.isInteger(data.total_pages)?Math.max(0,Math.min(500,data.total_pages)):page};
 }));
 return {hits:results.flatMap(r=>r.hits).sort((a,b)=>b.popularity-a.popularity),pages:Object.fromEntries(results.map(r=>[r.type,r.pages]))};
}
function openTmdbLookup(initialTitle,initialYear,onApply){
 const overlay=document.createElement('div');overlay.className='photo-overlay';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-labelledby','tmdbHeading');
 overlay.innerHTML=`<div class="photo-modal imdb-modal"><div class="photo-head"><h2 id="tmdbHeading">${escapeHTML(t("text.get_tmdb_rating"))}</h2><button class="secondary" id="tmdbClose">${escapeHTML(t("action.close"))}</button></div><p class="muted">${escapeHTML(t("text.optional_feature_for_non_commercial_use_searches_send_the_title_a"))}</p><details id="tmdbKeyDetails"><summary>${escapeHTML(t("text.api_key_tmdb"))}</summary><label class="field" for="tmdbKey">${escapeHTML(t("text.your_api_key_or_api_read_access_token"))}</label><input id="tmdbKey" type="password" maxlength="2048" autocomplete="off" autocapitalize="off" spellcheck="false"><p class="muted">${escapeHTML(t("text.create_an_account_with"))}<a href="https://www.themoviedb.org/signup" target="_blank" rel="noopener noreferrer">TMDB</a>${escapeHTML(t("text.and_request_your_own_key_under"))}<a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener noreferrer">${escapeHTML(t("text.settings_api"))}</a>${escapeHTML(t("text.enter_the_key_here_not_in_github_it_is_stored_locally_clear_the_f"))}</p><button class="full secondary" id="tmdbSaveKey">${escapeHTML(t("text.save_key"))}</button></details><label class="field" for="tmdbQuery">${escapeHTML(t("text.search_title"))}</label><input id="tmdbQuery" maxlength="150" autocomplete="off"><label class="field" for="tmdbYear">${escapeHTML(t("text.release_year_optional"))}</label><input id="tmdbYear" inputmode="numeric" maxlength="4" placeholder="${escapeHTML(t("text.e_g_2019"))}"><label class="field" for="tmdbType">${escapeHTML(t("text.programme_type"))}</label><select id="tmdbType"><option value="all">${escapeHTML(t("text.film_and_tv_series"))}</option><option value="movie">${escapeHTML(t("text.film"))}</option><option value="tv">${escapeHTML(t("text.tv_series_tv_programme"))}</option></select><button class="full" id="tmdbSearch">${escapeHTML(t("text.search_tmdb"))}</button><p class="muted" id="tmdbMessage" role="status"></p><div id="tmdbResults"></div><button id="tmdbMore" class="full secondary" hidden>${escapeHTML(t("text.show_more_results"))}</button><p class="muted">${escapeHTML(t("text.source"))}<a href="https://www.themoviedb.org" target="_blank" rel="noopener noreferrer">${escapeHTML(t("text.the_movie_database_tmdb"))}</a>${escapeHTML(t("text.the_rating_is_current_at_the_time_of_the_search"))}</p></div>`;
 document.body.append(overlay);
 const get=id=>overlay.querySelector('#'+id),message=get('tmdbMessage'),resultBox=get('tmdbResults'),searchBtn=get('tmdbSearch'),more=get('tmdbMore'),keyInput=get('tmdbKey'),query=get('tmdbQuery'),year=get('tmdbYear'),type=get('tmdbType');
 let key=getTmdbKey(),requestNo=0,closed=false,page=0,pages=null,seen=new Set();
 keyInput.value=key;query.value=initialTitle.trim();year.value=initialYear>0?String(initialYear):'';get('tmdbKeyDetails').open=!key;
 const close=()=>{closed=true;requestNo++;overlay.remove()};
 get('tmdbClose').onclick=close;overlay.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
 function resetResults(){requestNo++;resultBox.replaceChildren();searchBtn.disabled=false;more.hidden=true;more.disabled=false;page=0;pages=null;seen.clear();message.textContent=''}
 get('tmdbSaveKey').onclick=()=>{const next=keyInput.value.trim();if(next&&!validTmdbKey(next)){message.textContent=t("text.enter_the_api_key_v3_or_api_read_access_token_from_tmdb");return}if(!storeTmdbKey(next)){message.textContent=t("text.could_not_save_the_key_locally");return}resetResults();key=next;message.textContent=key?t("text.key_saved_you_can_now_search"):t("text.key_removed")};
 query.addEventListener('input',resetResults);year.addEventListener('input',resetResults);type.addEventListener('change',resetResults);
 async function load(nextPage){
  if(!key){get('tmdbKeyDetails').open=true;message.textContent=t("text.enter_and_save_your_tmdb_key_first");keyInput.focus();return}
  const title=query.value.trim(),y=year.value.trim();if(!title){message.textContent=t("text.enter_a_title");return}if(y&&!/^[1-9]\d{3}$/.test(y)){message.textContent=t("text.enter_a_four_digit_year_or_leave_blank");return}
  const n=++requestNo;searchBtn.disabled=true;more.disabled=true;message.textContent=t("text.searching");
  try{
   const data=await searchTmdb(key,title,y,type.value,nextPage,pages);if(closed||n!==requestNo)return;
   page=nextPage;pages={...pages,...data.pages};
   for(const hit of data.hits){
    const unique=hit.type+':'+hit.id;if(seen.has(unique))continue;seen.add(unique);
    const button=document.createElement('button');button.className='full secondary imdb-result';button.type='button';
    button.textContent=hit.title+(hit.original&&hit.original!==hit.title?' ('+hit.original+')':'')+' · '+(hit.year||t("text.unknown_year"))+' · '+(hit.type==='tv'?t("text.tv_series"):t("text.film"))+' · '+(hit.rating===null?t("text.no_rating"):'TMDB '+hit.rating.toFixed(1)+' ('+hit.votes.toLocaleString(uiLocale())+t("text.votes"));
    if(hit.rating===null){button.disabled=true;}else button.onclick=()=>{const fields={tmdbId:hit.id,tmdbType:hit.type,tmdbRating:hit.rating,tmdbRatingDate:Date.now(),tmdbRatingSource:'TMDB'};close();onApply(fields)};
    resultBox.append(button);
   }
   more.hidden=!Object.values(pages).some(total=>page<total);
   message.textContent=seen.size?seen.size+t("text.results_shown_choose_the_correct_title_and_year"): t("text.no_results_try_the_original_title_or_search_without_the_year");
  }catch(err){if(!closed&&n===requestNo)message.textContent=err.message||t("text.could_not_search")}
  finally{if(!closed&&n===requestNo){searchBtn.disabled=false;more.disabled=false}}
 }
 searchBtn.onclick=()=>{resetResults();load(1)};more.onclick=()=>load(page+1);
 query.focus();
}

function renderAbout(){app.innerHTML=`<div class="panel"><h2>VadSågJag</h2><p><strong>${escapeHTML(t("text.version"))}${APP_VERSION}</strong></p><p>${escapeHTML(t("text.remember_your_series_and_tv_programmes_2"))}</p><p>${escapeHTML(t("text.programme_images_notes_and_services_are_stored_locally_in_this_we"))}</p><p><strong>${escapeHTML(t("text.important"))}</strong>${escapeHTML(t("text.if_you_clear_site_data_or_remove_the_app_your_data_may_be_lost_us"))}</p><p>${escapeHTML(t("text.install_on_iphone_open_the_app_s_https_address_in_safari_tap_shar"))}</p><p>${escapeHTML(t("text.the_app_works_offline_after_it_has_loaded_and_been_installed_corr"))}</p><div class="hint tmdb-credit"><a href="https://www.themoviedb.org" target="_blank" rel="noopener noreferrer"><img src="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiB2aWV3Qm94PSIwIDAgMjczLjQyIDM1LjUyIj48ZGVmcz48c3R5bGU+LmNscy0xe2ZpbGw6dXJsKCNsaW5lYXItZ3JhZGllbnQpO308L3N0eWxlPjxsaW5lYXJHcmFkaWVudCBpZD0ibGluZWFyLWdyYWRpZW50IiB5MT0iMTcuNzYiIHgyPSIyNzMuNDIiIHkyPSIxNy43NiIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPjxzdG9wIG9mZnNldD0iMCIgc3RvcC1jb2xvcj0iIzkwY2VhMSIvPjxzdG9wIG9mZnNldD0iMC41NiIgc3RvcC1jb2xvcj0iIzNjYmVjOSIvPjxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzAwYjNlNSIvPjwvbGluZWFyR3JhZGllbnQ+PC9kZWZzPjx0aXRsZT5Bc3NldCAzPC90aXRsZT48ZyBpZD0iTGF5ZXJfMiIgZGF0YS1uYW1lPSJMYXllciAyIj48ZyBpZD0iTGF5ZXJfMS0yIiBkYXRhLW5hbWU9IkxheWVyIDEiPjxwYXRoIGNsYXNzPSJjbHMtMSIgZD0iTTE5MS44NSwzNS4zN2g2My45QTE3LjY3LDE3LjY3LDAsMCwwLDI3My40MiwxNy43aDBBMTcuNjcsMTcuNjcsMCwwLDAsMjU1Ljc1LDBoLTYzLjlBMTcuNjcsMTcuNjcsMCwwLDAsMTc0LjE4LDE3LjdoMEExNy42NywxNy42NywwLDAsMCwxOTEuODUsMzUuMzdaTTEwLjEsMzUuNDJoNy44VjYuOTJIMjhWMEgwdjYuOUgxMC4xWm0yOC4xLDBINDZWOC4yNWguMUw1NS4wNSwzNS40aDZMNzAuMyw4LjI1aC4xVjM1LjRoNy44VjBINjYuNDVsLTguMiwyMy4xaC0uMUw1MCwwSDM4LjJaTTg5LjE0LjEyaDExLjdhMzMuNTYsMzMuNTYsMCwwLDEsOC4wOCwxLDE4LjUyLDE4LjUyLDAsMCwxLDYuNjcsMy4wOCwxNS4wOSwxNS4wOSwwLDAsMSw0LjUzLDUuNTIsMTguNSwxOC41LDAsMCwxLDEuNjcsOC4yNSwxNi45MSwxNi45MSwwLDAsMS0xLjYyLDcuNTgsMTYuMywxNi4zLDAsMCwxLTQuMzgsNS41LDE5LjI0LDE5LjI0LDAsMCwxLTYuMzUsMy4zNywyNC41MywyNC41MywwLDAsMS03LjU1LDEuMTVIODkuMTRabTcuOCwyOC4yaDRhMjEuNjYsMjEuNjYsMCwwLDAsNS0uNTVBMTAuNTgsMTAuNTgsMCwwLDAsMTEwLDI2YTguNzMsOC43MywwLDAsMCwyLjY4LTMuMzUsMTEuOSwxMS45LDAsMCwwLDEtNS4wOCw5Ljg3LDkuODcsMCwwLDAtMS00LjUyLDkuMTcsOS4xNywwLDAsMC0yLjYzLTMuMThBMTEuNjEsMTEuNjEsMCwwLDAsMTA2LjIyLDhhMTcuMDYsMTcuMDYsMCwwLDAtNC42OC0uNjNoLTQuNlpNMTMzLjA5LjEyaDEzLjJhMzIuODcsMzIuODcsMCwwLDEsNC42My4zMywxMi42NiwxMi42NiwwLDAsMSw0LjE3LDEuMyw3Ljk0LDcuOTQsMCwwLDEsMywyLjcyLDguMzQsOC4zNCwwLDAsMSwxLjE1LDQuNjUsNy40OCw3LjQ4LDAsMCwxLTEuNjcsNSw5LjEzLDkuMTMsMCwwLDEtNC40MywyLjgyVjE3YTEwLjI4LDEwLjI4LDAsMCwxLDMuMTgsMSw4LjUxLDguNTEsMCwwLDEsMi40NSwxLjg1LDcuNzksNy43OSwwLDAsMSwxLjU3LDIuNjIsOS4xNiw5LjE2LDAsMCwxLC41NSwzLjIsOC41Miw4LjUyLDAsMCwxLTEuMiw0LjY4LDkuMzIsOS4zMiwwLDAsMS0zLjEsM0ExMy4zOCwxMy4zOCwwLDAsMSwxNTIuMzIsMzVhMjIuNSwyMi41LDAsMCwxLTQuNzMuNWgtMTQuNVptNy44LDE0LjE1aDUuNjVhNy42NSw3LjY1LDAsMCwwLDEuNzgtLjIsNC43OCw0Ljc4LDAsMCwwLDEuNTctLjY1LDMuNDMsMy40MywwLDAsMCwxLjEzLTEuMiwzLjYzLDMuNjMsMCwwLDAsLjQyLTEuOEEzLjMsMy4zLDAsMCwwLDE1MSw4LjZhMy40MiwzLjQyLDAsMCwwLTEuMjMtMS4xM0E2LjA3LDYuMDcsMCwwLDAsMTQ4LDYuOWE5LjksOS45LDAsMCwwLTEuODUtLjE4aC01LjNabTAsMTQuNjVoN2E4LjI3LDguMjcsMCwwLDAsMS44My0uMiw0LjY3LDQuNjcsMCwwLDAsMS42Ny0uNywzLjkzLDMuOTMsMCwwLDAsMS4yMy0xLjMsMy44LDMuOCwwLDAsMCwuNDctMS45NSwzLjE2LDMuMTYsMCwwLDAtLjYyLTIsNCw0LDAsMCwwLTEuNTgtMS4xOCw4LjIzLDguMjMsMCwwLDAtMi0uNTUsMTUuMTIsMTUuMTIsMCwwLDAtMi4wNS0uMTVoLTUuOVoiLz48L2c+PC9nPjwvc3ZnPg==" alt="${escapeHTML(t("text.the_movie_database_tmdb"))}" width="119"></a><p>${escapeHTML(t("text.this_product_uses_the_tmdb_api_but_is_not_endorsed_or_certified_b"))}</p><p class="muted">${escapeHTML(t("text.tmdb_retrieval_is_intended_for_non_commercial_use_previous_imdb_r"))}</p></div></div>`}
$('back').onclick=()=>{if(screen==='edit'){releasePreview();navigate(editReturn,editPosition);editing=null;editPosition=null}else navigate('list')};$('navTop').onclick=scrollTopOfView;$('searchBtn').onclick=()=>navigate('search');$('menuBtn').onclick=()=>navigate('menu');$('fab').onclick=startNew;$('navList').onclick=()=>navigate('list');$('navMenu').onclick=()=>navigate('menu');
(async()=>{try{db=await openDB();let ss=await transact('services','readonly',s=>s.getAll());if(!ss.length)for(let name of defaults)await transact('services','readwrite',s=>s.put({name}));await refresh();render();if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{})}catch(err){app.innerHTML=`<div class="panel"><h2>${escapeHTML(t("text.storage_is_not_available"))}</h2><p>${escapeHTML(t("text.open_the_app_in_safari_using_an_https_address_and_allow_site_data"))}</p></div>`;console.error(err)}})();
