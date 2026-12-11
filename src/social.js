(function(){
  const U=()=>window.user||null; const P=()=>window.profile||null; const FR=()=>window.friendRows||[]; const SB=()=>window.supabase||window.supabaseClient||null;
  const style=document.createElement('style');
  style.textContent=`
  .econ-nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;padding:10px 12px;border-bottom:1px solid var(--line)}
  .econ-nav button,.econ-notify-btn{background:#1a2941;border:1px solid var(--line);color:var(--text);padding:9px 5px;border-radius:10px;font-size:12px;font-weight:700}
  .econ-nav button.active{background:#31466d;border-color:#627ed6;color:#fff}
  .econ-panel{padding:10px 12px;overflow:auto;min-height:0;max-height:38vh}
  .econ-panel-title{display:flex;align-items:center;justify-content:space-between;font-size:12px;font-weight:800;letter-spacing:.8px;color:var(--muted);margin:4px 2px 10px}
  .econ-user-card,.econ-notice{display:flex;align-items:center;gap:10px;padding:10px;border:1px solid var(--line);border-radius:13px;margin:7px 0;background:#111d30}
  .econ-user-info{min-width:0;flex:1}.econ-user-info strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.econ-user-info small{display:block;color:var(--muted);margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .econ-actions{display:flex;gap:5px;flex-wrap:wrap}.econ-action{background:#223553;border:1px solid #344967;color:#edf3ff;border-radius:9px;padding:7px 9px;font-size:11px}.econ-action.primary{background:#728bf0;color:#081020;font-weight:800}
  .econ-online{width:8px;height:8px;background:#36d399;border-radius:50%;display:inline-block;margin-right:5px}.econ-muted{color:var(--muted);font-size:12px;padding:10px}
  .econ-overlay{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:1100;display:grid;place-items:center;padding:18px}.econ-dialog{width:min(520px,100%);max-height:85vh;overflow:auto;background:var(--panel);border:1px solid var(--line);border-radius:20px;padding:20px;box-shadow:var(--shadow)}.econ-dialog-head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px}.econ-close{background:#243650;color:#fff;border-radius:9px;padding:8px 12px}.econ-dialog .avatar{width:64px;height:64px;font-size:22px}.econ-status-form{display:flex;gap:7px;margin-bottom:12px}.econ-status-form input{min-width:0;flex:1;background:#0a1220;border:1px solid var(--line);border-radius:10px;padding:10px;color:var(--text)}
  .econ-unread-dot{display:inline-grid;place-items:center;min-width:19px;height:19px;border-radius:20px;background:#7894ff;color:#071020;font-size:10px;font-weight:900;margin-left:4px;padding:0 5px}
  @media(max-width:760px){.econ-panel{max-height:24vh}.econ-nav button{font-size:11px;padding:8px 2px}}
  `;
  document.head.append(style);
  const sidebar=document.getElementById('sidebar');
  const inbox=sidebar?.querySelector('.inbox-strip');
  if(false && inbox&&!document.getElementById('econNav')){
    const nav=document.createElement('div');nav.id='econNav';nav.className='econ-nav';
    nav.innerHTML='<button data-view="messages" class="active">Chats</button><button data-view="people">People</button><button data-view="groups">Groups</button><button data-view="stories">Status</button>';
    inbox.before(nav);
    const panels=document.createElement('div');panels.id='econPanels';
    panels.innerHTML='<section id="econPeoplePanel" class="econ-panel hidden"><div class="econ-panel-title"><span>PEOPLE YOU MAY KNOW</span><button class="econ-action" id="econRefreshPeople">Refresh</button></div><div id="econPeopleList" class="econ-muted">Loading people…</div></section><section id="econGroupsPanel" class="econ-panel hidden"><div class="econ-panel-title"><span>YOUR GROUPS</span><button class="econ-action primary" id="econCreateGroup">+ New group</button></div><div id="econGroupsList" class="econ-muted">Loading groups…</div></section><section id="econStoriesPanel" class="econ-panel hidden"><div class="econ-panel-title"><span>STATUS / STORIES · 24 HOURS</span></div><form id="econStatusForm" class="econ-status-form"><input id="econStatusText" maxlength="500" placeholder="Share a text status…"><button class="econ-action primary">Post</button></form><div id="econStoriesList" class="econ-muted">No recent status updates.</div></section>';
    nav.after(panels);
  }
  const sideBrand=sidebar?.querySelector('.side-brand');
  if(false && sideBrand&&!document.getElementById('econNotificationsBtn')){
    const btn=document.createElement('button');btn.id='econNotificationsBtn';btn.className='econ-notify-btn';btn.innerHTML='� Notifications';sideBrand.append(btn);
  }
  function overlay(id,title,body){let root=document.getElementById(id);if(!root){root=document.createElement('div');root.id=id;root.className='econ-overlay hidden';root.innerHTML='<div class="econ-dialog"><div class="econ-dialog-head"><strong class="econ-dialog-title"></strong><button class="econ-close" data-close>Close</button></div><div class="econ-dialog-body"></div></div>';document.body.append(root);root.addEventListener('click',e=>{if(e.target===root||e.target.closest('[data-close]'))root.classList.add('hidden');});}root.querySelector('.econ-dialog-title').textContent=title;root.querySelector('.econ-dialog-body').innerHTML=body;root.classList.remove('hidden');return root;}
  function setView(view){ if(document.getElementById('chatsPane')) return; document.querySelectorAll('#econNav button').forEach(b=>b.classList.toggle('active',b.dataset.view===view));const ids=['friendRequests','friendsList','chats'];ids.forEach(id=>{const el=document.getElementById(id);if(el)el.classList.toggle('hidden',view!=='messages');});['econPeoplePanel','econGroupsPanel','econStoriesPanel'].forEach((id,i)=>{const el=document.getElementById(id);if(el)el.classList.toggle('hidden',view!==['people','groups','stories'][i]);});if(view==='people')loadDiscoverPeople();if(view==='groups')loadMyGroups();if(view==='stories')loadStories();}
  document.getElementById('econNav')?.addEventListener('click',e=>{const b=e.target.closest('button[data-view]');if(b)setView(b.dataset.view);});
  async function openProfile(p){
    if(!p?.id)return;
    const rel=(FR()).find(r=>(r.sender_id===U().id&&r.recipient_id===p.id)||(r.sender_id===p.id&&r.recipient_id===U().id));
    const incoming=rel?.recipient_id===U().id&&rel?.status==='pending';
    const state=rel?.status==='accepted'?'Friends':rel?.status==='pending'?(incoming?'Request received':'Request sent'):'Not friends yet';
    const body='<div style="display:flex;gap:14px;align-items:center;margin-bottom:12px"><div class="avatar">'+avatarMarkup(p)+'</div><div><h2 style="margin:0 0 5px">'+esc(p.display_name||p.username)+'</h2><div style="color:var(--muted)">@'+esc(p.username||'')+'</div></div></div><p style="color:var(--muted)">'+esc(p.bio||'No bio added yet.')+'</p><p><strong>'+state+'</strong></p><div class="econ-actions"><button class="econ-action primary" data-profile-action="message" data-user="'+esc(p.id)+'">Message</button>'+(rel?.status==='accepted'?'':incoming?'<button class="econ-action primary" data-profile-action="accept" data-request="'+esc(rel.id)+'">Accept request</button>':rel?.status==='pending'?'<button class="econ-action" disabled>Request sent</button>':'<button class="econ-action" data-profile-action="add" data-user="'+esc(p.id)+'">＋ Add friend</button>')+'<button class="econ-action" data-profile-action="block" data-user="'+esc(p.id)+'">Block</button></div>';
    const root=overlay('econProfileModal','Profile',body);root.querySelector('.econ-dialog-body').onclick=async e=>{const b=e.target.closest('[data-profile-action]');if(!b)return;const action=b.dataset.profileAction;const sb=SB(); const u=U(); if(action==='message'){root.classList.add('hidden');await startFriendChat(p);}if(action==='add'){await sendFriendRequest(p.id);root.classList.add('hidden');}if(action==='accept'){if(!sb||!u?.id){showToast('Please sign in again.'); return;} const {error}=await sb.from('friend_requests').update({status:'accepted',updated_at:new Date().toISOString()}).eq('id',b.dataset.request).eq('recipient_id',u.id);if(error)showToast(error.message);else{showToast('Friend request accepted');await loadFriendData().catch(()=>{});root.classList.add('hidden');}}if(action==='block'){if(!sb||!u?.id){showToast('Please sign in again.'); return;} if(!confirm('Block this user? They will not be able to start a chat with you.'))return;const {error}=await sb.from('user_blocks').insert({blocker_id:u.id,blocked_id:p.id});if(error)showToast(error.message);else{showToast('User blocked');root.classList.add('hidden');}}};
  }
  async function startFriendChat(p){
    let id=null;
    try{
      if(window.createDirectChat){ id=await window.createDirectChat(p.id); }
      else{ const {data,error}=await SB().rpc('create_direct_conversation',{other_user_id:p.id}); if(error) throw error; id=data; }
    }catch(e){ showToast('Could not open chat: '+(e.message||e)); return; }
    if(!id){ showToast('Could not open chat. Please try again.'); return; }
    await loadChats();await openChat(id,p);
  }
  window.startFriendChat=startFriendChat;
  async function peopleRows(query=''){
    let req=SB().from('profiles').select('id,username,display_name,avatar_url,bio,created_at').neq('id',U().id).order('created_at',{ascending:false}).limit(40);
    if(query)req=req.or('username.ilike.%'+query+'%,display_name.ilike.%'+query+'%');
    const {data,error}=await req;return {data:data||[],error};
  }
  async function renderPeople(target,query=''){
    if(!U()||!target)return;
    target.innerHTML='<div class="econ-muted">Finding E-CON users…</div>';
    const {data,error}=await peopleRows(query);if(error){target.innerHTML='<div class="econ-muted">Could not load users: '+esc(error.message)+'</div>';return;}
    if(!data.length){target.innerHTML='<div class="econ-muted">No users found yet. Invite someone to E-CON.</div>';return;}
    target.innerHTML='';
    for(const p of data){const rel=(FR()).find(r=>(r.sender_id===U().id&&r.recipient_id===p.id)||(r.sender_id===p.id&&r.recipient_id===U().id));const status=rel?.status==='accepted'?'Friends':rel?.status==='pending'?(rel.sender_id===U().id?'Request sent':'Request received'):'Suggested';const card=document.createElement('div');card.className='econ-user-card';card.innerHTML='<div class="avatar">'+avatarMarkup(p)+'</div><div class="econ-user-info"><strong>'+esc(p.display_name||p.username)+'</strong><small>@'+esc(p.username)+' · '+status+'</small></div><div class="econ-actions"><button class="econ-action" data-action="profile">Profile</button><button class="econ-action primary" data-action="message">Message</button>'+(rel?'':'<button class="econ-action" data-action="add">Add friend</button>')+'</div>';
      card.querySelector('[data-action=profile]').onclick=()=>openProfile(p);card.querySelector('[data-action=message]').onclick=()=>startFriendChat(p);card.querySelector('[data-action=add]')?.addEventListener('click',()=>sendFriendRequest(p.id));target.append(card);
    }
  }
  async function loadDiscoverPeople(){await renderPeople(document.getElementById('econPeopleList'));}window.econRefreshPeople=loadDiscoverPeople;
  document.getElementById('econRefreshPeople')?.addEventListener('click',loadDiscoverPeople);
  /* searchPeople is owned by script.module.js (bound to #search oninput). Do not override window.searchPeople here: that caused double-rendering on every keystroke. */
  
  
/* (removed duplicate #search input binding — script.module.js already handles search with debounce) */
async function loadMyGroups(){const box=document.getElementById('econGroupsList');const sb=SB(); const u=U(); if(!sb||!u?.id||!box)return;box.innerHTML='<div class="econ-muted">Loading groups…</div>';const {data:members,error}=await sb.from('conversation_members').select('conversation_id').eq('user_id',u.id);if(error){console.warn('Load groups failed',error.message); box.textContent='Could not load groups.';return;}const ids=(members||[]).map(x=>x.conversation_id);if(!ids.length){box.textContent='No groups yet. Create one to start a group conversation.';return;}const {data:groups,error:gErr}=await sb.from('conversations').select('id,title,created_at').in('id',ids).eq('is_group',true).order('created_at',{ascending:false}); if(gErr){console.warn('Load groups failed',gErr.message); box.textContent='Could not load groups.';return;} box.innerHTML='';if(!groups?.length){box.textContent='No groups yet. Create one to start a group conversation.';return;}for(const g of groups){const el=document.createElement('div');el.className='econ-user-card';el.innerHTML='<div class="avatar">�</div><div class="econ-user-info"><strong>'+esc(g.title||'Group conversation')+'</strong><small>Group chat</small></div><button class="econ-action primary">Open</button>';el.querySelector('button').onclick=()=>openChat(g.id,{display_name:g.title||'Group conversation',username:'group'});box.append(el);}}
  document.getElementById('econCreateGroup')?.addEventListener('click',async()=>{const sb=SB(),u=U(); if(!sb||!u?.id){showToast('Please sign in again.'); return;} if(window.EconGroups?.openCreate){window.EconGroups.openCreate();return;} const title=prompt('Choose a name for your group:');if(!title?.trim())return;const {data:id,error}=await sb.rpc('create_group_conversation',{group_title:title.trim(),member_ids:[]});if(error){showToast('Could not create group: '+error.message);return;}await loadMyGroups();await loadChats();await openChat(id,{display_name:title.trim(),username:'group'});});
  async function loadStories(){const box=document.getElementById('econStoriesList');const sb=SB(); const u=U(); if(!sb||!u?.id||!box)return;const {data:stories,error}=await sb.from('stories').select('id,user_id,caption,created_at,expires_at').gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false}).limit(50);if(error){box.textContent='Could not load status updates.';return;}box.innerHTML='';if(!stories?.length){box.textContent='No recent status updates. Share one to get started.';return;}const ids=[...new Set(stories.map(s=>s.user_id))];const {data:profiles}=ids.length?await sb.from('profiles').select('id,username,display_name,avatar_url').in('id',ids):{data:[]};const map=new Map((profiles||[]).map(p=>[p.id,p]));for(const st of stories){const p=map.get(st.user_id)||{};const el=document.createElement('div');el.className='econ-user-card';el.innerHTML='<div class="avatar">'+avatarMarkup(p)+'</div><div class="econ-user-info"><strong>'+esc(p.display_name||p.username||'E-CON user')+'</strong><small>'+esc(st.caption||'Shared a status')+' · '+new Date(st.created_at).toLocaleString()+'</small></div><button class="econ-action">View</button>';el.querySelector('button').onclick=async()=>{const s2=SB(),u2=U(); if(s2&&u2?.id&&st.user_id!==u2.id){ const {error:ve}=await s2.from('story_views').upsert({story_id:st.id,viewer_id:u2.id},{onConflict:'story_id,viewer_id'}); if(ve) console.warn('Story view failed',ve.message);} overlay('econStoryViewer','Status', '<p style="font-size:18px">'+esc(st.caption||'')+'</p><small style="color:var(--muted)">'+esc(p.display_name||p.username||'E-CON user')+'</small>');};box.append(el);}}
  document.getElementById('econStatusForm')?.addEventListener('submit',async e=>{e.preventDefault();const sb=SB(),u=U(); const input=document.getElementById('econStatusText');const caption=input?.value.trim();if(!caption)return; if(!sb||!u?.id){showToast('Please sign in again.'); return;} const {error}=await sb.from('stories').insert({user_id:u.id,caption});if(error){showToast('Could not post status: '+error.message);return;}input.value='';showToast('Status posted for 24 hours');await loadStories();});
  async function showNotifications(){const sb=SB(); const u=U(); if(!sb||!u?.id) return; const {data,error}=await sb.from('notifications').select('*').eq('user_id',u.id).order('created_at',{ascending:false}).limit(80);if(error){showToast('Could not load notifications: '+error.message);return;}const unread=(data||[]).filter(n=>!n.is_read).length;const body='<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><span style="color:var(--muted)">'+unread+' unread</span><button class="econ-action" data-mark-all>Mark all read</button></div><div id="econNoticeList">'+((data||[]).map(n=>'<div class="econ-notice" data-notice="'+esc(n.id)+'"><div style="flex:1"><strong>'+esc(n.title)+'</strong><div style="color:var(--muted);font-size:12px;margin-top:4px">'+esc(n.body)+'</div><small style="color:var(--muted)">'+new Date(n.created_at).toLocaleString()+'</small></div>'+(n.is_read?'':'<span class="econ-unread-dot">NEW</span>')+'</div>').join('')||'<div class="econ-muted">You are all caught up.</div>')+'</div>';
    const root=overlay('econNotificationsModal','Notifications',body);root.querySelector('[data-mark-all]').onclick=async()=>{const s2=SB(),u2=U(); if(!s2||!u2?.id) return; const {error:e2}=await s2.from('notifications').update({is_read:true}).eq('user_id',u2.id).eq('is_read',false); if(e2){console.warn('Mark all read failed',e2.message); return;} await showNotifications(); await refreshNotificationBadge();};root.querySelectorAll('[data-notice]').forEach(el=>el.onclick=async()=>{const s2=SB(),u2=U(); if(!s2||!u2?.id) return; const {error:e2}=await s2.from('notifications').update({is_read:true}).eq('id',el.dataset.notice).eq('user_id',u2.id); if(e2){console.warn('Mark read failed',e2.message); return;} await refreshNotificationBadge().catch(e=>console.warn('Badge refresh failed',e?.message||e));});const {error:e3}=await sb.from('notifications').update({is_read:true}).eq('user_id',u.id).eq('is_read',false); if(e3) console.warn('Mark notifications read failed',e3.message); await refreshNotificationBadge().catch(e=>console.warn('Badge refresh failed',e?.message||e));
  }
  async function refreshNotificationBadge(){const sb=SB(); const u=U(); if(!sb||!u?.id) return; const {count,error}=await sb.from('notifications').select('id',{count:'exact',head:true}).eq('user_id',u.id).eq('is_read',false); if(error){ console.warn('Notification badge failed',error.message); return; } const b=document.getElementById('econNotificationsBtn'); if(b) b.innerHTML='� Notifications'+(count?'<span class="econ-unread-dot">'+count+'</span>':''); }
  document.getElementById('econNotificationsBtn')?.addEventListener('click',showNotifications);
  function econSocialHidePresence(){try{return localStorage.getItem('econ-hide-presence')==='1'||localStorage.getItem('econ-hide-lastseen')==='1';}catch(_){return false;}}
  async function setPresence(online){const sb=SB(); const u=U(); if(!sb||!u?.id||econSocialHidePresence()) return; const {error}=await sb.from('user_presence').upsert({user_id:u.id,is_online:!!online,last_seen_at:new Date().toISOString(),updated_at:new Date().toISOString()},{onConflict:'user_id'}); if(error) console.warn('Presence update failed',error.message); }
  async function refreshSocial(){const u=U(); const sb=SB(); if(!u||!sb)return; try{await loadFriendData();}catch(_){} try{await loadDiscoverPeople();}catch(_){} try{await loadStories();}catch(_){} try{await loadMyGroups();}catch(_){} try{await refreshNotificationBadge();}catch(_){} }
  let bootedFor=null;
  function stopSocialPolling(){
    if(window.econSocialTimer){ clearInterval(window.econSocialTimer); window.econSocialTimer=null; }
    if(window.econNotificationChannel){ try{ const sb=SB(); if(sb) sb.removeChannel(window.econNotificationChannel); else window.econNotificationChannel.unsubscribe(); }catch(e){ console.warn('Notification channel cleanup failed', e?.message||e); } window.econNotificationChannel=null; }
  }
  async function bootSocialForUser(u){
    const sb0=SB();
    if(!u?.id || !sb0) return;
    bootedFor=u.id;
    stopSocialPolling();
    try{ await refreshSocial(); }catch(e){ console.warn('Social refresh failed', e?.message||e); }
    try{ await setPresence(true); }catch(e){ console.warn('Presence online failed', e?.message||e); }
    window.econSocialTimer=setInterval(async()=>{
      const cu=U(); const sb=SB();
      if(!cu?.id || !sb || cu.id!==bootedFor){ stopSocialPolling(); bootedFor=null; return; }
      if(document.hidden) return;
      try{ await refreshNotificationBadge(); }catch(e){ console.warn('Notification poll failed', e?.message||e); }
    },60000);
    try{
      const sb=SB();
      if(sb && U()?.id===u.id){
        window.econNotificationChannel=sb.channel('econ-notifications-'+u.id)
          .on('postgres_changes',{event:'INSERT',schema:'public',table:'notifications',filter:'user_id=eq.'+u.id},async payload=>{
            try{ await refreshNotificationBadge(); }catch(e){ console.warn('Notification refresh failed',e?.message||e); }
            try{ showToast(payload?.new?.title||'New notification'); }catch(_){ }
          }).subscribe();
      }
    }catch(e){ console.warn('Notification subscription failed', e?.message||e); }
  }
  if(window.__econSocialBootTimer) clearInterval(window.__econSocialBootTimer);
  window.__econSocialBootTimer=setInterval(()=>{
    const u=U(); const sb=SB();
    if(u?.id && sb && bootedFor!==u.id){ bootSocialForUser(u); }
    else if((!u?.id || !sb) && bootedFor){ bootedFor=null; stopSocialPolling(); }
  },800);
  window.addEventListener('pagehide',()=>{ const u=U(); const sb=SB(); if(u?.id && sb) setPresence(false).catch(e=>console.warn('Presence offline failed',e?.message||e)); });
  window.addEventListener('econ-signout',()=>{ stopSocialPolling(); bootedFor=null; const u=U(); const sb=SB(); if(u?.id && sb) setPresence(false).catch(()=>{}); });
  document.addEventListener('visibilitychange',()=>{ if(!document.hidden && bootedFor) { refreshNotificationBadge().catch(()=>{}); } });
  document.getElementById('me')?.addEventListener('click',async()=>{if(P())openProfile({...profile,id:U().id});});
  
})();

(function(){
 const old=document.getElementById('econCreateGroup'); if(!old)return;
 const btn=old.cloneNode(true); old.replaceWith(btn);
  btn.addEventListener('click',async()=>{
   if(window.EconGroups?.openCreate){window.EconGroups.openCreate();return;}
   const accepted=(FR()).filter(r=>r.status==='accepted');
  const ids=accepted.map(r=>r.sender_id===U().id?r.recipient_id:r.sender_id);
  const sb=SB(), u=U(); if(!sb||!u?.id) return; const {data:friends}=ids.length?await sb.from('profiles').select('id,username,display_name').in('id',ids):{data:[]};
  const title=prompt('Choose a name for your group (2–60 characters):'); if(!title||title.trim().length<2)return;
  let member_ids=[];
  if(friends?.length){const list=friends.map((p,i)=>(i+1)+'. '+(p.display_name||p.username)+' (@'+p.username+')').join('\\n');const selected=prompt('Add accepted friends by entering their numbers separated by commas. Leave blank for a group with only you.\\n\\n'+list,'');if(selected?.trim())member_ids=[...new Set(selected.split(',').map(x=>friends[Number(x.trim())-1]?.id).filter(Boolean))];}
  const {data:id,error}=await SB().rpc('create_group_conversation',{group_title:title.trim(),member_ids});
  if(error){showToast('Could not create group: '+error.message);return;}
  showToast('Group created');
  const {data:members}=await sb.from('conversation_members').select('conversation_id').eq('user_id',u.id);
  const groupIds=(members||[]).map(x=>x.conversation_id);
  const {data:groups}=groupIds.length?await sb.from('conversations').select('id,title').in('id',groupIds).eq('is_group',true):{data:[]};
  const box=document.getElementById('econGroupsList'); if(box){box.innerHTML='';(groups||[]).forEach(g=>{const el=document.createElement('div');el.className='econ-user-card';el.innerHTML='<div class="avatar">�</div><div class="econ-user-info"><strong>'+esc(g.title||'Group conversation')+'</strong><small>Group chat</small></div><button class="econ-action primary">Open</button>';el.querySelector('button').onclick=()=>openChat(g.id,{display_name:g.title||'Group conversation',username:'group'});box.append(el);});}
  await loadChats(); await openChat(id,{display_name:title.trim(),username:'group'});
 });
})();

