
// ── Mobile helpers ────────────────────────────────────────────
function isMobile(){ return window.innerWidth <= 768; }

function openMobileChat(){
  if(!isMobile()) return;
  var main = document.getElementById('mainPanel');
  var side = document.querySelector('.side');
  var backBtn = document.getElementById('backBtn');
  if(main){ main.style.position='fixed'; main.style.top='0'; main.style.left='0'; main.style.right='0'; main.style.bottom='0'; main.style.zIndex='100'; main.style.display='flex'; main.style.flexDirection='column'; }
  if(side) side.style.display='none';
  if(backBtn) backBtn.style.display='flex';
}

function closeChat(){
  if(!isMobile()) return;
  var main = document.getElementById('mainPanel');
  var side = document.querySelector('.side');
  var backBtn = document.getElementById('backBtn');
  if(main){ main.style.position=''; main.style.zIndex=''; main.style.display=''; }
  if(side) side.style.display='flex';
  if(backBtn) backBtn.style.display='none';
  CHAT = null;
}

// ============================================================
//  VibeChat — app.js
//  Real-time via BroadcastChannel, Seen receipts,
//  Email OTP simulation, AI Voice (TTS), 10-digit phone
// ============================================================

// ══════════════════════════════════════════════════════════════
//  FIREBASE CONFIG — Real-time cross-device chat + calls
//  HOW TO GET FREE CONFIG:
//  1. Go to console.firebase.google.com
//  2. Create project "VibeChat" → Disable Analytics → Create
//  3. Click "</>" Web app → Register → Copy config below
//  4. Build → Realtime Database → Create → Test Mode → Enable
// ══════════════════════════════════════════════════════════════
var FIREBASE_CONFIG = {
  apiKey:            "AIzaSyC__xzKIMxuB6-4avKu5harPrV64eLN8WY",
  authDomain:        "vibe-chat-9f204.firebaseapp.com",
  databaseURL:       "https://vibe-chat-9f204-default-rtdb.firebaseio.com",
  projectId:         "vibe-chat-9f204",
  storageBucket:     "vibe-chat-9f204.firebasestorage.app",
  messagingSenderId: "188493021211",
  appId:             "1:188493021211:web:77329231ce4f7a41c4b8be"
};

var DB = null;
var _fbInited = false;

function initFirebase() {
  if(_fbInited) return;
  try {
    if(FIREBASE_CONFIG.apiKey === 'YOUR_FIREBASE_API_KEY') return;
    if(!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
    DB = firebase.database();
    _fbInited = true;
    console.log("🔥 Firebase connected");
    // ── Real connection check — tells you if THIS device is actually
    //    reaching the cloud DB (not just BroadcastChannel, which only
    //    works between tabs on the SAME device) ──
    DB.ref(".info/connected").on("value", function(snap){
      if(snap.val()===true){
        console.log("🟢 Cloud sync ACTIVE — this device can talk to others");
      } else {
        console.warn("🔴 Cloud sync OFFLINE — check Firebase Realtime Database rules/config. Without this, messages only sync between browser tabs on the SAME device.");
      }
    });
  } catch(e) { console.warn("Firebase init:", e); }
}

function fbSend(key, msg) {
  if(!DB) return false;
  try { DB.ref("messages/"+key.replace(/[\.#$\[\]]/g,"_")).push(msg); return true; }
  catch(e) { return false; }
}

function fbListen(key, cb) {
  if(!DB) return;
  DB.ref("messages/"+key.replace(/[\.#$\[\]]/g,"_")).on("value", function(snap) {
    var msgs = [];
    snap.forEach(function(c) { msgs.push(c.val()); });
    msgs.sort(function(a,b){ return a.ts-b.ts; });
    cb(msgs);
  });
}

function fbUnlisten(key) {
  if(!DB) return;
  try { DB.ref("messages/"+key.replace(/[\.#$\[\]]/g,"_")).off(); } catch(e) {}
}

function fbSendSignal(to, data) {
  if(!DB||!ME) return;
  DB.ref("signals/"+to.replace(/[\.#$\[\]]/g,"_")).push({from:ME.email,data:data,ts:Date.now()});
}

function fbListenSignal(cb) {
  if(!DB||!ME) return;
  DB.ref("signals/"+ME.email.replace(/[\.#$\[\]]/g,"_")).on("child_added", function(snap) {
    var d=snap.val(); snap.ref.remove(); if(d) cb(d);
  });
}

function fbSetPresence(status) {
  if(!DB||!ME) return;
  DB.ref("presence/"+ME.email.replace(/[\.#$\[\]]/g,"_")).set({status:status,ts:Date.now(),name:ME.name});
}

function fbSyncUsers() {
  if(!DB||!ME) return;
  var users=uDB();
  Object.keys(users).forEach(function(email) {
    var u=users[email];
    // NOTE: pass is included so the SAME account can log in from another
    // device (see doLogin). This app has no server, so it's stored as-is,
    // same as it already was in localStorage.
    DB.ref("users/"+email.replace(/[\.#$\[\]]/g,"_")).set({name:u.name,email:u.email,phone:u.phone||"",bio:u.bio||"",avatar:u.avatar||"",pass:u.pass||"",lastSeen:u.lastSeen||Date.now()});
  });
  DB.ref("users").on("value", function(snap) {
    var local=uDB(); var changed=false;
    snap.forEach(function(c){ var u=c.val(); if(u&&u.email&&!local[u.email]){local[u.email]=u;changed=true;} });
    if(changed){ds("vc_u",local);if(typeof renderCts==="function")renderCts();}
  });
}

// ── State ────────────────────────────────────────────────────
var ME = null, CHAT = null, TAB = 'chats';
var callInt = null, callSec = 0;
var isRec = false, mRec = null, aCk = [];
var replyTo = null, fwdMsg = null;
var selEm = '😊', selBg = '#7C4DFF', selLang = 'English', selReport = '';
var otpStore = {};
var aiVoiceEnabled = true;
var typingTimer = null;
var BC = null; // BroadcastChannel for real-time
var pollTimer = null; // fallback polling
var _lastChatKey = null; // track current Firebase listener
var _peerConn = null; // WebRTC peer connection
var _localStream = null; // local media stream

// ── Constants ─────────────────────────────────────────────────
var EMOJIS=['😊','😂','❤️','🔥','👍','🎉','😎','🙏','💯','✨','😍','🤔','👏','🥳','😢','💪','🌟','🚀','🎵','🌈','😴','🤣','💀','🌸','😆','🥺','😅','🤦','🤷','👀','💥','🎯','🎁','🍕','🏆','🌙'];
var RXNS=['👍','❤️','😂','😮','😢','🔥','🙏','👎'];
var STAT_CLR=['#7C4DFF','#1565C0','#C62828','#6A1B9A','#E65100','#2E7D32','#37474F','#880E4F'];
var THEMES=['#7C4DFF','#E91E63','#2196F3','#00BCD4','#FF5722','#4CAF50','#FF9800','#9C27B0'];
var WALLS=['linear-gradient(135deg,#0D0A28,#2D1A7A)','linear-gradient(135deg,#0A0616,#3D1F80)','linear-gradient(135deg,#0A1428,#1A4A7A)','linear-gradient(135deg,#0A2818,#1A5C36)','linear-gradient(135deg,#1A0028,#5C0080)','linear-gradient(135deg,#001A2D,#003D5C)','linear-gradient(135deg,#1A1A2E,#16213E)','linear-gradient(135deg,#000,#1A0A3C)'];
var RPT_REASONS=['Spam','Harassment','Fake account','Inappropriate content','Hate speech','Scam or fraud','Other'];
var LANGS=['English','हिंदी','मराठी','ಕನ್ನಡ','ગુજરાતી'];
var LANG_CD={English:'en-US',हिंदी:'hi-IN',मराठी:'mr-IN',ಕನ್ನಡ:'kn-IN',ગુજરાતી:'gu-IN'};

// ── DB Helpers ────────────────────────────────────────────────
function dg(k){try{return JSON.parse(localStorage.getItem(k));}catch(e){return null;}}
function ds(k,v){localStorage.setItem(k,JSON.stringify(v));}
function uDB(){return dg('vc_u')||{};}
function cDB(){return dg('vc_c')||{};}
function mDB(){return dg('vc_m')||{};}
function stDB(){return dg('vc_st')||[];}
function caDB(){return dg('vc_ca')||[];}
function gDB(){return dg('vc_g')||{};}
function pDB(){return dg('vc_p')||{};}
function getPref(k,d){var p=pDB();return p[k]!==undefined?p[k]:d;}
function setPref(k,v){var p=pDB();p[k]=v;ds('vc_p',p);}
function cKey(a,b){return[a,b].sort().join('::');}
function getMK(key){return(mDB()[key]||[]).slice().sort(function(a,b){return a.ts-b.ts;});}
function getMF(a,b){return getMK(cKey(a,b));}
function saveM(key,msg){
  var m=mDB();
  if(!m[key])m[key]=[];
  // prevent duplicate
  for(var i=0;i<m[key].length;i++){if(String(m[key][i].id)===String(msg.id))return;}
  m[key].push(msg);
  ds('vc_m',m);
  broadcastEvent({type:'new_message',key:key,msg:msg});
}

// ── BroadcastChannel (real-time across tabs) ──────────────────
function initBC(){
  if(typeof BroadcastChannel==='undefined')return;
  try{
    BC=new BroadcastChannel('vibechat');
    BC.onmessage=function(e){onBCMsg(e.data);};
  }catch(err){}
}
function broadcastEvent(data){
  if(BC){try{BC.postMessage(data);}catch(e){}}
  // Also store in a shared event queue for same-tab polling
  var evts=dg('vc_evts')||[];
  evts.push(Object.assign({},data,{_ts:Date.now()}));
  if(evts.length>50)evts=evts.slice(-50);
  ds('vc_evts',evts);
}
function onBCMsg(data){
  if(!data||!ME)return;
  if(data.type==='new_message'){
    // Is this message for the current user?
    var key=data.key;
    var msg=data.msg;
    if(!msg)return;
    // save locally if not already there
    var m=mDB();
    if(!m[key])m[key]=[];
    var dup=false;
    for(var i=0;i<m[key].length;i++){if(String(m[key][i].id)===String(msg.id)){dup=true;break;}}
    if(!dup){m[key].push(msg);ds('vc_m',m);}
    // Refresh current chat if relevant
    if(CHAT){
      var ck=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
      if(ck===key){renderMsgs();markSeen(key);}
    }
    renderCts();
  }
  if(data.type==='seen'){
    if(CHAT){
      var ck=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
      if(ck===data.key)renderMsgs();
    }
  }
  if(data.type==='typing'){
    if(CHAT&&data.from!==ME.email){
      var ck=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
      if(ck===data.key)showTypingIndicator(data.name);
    }
  }
}

// Poll for new messages (fallback within same browser)
function startPoll(){
  clearInterval(pollTimer);
  pollTimer=setInterval(function(){
    if(!ME||!CHAT)return;
    var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
    var msgs=getMK(key);
    var area=document.getElementById('msgsArea');
    if(!area)return;
    var rendered=area.querySelectorAll('.msg-row').length;
    if(msgs.length!==rendered){renderMsgs();markSeen(key);}
    // also refresh unread badges
    renderCtsBadges();
  },1000);
}

// ── Seen / Read ───────────────────────────────────────────────
function markSeen(key){
  if(!ME)return;
  var m=mDB(); var msgs=m[key]||[];
  var changed=false;
  for(var i=0;i<msgs.length;i++){
    if(msgs[i].from!==ME.email&&!msgs[i].seen){
      msgs[i].seen=true; msgs[i].seenAt=Date.now(); changed=true;
    }
  }
  if(changed){ds('vc_m',m);broadcastEvent({type:'seen',key:key,seenBy:ME.email});}
}

// ============================================================
//  INIT — SPLASH → LOGIN/APP  (bulletproof transition)
// ============================================================
var currentStatType = 'text';
var statMediaData = null;
var _splashDone = false;

// ── Core transition function ───────────────────────────────────
function _hideSplash(){
  var sp = document.getElementById('SP');
  if(sp){
    sp.style.transition = 'opacity 0.4s';
    sp.style.opacity = '0';
    setTimeout(function(){
      sp.style.display = 'none';
      sp.style.zIndex = '-999';
      sp.style.pointerEvents = 'none';
    }, 420);
  }
}

function _showLogin(){
  var lg = document.getElementById('LG');
  var ap = document.getElementById('AP');
  if(ap) ap.style.display = 'none';
  if(lg){ lg.style.display = 'flex'; lg.style.opacity = '1'; lg.style.visibility = 'visible'; }
  document.body.classList.add('auth-mode');
}

function _showApp(){
  var lg = document.getElementById('LG');
  var ap = document.getElementById('AP');
  if(lg) lg.style.display = 'none';
  if(ap){ ap.style.display = 'flex'; ap.style.opacity = '1'; ap.style.visibility = 'visible'; }
  document.body.classList.remove('auth-mode');
}

function goAfterSplash() {
  if(_splashDone) return;
  _splashDone = true;
  _hideSplash();
  setTimeout(function(){
    try {
      var saved = dg('vc_me');
      var users = uDB();
      if(saved && saved.email && users[saved.email]){
        ME = users[saved.email];
        _showApp();
        startApp();
      } else {
        localStorage.removeItem('vc_me');
        _showLogin();
      }
    } catch(e) {
      console.warn('splash error:', e);
      _showLogin();
    }
  }, 100);
}

// ── Safe init ─────────────────────────────────────────────────
function safeInit() {
  // Connect to Firebase as early as possible — even before login — so
  // cross-device account lookup (doLogin) doesn't have to wait on it.
  try { initFirebase(); } catch(e) { console.warn('early firebase init error:', e); }

  // Build UI safely
  try { buildUI(); } catch(e) { console.warn('buildUI error:', e); }

  // Splash canvas safely
  try { initSplashCanvas(); } catch(e) { console.warn('canvas error:', e); }

  // Sparkles safely
  try {
    var wrap = document.getElementById('spSparkles');
    if(wrap) {
      for(var s=0;s<12;s++){
        var el=document.createElement('div'); el.className='sp-spark';
        var angle=Math.random()*360; var dist=60+Math.random()*40;
        var dx=Math.round(Math.cos(angle*Math.PI/180)*dist);
        var dy=Math.round(Math.sin(angle*Math.PI/180)*dist);
        el.style.cssText='left:50%;top:50%;margin:-3px;--dx:'+dx+'px;--dy:'+dy+'px;animation-delay:'+(Math.random()*1.2)+'s;animation-duration:'+(1.2+Math.random()*.8)+'s;background:'+(Math.random()>.5?'#B57BFF':'#00E5FF');
        wrap.appendChild(el);
      }
    }
  } catch(e) {}

  // Progress bar
  try {
    setTimeout(function(){
      var bar=document.getElementById('spBar');
      var glow=document.getElementById('spBarGlow');
      if(bar) bar.style.width='100%';
      if(glow) glow.style.left='180px';
    }, 80);
  } catch(e) {}

  // ── Auto-hide splash after 1.5s ──────────────────────────
  setTimeout(function(){ goAfterSplash(); }, 1500);
  // ── Safety nets ───────────────────────────────────────────
  setTimeout(function(){ goAfterSplash(); }, 3000);
  setTimeout(function(){ goAfterSplash(); }, 6000);
  // ── Tap to skip ───────────────────────────────────────────
  var sp2 = document.getElementById('SP');
  if(sp2){
    sp2.addEventListener('click', goAfterSplash);
    sp2.addEventListener('touchend', goAfterSplash);
  }
}

// ── Fire on DOMContentLoaded AND window.load (whichever first works) ──
var _initFired = false;
function fireInit() {
  if(_initFired) return;
  _initFired = true;
  safeInit();
}

// Use addEventListener so EmailJS / other scripts cannot overwrite it
document.addEventListener('DOMContentLoaded', fireInit);
window.addEventListener('load', fireInit);

// ── Absolute last resort — run after 800ms no matter what ────────
setTimeout(function(){
  if(!_initFired) { fireInit(); }
  // Force splash gone by 5s no matter what
  setTimeout(function(){ goAfterSplash(); }, 5000);
}, 800);

function initSplashCanvas(){
  var cv=document.getElementById('spCanvas');if(!cv)return;
  var ctx=cv.getContext('2d');
  var W=cv.width=window.innerWidth,H=cv.height=window.innerHeight;
  var particles=[];
  for(var i=0;i<120;i++){
    particles.push({
      x:Math.random()*W,y:Math.random()*H,
      r:Math.random()*2+.5,
      dx:(Math.random()-.5)*.4,dy:(Math.random()-.5)*.4,
      a:Math.random(),da:.005+Math.random()*.01,
      col:Math.random()>.5?'124,77,255':'0,229,255'
    });
  }
  // shooting stars
  var stars=[];
  function addStar(){
    stars.push({x:Math.random()*W,y:Math.random()*(H/2),len:80+Math.random()*120,speed:8+Math.random()*8,a:1});
  }
  setInterval(addStar,800);
  function draw(){
    ctx.clearRect(0,0,W,H);
    // radial bg glow
    var g=ctx.createRadialGradient(W/2,H/2,0,W/2,H/2,Math.max(W,H)/2);
    g.addColorStop(0,'rgba(40,10,80,.35)');g.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
    // particles
    particles.forEach(function(p){
      p.x+=p.dx;p.y+=p.dy;p.a+=p.da;
      if(p.x<0||p.x>W)p.dx*=-1;
      if(p.y<0||p.y>H)p.dy*=-1;
      var op=Math.abs(Math.sin(p.a))*.7+.1;
      ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,Math.PI*2);
      ctx.fillStyle='rgba('+p.col+','+op+')';ctx.fill();
    });
    // shooting stars
    stars.forEach(function(s,i){
      ctx.save();
      var gst=ctx.createLinearGradient(s.x,s.y,s.x+s.len,s.y+s.len*.3);
      gst.addColorStop(0,'rgba(255,255,255,0)');
      gst.addColorStop(1,'rgba(0,229,255,'+s.a+')');
      ctx.strokeStyle=gst;ctx.lineWidth=1.5;
      ctx.beginPath();ctx.moveTo(s.x,s.y);ctx.lineTo(s.x+s.len,s.y+s.len*.3);ctx.stroke();
      ctx.restore();
      s.x+=s.speed;s.y+=s.speed*.3;s.a-=.02;
      if(s.a<=0)stars.splice(i,1);
    });
    requestAnimationFrame(draw);
  }
  draw();
}

function buildUI(){
  var fns=[buildEmojis,buildStatEmojis,buildStatColors,buildThemes,buildLangs,buildWalls,buildRptOpts];
  fns.forEach(function(fn){ try{fn();}catch(e){console.warn('buildUI fn error:',e);} });
}

// ── Toast ─────────────────────────────────────────────────────
function toast(msg,ms){
  var t=document.getElementById('toast');
  t.textContent=msg;t.style.display='block';
  setTimeout(function(){t.classList.add('on');},10);
  if(!ms)ms=2500;
  setTimeout(function(){t.classList.remove('on');setTimeout(function(){t.style.display='none';},400);},ms);
}
function showMod(id){document.getElementById(id).style.display='flex';}
function hideMod(id){document.getElementById(id).style.display='none';}

// NOTE: the "AI concept explainer" (🤖 button in the chat input bar)
// is implemented in React — see the <script type="text/babel"> block
// at the bottom of index-1.html, which defines window.openConceptAI().

// ── AI Voice TTS ──────────────────────────────────────────────
function speak(text){
  if(!aiVoiceEnabled)return;
  if(!window.speechSynthesis)return;
  window.speechSynthesis.cancel();
  var u=new SpeechSynthesisUtterance(text);
  u.lang=LANG_CD[selLang]||'en-US';
  u.rate=1.05;u.pitch=1;u.volume=1;
  window.speechSynthesis.speak(u);
}
function toggleAIVoice(){
  aiVoiceEnabled=!aiVoiceEnabled;
  var btn=document.getElementById('aiVoiceToggle');
  if(btn){
    btn.classList.toggle('active',aiVoiceEnabled);
    btn.title=aiVoiceEnabled?'Voice ON':'Voice OFF';
  }
  toast(aiVoiceEnabled?'🔊 AI Voice ON':'🔇 AI Voice OFF');
}

// ============================================================
//  AUTH
// ============================================================
function authTab(t){
  document.getElementById('tbl').classList.toggle('on',t==='l');
  document.getElementById('tbr').classList.toggle('on',t==='r');
  document.getElementById('FL').style.display=t==='l'?'block':'none';
  document.getElementById('FR').style.display=t==='r'?'block':'none';
  // Register page is taller — allow body scroll
  document.body.classList.toggle('auth-mode', t==='r');
  if(t==='r') window.scrollTo(0,0);
}

// ── OTP — Real SMS (Fast2SMS) + Real Email (EmailJS) ──────────
// ╔══════════════════════════════════════════════════════════╗
// ║  SETUP GUIDE — fill in your keys below                  ║
// ║                                                          ║
// ║  📧 EmailJS (FREE — 200 emails/month)                   ║
// ║     1. Go to https://www.emailjs.com and sign up        ║
// ║     2. Add Email Service (Gmail/Outlook) → get          ║
// ║        SERVICE_ID                                        ║
// ║     3. Create Template → add variables:                  ║
// ║        {{to_email}}  {{to_name}}  {{otp_code}}          ║
// ║        → get TEMPLATE_ID                                 ║
// ║     4. Account → API Keys → get PUBLIC_KEY              ║
// ║                                                          ║
// ║  📱 Fast2SMS (FREE — Indian numbers)                    ║
// ║     1. Go to https://www.fast2sms.com and sign up       ║
// ║     2. Dashboard → Dev API → copy API key               ║
// ╚══════════════════════════════════════════════════════════╝

var EMAILJS_PUBLIC_KEY  = '59yQtE31BZkXs4h-6';   // e.g. 'abc123XYZ'
var EMAILJS_SERVICE_ID  = 'service_uoww03p';   // ← your Gmail service ID goes here (from EmailJS dashboard → Email Services)
var EMAILJS_TEMPLATE_ID = 'template_1hxo8tq';  // e.g. 'template_xxxxxx'

var _emailResendTimer = null;
var _otpResendTimer   = null;
var emailOtpVerified    = false;  // true once email OTP confirmed in register

function genOTP(){return String(Math.floor(100000+Math.random()*900000));}

// ── OTP BOX HELPERS (WhatsApp-style) ──────────────────────────
function otpBoxInput(box, groupId, isLast, autoVerifyType) {
  box.value = box.value.replace(/[^0-9]/g,'').slice(0,1);
  if(box.value) {
    box.classList.add('filled');
    var next = box.nextElementSibling;
    if(next && next.classList.contains('otp-box')) { next.focus(); }
  } else {
    box.classList.remove('filled');
  }
  if(isLast && box.value) {
    if(autoVerifyType === 'emailLogin') { autoVerifyEmailLoginOTP(); }
    else { autoVerifyEmailOTP(); }
  }
}

function otpBoxBack(e, box) {
  if(e.key === 'Backspace' && !box.value) {
    var prev = box.previousElementSibling;
    if(prev && prev.classList.contains('otp-box')) { prev.focus(); prev.value=''; prev.classList.remove('filled'); }
  }
}

function otpPaste(e, firstBox, groupId) {
  e.preventDefault();
  var pasted = (e.clipboardData||window.clipboardData).getData('text').replace(/[^0-9]/g,'').slice(0,6);
  var boxes = document.getElementById(groupId).querySelectorAll('.otp-box');
  for(var i=0;i<boxes.length;i++) {
    boxes[i].value = pasted[i] || '';
    if(pasted[i]) { boxes[i].classList.add('filled'); } else { boxes[i].classList.remove('filled'); }
  }
  if(pasted.length === 6) {
    if(groupId === 'emailLoginOtpBoxes') { autoVerifyEmailLoginOTP(); }
    else { autoVerifyEmailOTP(); }
  }
}

function getOTPFromBoxes(groupId) {
  var boxes = document.getElementById(groupId).querySelectorAll('.otp-box');
  var val = '';
  boxes.forEach(function(b){ val += b.value; });
  return val;
}

function setOTPBoxesState(groupId, state) {  // state: 'ok' | 'err' | ''
  var boxes = document.getElementById(groupId).querySelectorAll('.otp-box');
  boxes.forEach(function(b){ b.classList.remove('ok','err'); if(state) b.classList.add(state); });
}

function clearOTPBoxes(groupId) {
  var boxes = document.getElementById(groupId).querySelectorAll('.otp-box');
  boxes.forEach(function(b){ b.value=''; b.classList.remove('filled','ok','err'); });
}

// ── RESEND TIMER ───────────────────────────────────────────────
function startResendTimer(timerElId, seconds, onDone) {
  var el = document.getElementById(timerElId);
  var s = seconds;
  function tick() {
    if(!el) return;
    el.textContent = 'Resend in '+s+'s';
    s--;
    if(s < 0) { el.textContent = ''; if(onDone) onDone(); return; }
    setTimeout(tick, 1000);
  }
  tick();
}

// ── EMAIL OTP ──────────────────────────────────────────────────
function resetEmailOTP() {
  emailOtpVerified = false;
  document.getElementById('emailOtpRow').style.display = 'none';
  document.getElementById('emailOtpStatus').style.display = 'none';
  var rb = document.getElementById('rEmBtn');
  if(rb){ rb.disabled=false; rb.textContent='Get OTP'; }
  clearOTPBoxes('emailOtpBoxes');
  var _er=document.getElementById('emailOtpResult'); if(_er)_er.textContent='';
}

function sendEmailOTP(){
  var em = document.getElementById('rEm').value.trim().toLowerCase();
  if(!em || !em.includes('@') || !em.includes('.')){toast('Enter a valid email address!');return;}
  var btn = document.getElementById('rEmBtn');
  btn.disabled = true; btn.textContent = 'Sending…';

  var statusBar = document.getElementById('emailOtpStatus');
  var statusMsg = document.getElementById('emailOtpMsg');
  statusBar.style.display = 'flex';
  statusMsg.className = 'otp-msg sending';
  statusMsg.textContent = '📡 Sending OTP to ' + em + '…';

  var otp = genOTP();
  otpStore['email_'+em] = {otp:otp, t:Date.now()};

  // ── Try real EmailJS ──
  if(EMAILJS_PUBLIC_KEY !== 'YOUR_EMAILJS_PUBLIC_KEY') {
    emailjs.init(EMAILJS_PUBLIC_KEY);
    emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, {
      to_email : em,
      email    : em,   // alias — some templates expect {{email}} instead of {{to_email}}
      to_name  : document.getElementById('rNm').value.trim() || 'User',
      otp_code : otp
    })
    .then(function(){
      _onEmailOTPSent(em, btn, statusMsg, otp);
    })
    .catch(function(err){
      console.log('EmailJS error:', err);
      btn.disabled = false; btn.textContent = 'Get OTP';
      statusMsg.className = 'otp-msg';
      var detail = (err && err.text) ? err.text : (err && err.message) ? err.message : 'unknown error';
      statusMsg.textContent = '❌ Email failed: ' + detail;
    });
  } else {
    // Demo mode — no EmailJS key configured, OTP only logged to console
    console.log('📧 Demo Email OTP for', em, ':', otp);
    setTimeout(function(){
      _onEmailOTPSent(em, btn, statusMsg, otp);
    }, 800);
  }
}

function _onEmailOTPSent(em, btn, statusMsg, otp) {
  statusMsg.className = 'otp-msg sent';
  statusMsg.textContent = '✅ OTP sent to ' + em;
  document.getElementById('emailOtpRow').style.display = 'block';
  clearOTPBoxes('emailOtpBoxes');

  var first = document.querySelector('#emailOtpBoxes .otp-box');
  if(first) setTimeout(function(){ first.focus(); }, 100);
  startResendTimer('emailResendTimer', 60, function(){
    btn.disabled = false; btn.textContent = 'Resend';
  });
}

function autoVerifyEmailOTP() {
  var em = document.getElementById('rEm').value.trim().toLowerCase();
  var entered = getOTPFromBoxes('emailOtpBoxes');
  var st = otpStore['email_'+em];
  var res = document.getElementById('emailVerifyResult') || document.getElementById('emailOtpResult');
  if(!st) { setOTPBoxesState('emailOtpBoxes','err'); res.className='otp-result err'; res.textContent='❌ Send OTP first'; return; }
  if(Date.now()-st.t > 300000) { setOTPBoxesState('emailOtpBoxes','err'); res.className='otp-result err'; res.textContent='❌ OTP expired — Resend'; return; }
  if(st.otp === entered) {
    setOTPBoxesState('emailOtpBoxes','ok');
    res.className = 'otp-result ok';
    res.style.cssText = 'color:#00C853;font-size:16px;font-weight:700;text-align:center;padding:8px;';
    res.textContent = '✅ Email verified!';
    emailOtpVerified = true;
    updateRegStatus();
  } else {
    setOTPBoxesState('emailOtpBoxes','err');
    res.className = 'otp-result err';
    res.style.cssText = 'color:#F44336;font-size:14px;font-weight:600;text-align:center;padding:6px;';
    res.textContent = '❌ Wrong OTP — try again';
    emailOtpVerified = false;
    updateRegStatus();
    setTimeout(function(){ clearOTPBoxes('emailOtpBoxes'); res.textContent=''; var f=document.querySelector('#emailOtpBoxes .otp-box'); if(f)f.focus(); }, 1500);
  }
}

// ── LOGIN WITH GMAIL / EMAIL OTP ────────────────────────────────
function sendLoginOTP(){
  var em = document.getElementById('otpEm').value.trim().toLowerCase();
  if(!em || !em.includes('@') || !em.includes('.')){toast('Enter a valid email address!');return;}
  var u = uDB();
  var found = u[em];
  if(!found){
    Object.values(u).forEach(function(v){ if(v.email&&v.email.toLowerCase()===em) found=v; });
  }
  if(!found){toast('No account registered with this email!');return;}

  var btn = document.getElementById('sendOtpBtn');
  btn.disabled = true; btn.textContent = '📡 Sending…';
  var statusBar = document.getElementById('otpSendStatus');
  var statusMsg = document.getElementById('otpSendMsg');
  statusBar.style.display = 'flex';
  statusMsg.className = 'otp-msg sending';
  statusMsg.textContent = '📡 Sending OTP to ' + em + '…';

  var otp = genOTP();
  otpStore['loginEmail_'+em] = {otp:otp, t:Date.now(), email:found.email};

  if(EMAILJS_PUBLIC_KEY !== 'YOUR_EMAILJS_PUBLIC_KEY') {
    emailjs.init(EMAILJS_PUBLIC_KEY);
    emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, {
      to_email : em,
      email    : em,   // alias — some templates expect {{email}} instead of {{to_email}}
      to_name  : found.name || 'User',
      otp_code : otp
    })
    .then(function(){ _onEmailLoginOTPSent(em, btn, statusMsg); })
    .catch(function(err){
      console.log('EmailJS error:', err);
      statusMsg.className = 'otp-msg';
      statusMsg.textContent = '❌ Could not send email — check EmailJS setup in app.js';
      btn.disabled = false; btn.innerHTML = '<i class="fa fa-paper-plane"></i> Send OTP via Email';
    });
  } else {
    // No EmailJS key configured yet — see EMAILJS_SERVICE_ID etc. near the top of app.js
    console.log('📧 Demo Email OTP for', em, ':', otp);
    statusMsg.className = 'otp-msg';
    statusMsg.textContent = '⚠️ Add your EmailJS keys in app.js to send real emails';
    btn.disabled = false; btn.innerHTML = '<i class="fa fa-paper-plane"></i> Send OTP via Email';
  }
}

function _onEmailLoginOTPSent(em, btn, statusMsg) {
  statusMsg.className = 'otp-msg sent';
  statusMsg.textContent = '✅ OTP sent to ' + em;
  document.getElementById('otpEmDisplay').textContent = em;
  document.getElementById('otpStep1').style.display = 'none';
  document.getElementById('otpStep2').style.display = 'block';
  clearOTPBoxes('emailLoginOtpBoxes');
  document.getElementById('emailLoginOtpResult').textContent = '';
  var first = document.querySelector('#emailLoginOtpBoxes .otp-box');
  if(first) setTimeout(function(){ first.focus(); }, 100);
  startResendTimer('otpResendTimer', 60, function(){
    btn.disabled = false; btn.innerHTML = '<i class="fa fa-paper-plane"></i> Resend OTP';
  });
}

function autoVerifyEmailLoginOTP() {
  var em = document.getElementById('otpEm').value.trim().toLowerCase();
  var entered = getOTPFromBoxes('emailLoginOtpBoxes');
  var st = otpStore['loginEmail_'+em];
  var res = document.getElementById('emailLoginOtpResult');
  if(!st) { setOTPBoxesState('emailLoginOtpBoxes','err'); res.className='otp-result err'; res.textContent='❌ Send OTP first'; return; }
  if(Date.now()-st.t > 300000) { setOTPBoxesState('emailLoginOtpBoxes','err'); res.className='otp-result err'; res.textContent='❌ OTP expired — Resend'; return; }
  if(st.otp === entered) {
    setOTPBoxesState('emailLoginOtpBoxes','ok');
    res.className = 'otp-result ok';
    res.textContent = '✅ OTP correct! Logging in…';
    // auto login after short delay
    setTimeout(function(){
      var u = uDB();
      ME = u[st.email];
      if(!ME){ res.textContent='❌ Account error'; return; }
      ME.lastSeen=Date.now(); ds('vc_u',u);
      ds('vc_me',ME); hideMod('modOTP');
      document.getElementById('LG').style.display='none';
      document.getElementById('AP').style.display='flex';
      document.body.classList.remove('auth-mode');
      startApp();
    }, 700);
  } else {
    setOTPBoxesState('emailLoginOtpBoxes','err');
    res.className = 'otp-result err';
    res.textContent = '❌ Wrong OTP — try again';
    setTimeout(function(){ clearOTPBoxes('emailLoginOtpBoxes'); var f=document.querySelector('#emailLoginOtpBoxes .otp-box'); if(f)f.focus(); }, 1500);
  }
}

function doRegister(){
  var nm=document.getElementById('rNm').value.trim();
  var ph=document.getElementById('rPh').value.trim();
  var em=document.getElementById('rEm').value.trim().toLowerCase();
  var pw=document.getElementById('rPw').value;
  if(!nm){toast('Enter your full name!');return;}
  if(!ph||ph.length!==10||!/^\d+$/.test(ph)){toast('Enter valid 10-digit phone number!');return;}
  if(!em||!em.includes('@')){toast('Enter valid email address!');return;}
  if(!emailOtpVerified){toast('✉️ Verify your email first — Send Email OTP!');return;}
  if(!pw||pw.length<6){toast('Password must be at least 6 characters!');return;}
  // double-check OTPs not expired
  var emSt=otpStore['email_'+em];
  if(!emSt||Date.now()-emSt.t>300000){toast('Email OTP expired! Resend email OTP.');emailOtpVerified=false;updateRegStatus();return;}
  var u=uDB();
  if(u[em]){toast('Email already registered!');return;}
  // check phone not already registered (locally)
  var phoneTaken=false;
  Object.values(u).forEach(function(v){if(v.phone===ph)phoneTaken=true;});
  if(phoneTaken){toast('Phone number already registered!');return;}

  initFirebase();
  function createAccount(){
    u[em]={name:nm,phone:ph,email:em,pass:pw,bio:'Hey there! 💜',avatar:'',language:'English',created:Date.now(),lastSeen:Date.now()};
    ds('vc_u',u);
    toast('🎉 Account created! Login now');
    emailOtpVerified=false;
    // Push new user to the cloud immediately so a SECOND device can find
    // and log into this account right away (not just after 500ms locally).
    ME=u[em]; fbSyncUsers(); ME=null;
    authTab('l');
  }

  // Also check the cloud — someone may have registered this email/phone
  // from a different device that this browser doesn't know about.
  if(DB){
    DB.ref("users/"+em.replace(/[\.#$\[\]]/g,"_")).once("value")
      .then(function(snap){
        if(snap.val()){ toast('Email already registered!'); return; }
        DB.ref("users").once("value").then(function(all){
          var taken=false;
          all.forEach(function(c){ var v=c.val(); if(v&&v.phone===ph) taken=true; });
          if(taken){ toast('Phone number already registered!'); return; }
          createAccount();
        }).catch(createAccount); // if the read fails, don't block registration
      })
      .catch(createAccount);
  } else {
    createAccount();
  }
}

function doLogin(){
  var em=document.getElementById('lEm').value.trim().toLowerCase();
  var pw=document.getElementById('lPw').value;
  if(!em||!pw){toast('Enter email and password!');return;}
  initFirebase();
  var u=uDB();
  var user=u[em];
  if(!user){
    var vals=Object.values(u);
    for(var i=0;i<vals.length;i++){
      if(vals[i].email&&vals[i].email.toLowerCase()===em){user=vals[i];break;}
    }
  }
  // Found on THIS device's storage — log in right away.
  if(user){ _finishLogin(u, user, pw); return; }

  // Not found locally — this device may not be the one the account was
  // created on. Check the cloud before giving up, so the SAME account
  // can log in from a second phone/laptop.
  if(!DB){ toast('No account found! Please register.'); return; }
  toast('Checking account…');
  DB.ref("users/"+em.replace(/[\.#$\[\]]/g,"_")).once("value")
    .then(function(snap){
      var fbUser=snap.val();
      if(!fbUser){ toast('No account found! Please register.'); return; }
      var uu=uDB(); uu[em]=fbUser; ds('vc_u',uu);
      _finishLogin(uu, fbUser, pw);
    })
    .catch(function(){ toast('Network error — could not reach server.'); });
}

function _finishLogin(u, user, pw){
  if(user.pass!==pw){toast('Wrong password!');return;}
  ME=u[user.email]||user;
  ME.lastSeen=Date.now();ds('vc_u',u);
  ds('vc_me',ME);
  document.getElementById('LG').style.display='none';
  document.getElementById('AP').style.display='flex';
  document.body.classList.remove('auth-mode');
  startApp();
}

function doLogout(){
  if(!confirm('Logout?'))return;
  clearInterval(pollTimer);
  if(BC){try{BC.close();}catch(e){}}
  ME=null;CHAT=null;
  localStorage.removeItem('vc_me');
  document.getElementById('lEm').value='';
  document.getElementById('lPw').value='';
  document.getElementById('AP').style.display='none';
  document.getElementById('LG').style.display='flex';
  document.body.classList.remove('auth-mode');
  authTab('l');
  toast('Logged out 👋');
}

// ============================================================
//  START APP
// ============================================================
function startApp(){
  initBC();
  initFirebase();
  setTimeout(function(){ try{ fbSyncUsers(); fbSetPresence('online'); fbListenSignal(handleIncomingSignal); scanContactsOnVibeChat(); }catch(e){ console.warn('FB startup error:',e); } }, 2000);
  var av=ME.avatar||avURL(ME.name,'7C4DFF');
  document.getElementById('myAv').src=av;
  document.getElementById('myNm').textContent=ME.name;
  document.getElementById('myBio2').textContent=ME.bio||'Hey there! 💜';
  document.getElementById('setAv').src=av;
  document.getElementById('sNm').value=ME.name;
  document.getElementById('sBio').value=ME.bio||'';
  document.getElementById('sPh').value=ME.phone||'';
  document.getElementById('sEm').value=ME.email||'';
  selLang=ME.language||'English';
  updateLangBtns();
  var dark=getPref('dark',true);
  document.body.classList.toggle('light',!dark);
  document.getElementById('darkTog').checked=dark;
  applyFont(getPref('fs','m'));
  var aiV=document.getElementById('aiVoiceToggle');
  if(aiV)aiV.classList.toggle('active',aiVoiceEnabled);
  renderCts(); renderPinned(); renderArc();
  switchTab('chats');
  startPoll();
}

// ── Tab switching ─────────────────────────────────────────────
function switchTab(tab){
  var panels=document.querySelectorAll('.tab-pnl');
  for(var i=0;i<panels.length;i++){panels[i].classList.remove('on');panels[i].style.display='none';}
  var navs=document.querySelectorAll('.nav-btn');
  for(var i=0;i<navs.length;i++)navs[i].classList.remove('on');
  var pnl=document.getElementById('tp-'+tab);
  var nv=document.getElementById('nv-'+tab);
  if(pnl){pnl.style.display='flex';pnl.classList.add('on');}
  if(nv)nv.classList.add('on');
  TAB=tab;
  var titles={chats:'Chats',status:'Status',calls:'Calls',ai:'AI',settings:'Settings'};
  document.getElementById('secTitle').textContent=titles[tab]||tab;
  if(tab==='status')renderStatus();
  if(tab==='calls')renderCalls();
  if(tab==='settings')renderSettings();
}

// ============================================================
//  CONTACTS
// ============================================================

// ── Scan contacts — check who is on VibeChat (like WhatsApp) ──
function scanContactsOnVibeChat(){
  if(!DB||!ME) return;
  var all = cDB();
  var myCts = all[ME.email]||[];

  // Listen for ALL Firebase users in real-time
  DB.ref('users').on('value', function(snap){
    var fbUsers = {};
    snap.forEach(function(c){
      var u = c.val();
      if(u && u.phone) fbUsers[u.phone.replace(/[^0-9]/g,'').slice(-10)] = u;
      if(u && u.email) fbUsers[u.email.toLowerCase().trim()] = u;
    });

    var changed = false;
    var newFound = 0;

    myCts.forEach(function(ct){
      var ph = (ct.phone||'').replace(/[^0-9]/g,'').slice(-10);
      var em = (ct.email||'').toLowerCase().trim();
      var match = fbUsers[ph] || fbUsers[em];
      if(match && match.email !== ME.email){
        var wasOnVC = ct.onVibeChat;
        ct.onVibeChat = true;
        ct.email = match.email || ct.email;
        ct.fbName = match.name || ct.fbName;
        ct.avatar = match.avatar || ct.avatar;
        if(!wasOnVC){ changed=true; newFound++; }
      }
    });

    // Also auto-discover ALL Firebase users as potential contacts
    snap.forEach(function(c){
      var u = c.val();
      if(!u||!u.email||u.email===ME.email) return;
      // Check if already in contacts
      var already = myCts.some(function(ct){ return ct.email===u.email||(ct.phone&&ct.phone.replace(/[^0-9]/g,'').slice(-10)===(u.phone||'').replace(/[^0-9]/g,'').slice(-10)&&ct.phone); });
      if(!already && u.phone){
        // Auto add as VibeChat contact
        myCts.push({
          name: u.name||'VibeChat User',
          phone: u.phone||'',
          email: u.email,
          avatar: u.avatar||'',
          onVibeChat: true,
          autoDiscovered: true
        });
        changed = true; newFound++;
      }
    });

    if(changed){
      all[ME.email] = myCts;
      ds('vc_c', all);
      renderCts();
      if(newFound>0) toast('💜 '+newFound+' contact'+(newFound>1?'s are':' is')+' on VibeChat!');
    }
  });
}

function myCts(){return cDB()[ME.email]||[];}

function renderCts(){
  var list=document.getElementById('ctList');list.innerHTML='';
  var cts=myCts();
  var myGrps=Object.values(gDB()).filter(function(g){return g.members.indexOf(ME.email)>=0;});
  var pins=getPref('pins_'+ME.email,[]);
  var arcs=getPref('arcs_'+ME.email,[]);
  var blks=getPref('blks_'+ME.email,[]);
  var vis=cts.filter(function(c){return pins.indexOf(c.email)<0&&arcs.indexOf(c.email)<0&&blks.indexOf(c.email)<0;});

  // Split into VibeChat users and non-VibeChat
  var onVC = vis.filter(function(c){ return c.onVibeChat; });
  var notVC = vis.filter(function(c){ return !c.onVibeChat; });
  var grps = myGrps.filter(function(g){return pins.indexOf(g.id)<0&&arcs.indexOf(g.id)<0;});

  if(!vis.length && !grps.length){
    list.innerHTML='<div style="text-align:center;padding:50px 16px;color:var(--t2);font-size:13px">No contacts yet<br><br><span style="font-size:40px">💜</span><br><br>Tap <strong style="color:var(--p)">+</strong> to add</div>';
    return;
  }

  // Groups section
  if(grps.length){
    var gh = document.createElement('div');
    gh.style.cssText='padding:8px 16px 4px;font-size:11px;font-weight:700;color:#7C4DFF;letter-spacing:1px;text-transform:uppercase;';
    gh.textContent='Groups';
    list.appendChild(gh);
    grps.forEach(function(g,i){list.appendChild(buildGrpRow(g,i));});
  }

  // ON VIBECHAT section
  if(onVC.length){
    var h1 = document.createElement('div');
    h1.style.cssText='padding:8px 16px 4px;font-size:11px;font-weight:700;color:#00E5FF;letter-spacing:1px;text-transform:uppercase;display:flex;align-items:center;gap:6px;';
    h1.innerHTML='<span style="width:8px;height:8px;border-radius:50%;background:#00E5FF;display:inline-block;"></span> On VibeChat ('+onVC.length+')';
    list.appendChild(h1);
    onVC.forEach(function(c,i){list.appendChild(buildCtRow(c,i));});
  }

  // INVITE section
  if(notVC.length){
    var h2 = document.createElement('div');
    h2.style.cssText='padding:12px 16px 4px;font-size:11px;font-weight:700;color:#888;letter-spacing:1px;text-transform:uppercase;';
    h2.textContent='Invite to VibeChat ('+notVC.length+')';
    list.appendChild(h2);
    notVC.forEach(function(c,i){list.appendChild(buildCtRow(c,i));});
  }
}

function renderCtsBadges(){
  // Just re-render the sidebar without opening chats
  var list=document.getElementById('ctList');if(!list)return;
  renderCts();
}

function getUnread(email){
  var key=cKey(ME.email,email);
  var msgs=getMK(key);
  return msgs.filter(function(m){return m.from!==ME.email&&!m.seen;}).length;
}

function buildCtRow(ct,i){
  var msgs=getMF(ME.email,ct.email);
  var last=msgs.length?msgs[msgs.length-1]:null;
  var unread=getUnread(ct.email);
  var div=document.createElement('div');
  div.className='ct-row';
  div.style.cssText='display:flex;align-items:center;padding:12px 16px;cursor:pointer;border-bottom:1px solid rgba(255,255,255,.04);transition:background .15s;position:relative;';
  div.onmouseenter=function(){this.style.background='rgba(124,77,255,.08)';};
  div.onmouseleave=function(){this.style.background='';};
  div.onclick=function(){openChat(ct);};

  var av=ct.avatar||avURL(ct.name,getClr(ct.name));

  // Online status dot
  var isOnline = ct.onVibeChat;
  var onlineDot = isOnline ? '<div style="position:absolute;bottom:2px;right:2px;width:11px;height:11px;border-radius:50%;background:#4CAF50;border:2px solid #0A0616;"></div>' : '';

  // Unread badge
  var badge = unread>0 ? '<div style="background:#7C4DFF;color:#fff;font-size:11px;font-weight:700;min-width:20px;height:20px;border-radius:10px;display:flex;align-items:center;justify-content:center;padding:0 4px;">'+unread+'</div>' : '';

  // VibeChat badge (like WhatsApp shows "on WhatsApp")
  var vcBadge = ct.onVibeChat
    ? '<span style="background:linear-gradient(135deg,#7C4DFF,#00E5FF);color:#fff;font-size:9px;font-weight:800;padding:2px 8px;border-radius:20px;letter-spacing:.5px;white-space:nowrap;">✓ VibeChat</span>'
    : '<span style="background:rgba(255,255,255,.07);color:#666;font-size:9px;padding:2px 6px;border-radius:20px;white-space:nowrap;">Invite</span>';

  // Subtitle
  var subTxt;
  if(last){
    var prefix = last.from===ME.email ? '<span style="color:#aaa;">You: </span>' : '';
    subTxt = prefix + prevTxt(last);
  } else if(ct.onVibeChat){
    subTxt = '<span style="color:#7C4DFF;font-size:12px;">Say hi on VibeChat 👋</span>';
  } else {
    subTxt = '<span style="color:#555;font-size:12px;">📲 '+ct.phone+'</span>';
  }

  // Time
  var timeStr = last ? fmtT(last.ts) : '';

  // Tick marks for last message
  var ticks = '';
  if(last && last.from===ME.email){
    ticks = last.seen
      ? '<span style="color:#00E5FF;font-size:10px;">✓✓</span> '
      : '<span style="color:#aaa;font-size:10px;">✓</span> ';
  }

  div.innerHTML =
    '<div style="position:relative;flex-shrink:0;margin-right:14px;">' +
      '<img src="'+av+'" style="width:54px;height:54px;border-radius:50%;object-fit:cover;border:2px solid '+( ct.onVibeChat?'rgba(0,229,255,.3)'  :'rgba(255,255,255,.05)')+';" alt=""/>' +
      onlineDot +
    '</div>' +
    '<div style="flex:1;min-width:0;">' +
      '<div style="display:flex;align-items:center;margin-bottom:2px;">' +
        '<span style="font-weight:600;font-size:15px;color:#fff;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+esc(ct.name)+'</span>' +
        '<span style="font-size:11px;color:#888;white-space:nowrap;">'+ticks+timeStr+'</span>' +
      '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;">' +
        '<span style="font-size:13px;color:#aaa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px;">'+subTxt+'</span>' +
        '<div style="display:flex;align-items:center;gap:6px;">'+badge+vcBadge+'</div>' +
      '</div>' +
    '</div>';

  return div;
}

function buildGrpRow(g,i){
  var msgs=getMK(cKey('group',g.id));
  var last=msgs.length?msgs[msgs.length-1]:null;
  var div=document.createElement('div');div.className='ct-row';
  div.onclick=function(){openGrpChat(g);};
  div.innerHTML='<div style="width:48px;height:48px;border-radius:50%;background:linear-gradient(135deg,#7C4DFF,#00E5FF);display:flex;align-items:center;justify-content:center;font-size:22px;flex-shrink:0">👥</div>'+
    '<div class="ct-inf"><div style="display:flex;align-items:center;gap:6px"><span class="ct-nm">'+esc(g.name)+'</span><span class="gtag">GROUP</span></div>'+
    '<span class="ct-ls">'+(last?prevTxt(last):g.members.length+' members')+'</span></div>'+
    '<div class="ct-meta"><span class="ct-tm">'+(last?fmtT(last.ts):'')+'</span></div>';
  return div;
}

function prevTxt(m){
  if(m.type==='image')return'📷 Photo';
  if(m.type==='video')return'🎥 Video';
  if(m.type==='voice')return'🎤 Voice';
  if(m.type==='document')return'📄 '+(m.fileName||'File');
  if(m.type==='location')return'📍 Location';
  return esc((m.text||'').substring(0,40));
}

function filterCts(q){
  var cts=myCts().filter(function(c){return c.name.toLowerCase().indexOf(q.toLowerCase())>=0||c.phone.indexOf(q)>=0;});
  var list=document.getElementById('ctList');list.innerHTML='';
  cts.forEach(function(c){
    var d=document.createElement('div');d.className='ct-row';
    d.onclick=function(){openChat(c);};
    d.innerHTML='<img src="'+(c.avatar||avURL(c.name,getClr(c.name)))+'" class="ct-av" alt=""/><div class="ct-inf"><span class="ct-nm">'+esc(c.name)+'</span><span class="ct-ls">'+c.phone+'</span></div>';
    list.appendChild(d);
  });
}


// ── Live phone lookup when adding contact (like WhatsApp) ─────
var _lookupTimer = null;
function lookupPhone(ph){
  var ld = document.getElementById('phoneLookup');
  var nf = document.getElementById('phoneNotFound');
  if(ld) ld.style.display='none';
  if(nf) nf.style.display='none';
  if(!ph || ph.length < 10) return;
  clearTimeout(_lookupTimer);
  _lookupTimer = setTimeout(function(){
    // Search local users first
    var allUsers = uDB();
    var found = null;
    Object.values(allUsers).forEach(function(u){
      if(u.email !== ME.email && u.phone && u.phone.replace(/[^0-9]/g,'').slice(-10) === ph) found = u;
    });

    function showResult(user){
      if(user){
        // Auto-fill name if empty
        var nmField = document.getElementById('ctNm');
        if(nmField && !nmField.value.trim()) nmField.value = user.name;
        var av = user.avatar || avURL(user.name, getClr(user.name));
        var ldAv = document.getElementById('lookupAv');
        var ldNm = document.getElementById('lookupNm');
        if(ldAv) ldAv.src = av;
        if(ldNm) ldNm.textContent = user.name;
        if(ld) ld.style.display='block';
        if(nf) nf.style.display='none';
      } else {
        if(ld) ld.style.display='none';
        if(nf) nf.style.display='block';
      }
    }

    if(found){ showResult(found); return; }

    // Search Firebase
    if(DB){
      DB.ref('users').once('value', function(snap){
        var fbFound = null;
        snap.forEach(function(c){
          var u = c.val();
          if(u && u.email !== ME.email && u.phone && u.phone.replace(/[^0-9]/g,'').slice(-10) === ph) fbFound = u;
        });
        showResult(fbFound);
      });
    } else {
      showResult(null);
    }
  }, 500);
}

function saveCt(){
  var nm=document.getElementById('ctNm').value.trim();
  var ph=document.getElementById('ctPh').value.trim();
  var em=document.getElementById('ctEm')?document.getElementById('ctEm').value.trim():'';
  if(!nm){toast('Enter contact name!');return;}
  if(!ph||ph.length!==10||!/^\d+$/.test(ph)){toast('Enter valid 10-digit phone!');return;}
  if(!em) em=ph+'@vibechat.local';

  // Check local users by phone
  var vcUser=null;
  Object.values(uDB()).forEach(function(u){
    if(u.phone&&u.phone.replace(/[^0-9]/g,'').slice(-10)===ph&&u.email!==ME.email) vcUser=u;
  });

  function doSave(fbUser){
    var finalUser = fbUser||vcUser;
    var finalEm   = finalUser ? finalUser.email : em;
    var finalAv   = finalUser ? (finalUser.avatar||'') : '';
    var finalNm   = nm; // keep user-entered name

    var all=cDB();
    if(!all[ME.email]) all[ME.email]=[];

    // Remove existing duplicate so we can update it
    all[ME.email]=all[ME.email].filter(function(c){
      return c.phone!==ph && c.email!==finalEm;
    });

    var ct={name:finalNm,phone:ph,email:finalEm,avatar:finalAv,onVibeChat:!!finalUser,added:Date.now()};
    all[ME.email].push(ct);
    ds('vc_c',all);

    // Clear form
    document.getElementById('ctNm').value='';
    document.getElementById('ctPh').value='';
    if(document.getElementById('ctEm')) document.getElementById('ctEm').value='';
    if(document.getElementById('ctMatch')) document.getElementById('ctMatch').style.display='none';

    hideMod('modAddCt');
    renderCts();

    if(finalUser){
      toast('✅ '+finalNm+' saved! Opening chat...');
      // Open chat immediately
      setTimeout(function(){ openChat(ct); }, 400);
    } else {
      toast('✅ Contact saved!');
    }
  }

  if(DB){
    DB.ref('users').once('value',function(snap){
      var fbUser=null;
      snap.forEach(function(child){
        var u=child.val();
        if(u&&u.phone&&u.phone.replace(/[^0-9]/g,'').slice(-10)===ph&&u.email!==ME.email) fbUser=u;
      });
      doSave(fbUser);
    },function(err){ doSave(vcUser); });
  } else {
    doSave(vcUser);
  }
}

// ============================================================
//  GROUPS
// ============================================================
function openMakeGroup(){
  var list=document.getElementById('gMemList');list.innerHTML='';
  myCts().forEach(function(c){
    var row=document.createElement('div');row.className='m-row';
    row.innerHTML='<input type="checkbox" id="gm_'+c.email+'" value="'+c.email+'"/><img src="'+(c.avatar||avURL(c.name,getClr(c.name)))+'" alt=""/><span>'+esc(c.name)+'</span>';
    list.appendChild(row);
  });
  showMod('modMkGrp');
}

function makeGroup(){
  var nm=document.getElementById('gNm').value.trim();
  var desc=document.getElementById('gDesc').value.trim();
  if(!nm){toast('Enter group name!');return;}
  var cbs=document.querySelectorAll('#gMemList input:checked');
  var members=[];
  for(var i=0;i<cbs.length;i++)members.push(cbs[i].value);
  if(!members.length){toast('Select at least 1 member!');return;}
  var grps=gDB();var id='grp_'+Date.now();
  grps[id]={id:id,name:nm,desc:desc,members:[ME.email].concat(members),admins:[ME.email],owner:ME.email,created:Date.now()};
  ds('vc_g',grps);hideMod('modMkGrp');
  document.getElementById('gNm').value='';
  document.getElementById('gDesc').value='';
  renderCts();toast('Group "'+nm+'" created 🎉');
}

function openGrpChat(g){
  CHAT=Object.assign({},g,{isGroup:true});
  switchTab('chats');
  document.getElementById('chatHdr').style.display='flex';
  document.getElementById('welcome').style.display='none';
  document.getElementById('msgsArea').style.display='flex';
  document.getElementById('inpBar').style.display='flex';
  document.getElementById('chatAv').src=avURL(g.name,'7C4DFF');
  document.getElementById('chatNm').textContent=g.name;
  document.getElementById('chatSub').textContent=g.members.length+' members';
  updLabels();cancelReply();renderMsgs();
}

function onHdrClick(){
  if(!CHAT)return;
  if(CHAT.isGroup)showGrpInfo(CHAT);
  else toast(CHAT.name+' — '+CHAT.phone);
}

function showGrpInfo(g){
  var grps=gDB();var grp=grps[g.id]||g;
  var isAdm=grp.admins.indexOf(ME.email)>=0;
  var html='<div style="text-align:center;margin-bottom:16px"><div style="font-size:48px">👥</div>'+
    '<div style="font-size:20px;font-weight:700;color:var(--t1)">'+esc(grp.name)+'</div>'+
    (grp.desc?'<div style="font-size:13px;color:var(--t2);margin-top:4px">'+esc(grp.desc)+'</div>':'')+
    '<div style="font-size:12px;color:var(--t2);margin-top:6px">'+fmtDate(grp.created)+'</div></div>'+
    '<div style="font-size:13px;font-weight:700;color:var(--t2);text-transform:uppercase;margin-bottom:10px">'+grp.members.length+' Members</div>';
  grp.members.forEach(function(em){
    var isOwner=em===grp.owner;var isAdmin=grp.admins.indexOf(em)>=0;
    var u=uDB()[em];var ct=myCts().filter(function(c){return c.email===em;})[0];
    var dn=ct?ct.name:(u?u.name:em);
    var av=(u&&u.avatar)?u.avatar:avURL(dn,getClr(dn));
    html+='<div class="gi-row"><img src="'+av+'" style="width:32px;height:32px;border-radius:50%;object-fit:cover;" alt=""/>'+
      '<span style="font-size:14px;color:var(--t1)">'+esc(dn)+'</span>'+
      '<span class="role '+(isOwner?'role-ow':isAdmin?'role-ad':'role-mb')+'">'+
      (isOwner?'Owner':isAdmin?'Admin':'Member')+'</span></div>';
  });
  if(isAdm)html+='<button class="btn btn-o" style="margin-top:14px" onclick="addGrpMem(\''+grp.id+'\')"><i class="fa fa-user-plus"></i> Add Member</button>';
  html+='<button class="btn btn-r" style="margin-top:8px" onclick="leaveGrp(\''+grp.id+'\')"><i class="fa fa-sign-out-alt"></i> Leave Group</button>';
  document.getElementById('grpInfoBody').innerHTML=html;
  showMod('modGrpInfo');
}

function addGrpMem(gid){
  var e=prompt('Contact email or phone to add:');if(!e)return;
  var ct=myCts().filter(function(c){return c.email.toLowerCase()===e.toLowerCase()||c.phone===e;})[0];
  if(!ct){toast('Contact not found!');return;}
  var grps=gDB();
  if(grps[gid].members.indexOf(ct.email)<0){
    grps[gid].members.push(ct.email);ds('vc_g',grps);
    toast(ct.name+' added ✅');showGrpInfo(grps[gid]);
  }else toast('Already a member!');
}

function leaveGrp(gid){
  if(!confirm('Leave this group?'))return;
  var grps=gDB();
  grps[gid].members=grps[gid].members.filter(function(e){return e!==ME.email;});
  if(grps[gid].owner===ME.email&&grps[gid].members.length){
    grps[gid].owner=grps[gid].members[0];
    grps[gid].admins=[grps[gid].members[0]];
  }
  ds('vc_g',grps);hideMod('modGrpInfo');CHAT=null;
  document.getElementById('chatHdr').style.display='none';
  document.getElementById('msgsArea').style.display='none';
  document.getElementById('inpBar').style.display='none';
  document.getElementById('welcome').style.display='flex';
  renderCts();toast('Left group');
}

// ============================================================
//  OPEN CHAT
// ============================================================
function openChat(ct){
  openMobileChat();
  CHAT=ct;switchTab('chats');
  document.getElementById('chatHdr').style.display='flex';
  document.getElementById('welcome').style.display='none';
  document.getElementById('msgsArea').style.display='flex';
  document.getElementById('inpBar').style.display='flex';
  var av=ct.avatar||avURL(ct.name,getClr(ct.name));
  document.getElementById('chatAv').src=av;
  document.getElementById('chatNm').textContent=ct.name;
  // Show online status based on lastSeen
  var u=uDB()[ct.email];
  var lastSeen=u?u.lastSeen:0;
  var diff=Date.now()-lastSeen;
  var onlineTxt=diff<120000?'online':('last seen '+fmtDT(lastSeen));
  document.getElementById('chatSub').textContent=onlineTxt;
  var wk='wall_'+cKey(ME.email,ct.email);
  document.getElementById('msgsArea').style.background=getPref(wk,'')||'var(--bg)';
  updLabels();cancelReply();
  var key=ct.isGroup?cKey('group',ct.id):cKey(ME.email,ct.email);
  markSeen(key);
  // ── Firebase real-time listener ──
  if(DB) {
    if(_lastChatKey && _lastChatKey!==key) fbUnlisten(_lastChatKey);
    _lastChatKey = key;
    fbListen(key, function(fbMsgs) {
      var local=mDB(); if(!local[key])local[key]=[];
      var changed=false;
      fbMsgs.forEach(function(m){
        if(!m||!m.id)return;
        var dup=false;
        for(var i=0;i<local[key].length;i++){if(String(local[key][i].id)===String(m.id)){dup=true;break;}}
        if(!dup){local[key].push(m);changed=true;}
      });
      if(changed)ds('vc_m',local);
      renderMsgs(); renderCts(); markSeen(key);
    });
  } else {
    renderMsgs();
  }
  document.getElementById('msgInp').focus();
}

function updLabels(){
  if(!CHAT)return;
  var id=CHAT.isGroup?CHAT.id:CHAT.email;
  var pins=getPref('pins_'+ME.email,[]);
  var arcs=getPref('arcs_'+ME.email,[]);
  var pe=document.getElementById('pinTxt');var ae=document.getElementById('arcTxt');
  if(pe)pe.textContent=pins.indexOf(id)>=0?'Unpin Chat':'Pin Chat';
  if(ae)ae.textContent=arcs.indexOf(id)>=0?'Unarchive':'Archive';
}

// ── Typing indicator ──────────────────────────────────────────
function onTyping(){
  if(!CHAT||!ME)return;
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  broadcastEvent({type:'typing',key:key,from:ME.email,name:ME.name});
}

var typingTimeout=null;
function showTypingIndicator(name){
  var bar=document.getElementById('typingBar');
  if(!bar)return;
  bar.innerHTML='<span class="td"></span><span class="td"></span><span class="td"></span> <span style="margin-left:4px">'+esc(name)+' is typing...</span>';
  bar.style.display='flex';
  clearTimeout(typingTimeout);
  typingTimeout=setTimeout(function(){bar.style.display='none';bar.innerHTML='';},2500);
}

// ============================================================
//  MESSAGES
// ============================================================
function renderMsgs(){
  var area=document.getElementById('msgsArea');area.innerHTML='';
  if(!CHAT)return;

  // Add typing bar placeholder
  var tBar=document.createElement('div');
  tBar.id='typingBar';tBar.className='typing-bar';
  tBar.style.display='none';

  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  var msgs=getMK(key);
  if(!msgs.length){
    area.innerHTML='<div class="bub sys">Say hello to '+esc(CHAT.name)+'! 💜</div>';
    area.appendChild(tBar);return;
  }
  var lastD='';
  msgs.forEach(function(m,i){
    var ds2=new Date(m.ts).toDateString();
    if(ds2!==lastD){
      var dd=document.createElement('div');dd.className='dt-bar';
      dd.innerHTML='<span>'+fmtDate(m.ts)+'</span>';
      area.appendChild(dd);lastD=ds2;
    }
    area.appendChild(buildBub(m,i));
    // Show "Seen" under the last sent message that is seen
    if(m.from===ME.email&&m.seen&&i===msgs.length-1){
      var sr=document.createElement('div');sr.className='seen-row';
      sr.textContent='✓✓ Seen';area.appendChild(sr);
    }
  });
  area.appendChild(tBar);
  area.scrollTop=area.scrollHeight;
}

function buildBub(m,idx){
  var sent=m.from===ME.email;
  var row=document.createElement('div');row.className='msg-row '+(sent?'sent':'recv');
  var bub=document.createElement('div');bub.className='bub '+(sent?'sent':'recv')+(m.ai?' ai-b':'');
  bub.dataset.mid=String(m.id||m.ts);
  if(m.ai)bub.innerHTML+='<span class="ai-lbl">🤖 VibeChat AI</span>';
  if(m.forwarded)bub.innerHTML+='<div class="fwd-lbl"><i class="fa fa-share"></i> Forwarded</div>';
  if(!sent&&CHAT&&CHAT.isGroup){
    var su=uDB()[m.from];var sc=myCts().filter(function(c){return c.email===m.from;})[0];
    var sn=sc?sc.name:(su?su.name:m.from);
    bub.innerHTML+='<div class="snm" style="color:'+hashClr(m.from)+'">'+esc(sn)+'</div>';
  }
  if(m.replyTo){
    var rm=findM(m.replyTo);
    if(rm){
      var ra=rm.from===ME.email?'You':(CHAT?CHAT.name:'');
      bub.innerHTML+='<div class="rq" onclick="scrollToM(\''+m.replyTo+'\')"><div class="rq-w">'+esc(ra)+'</div><div class="rq-t">'+esc(rm.text||'[media]')+'</div></div>';
    }
  }
  if(m.type==='image'){
    bub.innerHTML+='<img src="'+m.data+'" class="mimg" onclick="viewImg(\''+m.data+'\')" alt="Photo"/>';
  }else if(m.type==='video'){
    bub.innerHTML+='<video src="'+m.data+'" class="mimg" controls></video>';
  }else if(m.type==='voice'||m.type==='audio'){
    bub.innerHTML+='<div class="vbub"><button class="vplay" onclick="playAud(\''+m.data+'\')"><i class="fa fa-play"></i></button><div class="vwave"></div><span style="font-size:11px;color:var(--t2)">'+(m.duration||'0:02')+'</span></div>';
  }else if(m.type==='document'||m.type==='folder'){
    var ico=m.type==='folder'?'📁':'📄';var clr=m.type==='folder'?'#FFC107':'#7C4DFF';
    bub.innerHTML+='<div class="fb"><div class="fi" style="background:'+clr+'22">'+ico+'</div><div><div style="font-size:13px;font-weight:600;color:var(--t1)">'+esc(m.fileName||'File')+'</div><div style="font-size:11px;color:var(--t2)">'+(m.fileSize||'')+'</div></div></div>';
  }else if(m.type==='location'){
    bub.innerHTML+='<div class="fb"><div class="fi" style="background:#F4433622">📍</div><div><div style="font-size:13px;font-weight:600;color:var(--t1)">Location</div><div style="font-size:11px;color:var(--t2)">'+esc(m.text)+'</div></div></div>';
  }else if(m.type==='contact_card'){
    bub.innerHTML+='<div class="fb"><div class="fi" style="background:#7C4DFF22">👤</div><div><div style="font-size:13px;font-weight:600;color:var(--t1)">'+esc(m.text)+'</div><div style="font-size:11px;color:var(--t2)">Contact</div></div></div>';
  }else{
    var txt=(m.text||'').replace(/@(\w+)/g,'<span class="mention">@$1</span>');
    var _tid='mtxt_'+Math.random().toString(36).slice(2,9);
    _msgOrigText[_tid]=m.text||'';
    bub.innerHTML+='<span id="'+_tid+'">'+esc2(txt)+'</span> <button class="translate-btn" onclick="translateBubble(this,\''+_tid+'\')" title="Translate"><i class="fa fa-globe"></i></button>';
    // 🚨 Scam/cyber-safety check — only for messages FROM the other
    // person that contain a link; best-effort, never blocks rendering.
    if(m.from!==ME.email && /https?:\/\/\S+/i.test(m.text||'')){
      scanBubbleForRisk(bub, m.text, String(m.id||m.ts));
    }
    // AI-sent text answers carry where the answer came from — show it
    // the same way the private AI tab does, so it's not silent here.
    if(m.ai && (m.aiCached || m.aiGrounded!==undefined)){
      var badgeHtml='';
      if(m.aiCached){
        badgeHtml+='<span class="ai-grounding-badge ai-grounding-cached"><i class="fa fa-bolt"></i> Instant (seen this before)</span>';
      }
      if(m.aiGrounded){
        badgeHtml+='<span class="ai-grounding-badge ai-grounding-on"><i class="fa fa-globe"></i> '+(m.aiSource?('Grounded via '+esc(m.aiSource)):'Grounded with live search')+'</span>';
      }else if(m.aiGrounded===false){
        badgeHtml+='<span class="ai-grounding-badge ai-grounding-off"><i class="fa fa-brain"></i> From AI knowledge</span>';
      }
      bub.innerHTML+='<div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">'+badgeHtml+'</div>';
    }
  }
  // Tick indicators
  var tickHtml='';
  if(sent){
    tickHtml=m.seen?'<span class="tks seen">✓✓</span>':'<span class="tks">✓✓</span>';
  }
  bub.innerHTML+='<div class="bt">'+fmtT(m.ts)+tickHtml+'</div>';
  if(m.reactions&&Object.keys(m.reactions).length){
    var rd=document.createElement('div');rd.className='reacts';
    var cnt={};Object.values(m.reactions).forEach(function(r){cnt[r]=(cnt[r]||0)+1;});
    Object.keys(cnt).forEach(function(em){
      var pill=document.createElement('div');pill.className='rpill';
      pill.innerHTML=em+(cnt[em]>1?'<span>'+cnt[em]+'</span>':'');
      (function(e){pill.onclick=function(){addRxn(m.id||m.ts,e);};})(em);
      rd.appendChild(pill);
    });
    bub.appendChild(rd);
  }
  row.appendChild(bub);
  row.addEventListener('contextmenu',function(e){e.preventDefault();showCtx(e,m);});
  return row;
}

// ── Context Menu ──────────────────────────────────────────────
function showCtx(e,m){
  var menu=document.getElementById('ctxMenu');
  var sent=m.from===ME.email;var mid=String(m.id||m.ts);
  menu.innerHTML=
    '<button onclick="replyMsg(\''+mid+'\')"><i class="fa fa-reply"></i> Reply</button>'+
    '<button onclick="fwdMsgFn(\''+mid+'\')"><i class="fa fa-share"></i> Forward</button>'+
    '<button onclick="copyMsg(\''+mid+'\')"><i class="fa fa-copy"></i> Copy</button>'+
    '<div class="ctx-div"></div>'+
    '<div style="padding:4px 8px;font-size:11px;color:var(--t2)">React:</div>'+
    '<div class="react-row">'+RXNS.map(function(em){return'<button onclick="addRxn(\''+mid+'\',\''+em+'\')">'+em+'</button>';}).join('')+'</div>'+
    (sent?'<div class="ctx-div"></div><button class="red" onclick="delMsg(\''+mid+'\')"><i class="fa fa-trash"></i> Delete</button>':'');
  menu.style.left=Math.min(e.clientX,window.innerWidth-210)+'px';
  menu.style.top=Math.min(e.clientY,window.innerHeight-320)+'px';
  menu.style.display='block';
  setTimeout(function(){document.addEventListener('click',hideCtx,{once:true});},20);
}
function hideCtx(){document.getElementById('ctxMenu').style.display='none';}

function findM(id){
  if(!CHAT)return null;
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  var msgs=mDB()[key]||[];
  for(var i=0;i<msgs.length;i++){if(String(msgs[i].id||msgs[i].ts)===String(id))return msgs[i];}
  return null;
}

function scrollToM(id){
  var el=document.querySelector('[data-mid="'+id+'"]');
  if(el){el.scrollIntoView({behavior:'smooth',block:'center'});el.style.outline='2px solid var(--p)';setTimeout(function(){el.style.outline='';},1500);}
}
function copyMsg(id){var m=findM(id);if(m&&m.text)navigator.clipboard.writeText(m.text).then(function(){toast('Copied! 📋');});}
function delMsg(id){
  if(!CHAT)return;
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  var all=mDB();if(all[key])all[key]=all[key].filter(function(m){return String(m.id||m.ts)!==String(id);});
  ds('vc_m',all);renderMsgs();hideCtx();toast('Deleted');
}
function addRxn(mid,em){
  if(!CHAT)return;
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  var all=mDB();var msgs=all[key]||[];
  for(var i=0;i<msgs.length;i++){
    if(String(msgs[i].id||msgs[i].ts)===String(mid)){
      if(!msgs[i].reactions)msgs[i].reactions={};
      if(msgs[i].reactions[ME.email]===em)delete msgs[i].reactions[ME.email];
      else msgs[i].reactions[ME.email]=em;
      break;
    }
  }
  ds('vc_m',all);renderMsgs();hideCtx();
}
function replyMsg(id){
  var m=findM(id);if(!m)return;replyTo=m;hideCtx();
  document.getElementById('rplyWho').textContent=m.from===ME.email?'You':(CHAT?CHAT.name:'');
  document.getElementById('rplyPrev').textContent=m.text||'[media]';
  document.getElementById('rplyBar').style.display='flex';
  document.getElementById('msgInp').focus();
}
function cancelReply(){replyTo=null;document.getElementById('rplyBar').style.display='none';}
function fwdMsgFn(id){
  var m=findM(id);if(!m){hideCtx();return;}
  fwdMsg=m;hideCtx();
  var list=document.getElementById('fwdList');list.innerHTML='';
  myCts().forEach(function(ct){
    var row=document.createElement('div');row.className='m-row';row.style.cursor='pointer';
    row.innerHTML='<img src="'+(ct.avatar||avURL(ct.name,getClr(ct.name)))+'" alt=""/><span>'+esc(ct.name)+'</span>';
    (function(c){row.onclick=function(){doFwd(c);};})(ct);
    list.appendChild(row);
  });
  showMod('modFwd');
}
function doFwd(ct){
  if(!fwdMsg)return;
  var newM={};for(var k in fwdMsg)newM[k]=fwdMsg[k];
  newM.id=Date.now()+Math.random();newM.from=ME.email;newM.to=ct.email;
  newM.ts=Date.now();newM.forwarded=true;newM.replyTo=null;newM.seen=false;
  saveM(cKey(ME.email,ct.email),newM);
  hideMod('modFwd');toast('Forwarded to '+ct.name+' ✅');fwdMsg=null;
}

// ── SEND MESSAGE (real-time) ──────────────────────────────────
function sendMsg(){
  var inp=document.getElementById('msgInp');var txt=inp.value.trim();
  if(!txt||!CHAT)return;
  inp.value='';
  checkToneThenSend(txt);
}

function actuallySendMsg(txt){
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  var msg={
    id:Date.now()+Math.random(),
    from:ME.email,
    to:CHAT.isGroup?CHAT.id:CHAT.email,
    text:txt,type:'text',ts:Date.now(),
    replyTo:replyTo?(replyTo.id||replyTo.ts):null,
    seen:false
  };
  saveM(key,msg); // local + BroadcastChannel
  fbSend(key, msg); // Firebase real-time cross-device
  cancelReply();renderMsgs();renderCts();
  // Update lastSeen
  var u=uDB();if(u[ME.email]){u[ME.email].lastSeen=Date.now();ds('vc_u',u);}
}

// ── 🧠 Mood & Communication Assistant ──────────────────────────
// Checks tone right before sending (never while typing). Fails
// open with a short timeout — a slow/unreachable AI check must
// never noticeably delay sending a normal message.
var _pendingToneMsg = null;
function checkToneThenSend(txt){
  var ctrl = (typeof AbortController!=='undefined') ? new AbortController() : null;
  var timedOut = false;
  var timer = setTimeout(function(){ timedOut=true; if(ctrl) ctrl.abort(); }, 3000);
  fetch('http://localhost:5001/tone_check', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({text: txt}),
    signal: ctrl ? ctrl.signal : undefined
  })
  .then(function(r){ clearTimeout(timer); return r.json(); })
  .then(function(data){
    if(data && data.flagged && data.suggestion){
      _pendingToneMsg={original:txt,suggestion:data.suggestion};
      document.getElementById('toneOriginalTxt').textContent=txt;
      document.getElementById('toneSuggestedTxt').textContent=data.suggestion;
      document.getElementById('toneMoodLbl').textContent=data.mood||'aggressive';
      showMod('modTone');
    } else {
      actuallySendMsg(txt);
    }
  })
  .catch(function(){ clearTimeout(timer); actuallySendMsg(txt); }); // fail open
}
function sendToneOriginal(){
  if(!_pendingToneMsg)return;
  actuallySendMsg(_pendingToneMsg.original);
  hideMod('modTone');_pendingToneMsg=null;
}
function sendTonePolite(){
  if(!_pendingToneMsg)return;
  actuallySendMsg(_pendingToneMsg.suggestion);
  hideMod('modTone');_pendingToneMsg=null;
}

// ── 📝 "Catch Me Up" — summarizes recent messages in this chat ──
function catchMeUp(){
  if(!CHAT){toast('Open a chat first!');return;}
  document.getElementById('chatMenu').style.display='none';
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  var msgs=getMK(key).slice(-150).filter(function(m){return m.type==='text'&&m.text;})
    .map(function(m){return {from:(m.from===ME.email?'You':(CHAT.isGroup?(m.fromName||m.from):CHAT.name)),text:m.text};});
  if(!msgs.length){toast('Nothing to summarize yet!');return;}
  document.getElementById('catchUpBody').innerHTML='<div style="color:#00E5FF;text-align:center">🤖 Reading through messages…</div>';
  showMod('modCatchUp');
  fetch('http://localhost:5001/summarize',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({messages:msgs})
  })
  .then(function(r){return r.json();})
  .then(function(data){
    var body=document.getElementById('catchUpBody');
    if(data&&data.summary){body.textContent=data.summary;}
    else{body.innerHTML='<div style="color:#ff6b6b;text-align:center">Could not summarize — is ai_generative.py running?</div>';}
  })
  .catch(function(){
    document.getElementById('catchUpBody').innerHTML='<div style="color:#ff6b6b;text-align:center">Could not reach the AI server — is ai_generative.py running?</div>';
  });
}

// ── 🌍 Universal Translator — translates one bubble on demand ──
var _msgOrigText={}, _msgTranslated={};
function translateBubble(btn, spanId){
  var span=document.getElementById(spanId);if(!span)return;
  if(span.dataset.mode==='trans'){
    span.textContent=_msgOrigText[spanId];
    span.dataset.mode='orig';btn.classList.remove('active');return;
  }
  if(_msgTranslated[spanId]){
    span.textContent=_msgTranslated[spanId];
    span.dataset.mode='trans';btn.classList.add('active');return;
  }
  var targetLang=(ME&&ME.language)||'English';
  btn.disabled=true;
  fetch('http://localhost:5001/translate',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({text:_msgOrigText[spanId],target_lang:targetLang})
  })
  .then(function(r){return r.json();})
  .then(function(data){
    btn.disabled=false;
    if(data&&data.translated){
      _msgTranslated[spanId]=data.translated;
      span.textContent=data.translated;
      span.dataset.mode='trans';btn.classList.add('active');
    }else{toast('Translation failed — is ai_generative.py running?');}
  })
  .catch(function(){btn.disabled=false;toast('Translation failed — is ai_generative.py running?');});
}

// ── 🚨 Scam & Cyber-Safety Scanner — checks incoming links ──────
var _scannedMsgs={};
function scanBubbleForRisk(bubEl, text, msgKey){
  if(_scannedMsgs[msgKey])return; // never re-scan the same message
  _scannedMsgs[msgKey]=true;
  fetch('http://localhost:5001/scan_safety',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({text:text})
  })
  .then(function(r){return r.json();})
  .then(function(data){
    if(data&&data.risky){
      var warn=document.createElement('div');
      warn.style.cssText='margin-top:8px;background:rgba(244,67,54,.12);border:1px solid rgba(244,67,54,.4);border-radius:10px;padding:8px 10px;font-size:12px;color:#FF8A80;';
      warn.innerHTML='<b>⚠️ This link looks suspicious</b><br>'+esc((data.reasons||[]).join('; '));
      bubEl.appendChild(warn);
    }
  })
  .catch(function(){}); // silent — this is a best-effort safety net, not critical path
}

// ── Message Search ────────────────────────────────────────────
function toggleMsgSrch(){var b=document.getElementById('msgSrch');b.style.display=b.style.display==='flex'?'none':'flex';}
function searchMsgs(q){
  if(!CHAT||!q){renderMsgs();return;}
  var area=document.getElementById('msgsArea');area.innerHTML='';
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  var res=getMK(key).filter(function(m){return(m.text||'').toLowerCase().indexOf(q.toLowerCase())>=0;});
  res.forEach(function(m,i){area.appendChild(buildBub(m,i));});
  if(!area.children.length)area.innerHTML='<div class="bub sys">No results for "'+esc(q)+'"</div>';
}
function searchByDate(d2){
  if(!CHAT||!d2){renderMsgs();return;}
  var tgt=new Date(d2).toDateString();
  var area=document.getElementById('msgsArea');area.innerHTML='';
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  getMK(key).filter(function(m){return new Date(m.ts).toDateString()===tgt;})
    .forEach(function(m,i){area.appendChild(buildBub(m,i));});
  if(!area.children.length)area.innerHTML='<div class="bub sys">No messages on '+d2+'</div>';
}

// ── Files ─────────────────────────────────────────────────────
function toggleAtt(){var p=document.getElementById('attPop');p.style.display=p.style.display==='grid'?'none':'grid';}
function pickFile(type){
  document.getElementById('attPop').style.display='none';
  if(type==='folder'){document.getElementById('folderInp').click();return;}
  var acc={image:'image/*',video:'video/*',audio:'audio/*',document:'.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,.zip'};
  var inp=document.getElementById('fileInp');inp.accept=acc[type]||'*/*';inp.dataset.ft=type;inp.click();
}
function handleFile(e){
  var f=e.target.files[0];if(!f||!CHAT)return;
  var type=e.target.dataset.ft||'document';
  var reader=new FileReader();
  reader.onload=function(ev){
    var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
    var msg={id:Date.now(),from:ME.email,to:CHAT.isGroup?CHAT.id:CHAT.email,text:f.name,type:type,data:ev.target.result,fileName:f.name,fileSize:fmtBytes(f.size),ts:Date.now(),seen:false};
    saveM(key,msg);renderMsgs();renderCts();
  };
  reader.readAsDataURL(f);e.target.value='';
}
function handleFolder(e){
  var files=Array.prototype.slice.call(e.target.files);
  if(!files.length||!CHAT)return;
  var fn=files[0].webkitRelativePath.split('/')[0];
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  var msg={id:Date.now(),from:ME.email,to:CHAT.isGroup?CHAT.id:CHAT.email,text:fn,type:'folder',fileName:'📁 '+fn+' ('+files.length+' files)',fileSize:fmtBytes(files.reduce(function(a,f2){return a+f2.size;},0)),ts:Date.now(),seen:false};
  saveM(key,msg);renderMsgs();e.target.value='';toast('Folder shared');
}
function openCam(){
  document.getElementById('attPop').style.display='none';
  var vid=document.createElement('video'),can=document.createElement('canvas'),ov=document.createElement('div');
  ov.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.9);z-index:9998;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:16px';
  vid.style.cssText='max-width:90vw;max-height:60vh;border-radius:12px';
  var cb=document.createElement('button'),xb=document.createElement('button');
  cb.textContent='📸 Capture';cb.style.cssText='padding:12px 28px;background:linear-gradient(135deg,#7C4DFF,#00E5FF);color:#fff;border:none;border-radius:24px;font-size:16px;cursor:pointer';
  xb.textContent='✕ Close';xb.style.cssText='padding:8px 20px;background:rgba(255,255,255,.1);color:#fff;border:none;border-radius:8px;cursor:pointer';
  ov.appendChild(vid);ov.appendChild(cb);ov.appendChild(xb);document.body.appendChild(ov);
  navigator.mediaDevices.getUserMedia({video:true}).then(function(stream){
    vid.srcObject=stream;vid.play();
    cb.onclick=function(){
      can.width=vid.videoWidth;can.height=vid.videoHeight;
      can.getContext('2d').drawImage(vid,0,0);
      stream.getTracks().forEach(function(t){t.stop();});ov.remove();
      if(CHAT){
        var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
        var msg={id:Date.now(),from:ME.email,to:CHAT.isGroup?CHAT.id:CHAT.email,text:'Photo',type:'image',data:can.toDataURL('image/jpeg'),ts:Date.now(),seen:false};
        saveM(key,msg);renderMsgs();
      }
    };
    xb.onclick=function(){stream.getTracks().forEach(function(t){t.stop();});ov.remove();};
  }).catch(function(){ov.remove();toast('Camera not available');});
}
function doShareLoc(){
  document.getElementById('attPop').style.display='none';
  if(!navigator.geolocation){toast('Geolocation not supported!');return;}
  toast('Getting location... 📍');
  navigator.geolocation.getCurrentPosition(function(pos){
    var lat=pos.coords.latitude,lng=pos.coords.longitude;
    var txt=lat.toFixed(5)+', '+lng.toFixed(5)+'\nhttps://maps.google.com/?q='+lat+','+lng;
    var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
    var msg={id:Date.now(),from:ME.email,to:CHAT.isGroup?CHAT.id:CHAT.email,text:txt,type:'location',ts:Date.now(),seen:false};
    saveM(key,msg);renderMsgs();
  },function(){toast('Location unavailable');});
}
function doShareCt(){
  document.getElementById('attPop').style.display='none';
  var cts=myCts();if(!cts.length){toast('No contacts!');return;}
  var nm=prompt('Contact name:\n'+cts.map(function(c){return c.name;}).join(', '));if(!nm)return;
  var ct=cts.filter(function(c){return c.name.toLowerCase().indexOf(nm.toLowerCase())>=0;})[0];
  if(!ct){toast('Not found!');return;}
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  var msg={id:Date.now(),from:ME.email,to:CHAT.isGroup?CHAT.id:CHAT.email,text:ct.name+' — '+ct.phone,type:'contact_card',ts:Date.now(),seen:false};
  saveM(key,msg);renderMsgs();
}
function viewImg(src){
  var ov=document.createElement('div');
  ov.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.95);z-index:9999;display:flex;align-items:center;justify-content:center;cursor:pointer';
  ov.onclick=function(){ov.remove();};
  var img=document.createElement('img');img.src=src;img.style.cssText='max-width:90vw;max-height:90vh;border-radius:12px;box-shadow:0 0 60px rgba(124,77,255,.5)';
  ov.appendChild(img);document.body.appendChild(ov);
}

// ── Voice recording ───────────────────────────────────────────
function startRec(){
  if(!navigator.mediaDevices){toast('Mic not supported!');return;}
  navigator.mediaDevices.getUserMedia({audio:true}).then(function(stream){
    aCk=[];mRec=new MediaRecorder(stream);
    mRec.ondataavailable=function(e){aCk.push(e.data);};
    mRec.onstop=function(){
      var blob=new Blob(aCk,{type:'audio/webm'});
      var reader=new FileReader();
      reader.onload=function(ev){
        if(!CHAT)return;
        var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
        var msg={id:Date.now(),from:ME.email,to:CHAT.isGroup?CHAT.id:CHAT.email,text:'Voice',type:'voice',data:ev.target.result,duration:'0:02',ts:Date.now(),seen:false};
        saveM(key,msg);renderMsgs();
      };
      reader.readAsDataURL(blob);
      stream.getTracks().forEach(function(t){t.stop();});
    };
    mRec.start();isRec=true;
    document.getElementById('voiceBtn').classList.add('rec');
  }).catch(function(){toast('Microphone denied');});
}
function stopRec(){if(mRec&&isRec){mRec.stop();isRec=false;document.getElementById('voiceBtn').classList.remove('rec');}}
function playAud(src){var a=new Audio(src);a.play().catch(function(){toast('Cannot play audio');});}

// ── Emoji ──────────────────────────────────────────────────────
function buildEmojis(){
  var box=document.getElementById('emBox');
  EMOJIS.forEach(function(em){
    var b=document.createElement('button');b.textContent=em;
    b.onclick=function(){document.getElementById('msgInp').value+=em;box.style.display='none';};
    box.appendChild(b);
  });
}
function toggleEm(){var box=document.getElementById('emBox');box.style.display=box.style.display==='grid'?'none':'grid';}

// ── Pin/Archive/Block ──────────────────────────────────────────
function getChId(){return CHAT?(CHAT.isGroup?CHAT.id:CHAT.email):null;}
function pinChat(){
  var id=getChId();if(!id)return;
  var k='pins_'+ME.email;var pins=getPref(k,[]);
  var i=pins.indexOf(id);
  if(i<0){pins.push(id);toast('Pinned 📌');}else{pins.splice(i,1);toast('Unpinned');}
  setPref(k,pins);updLabels();renderPinned();renderCts();
  document.getElementById('chatMenu').style.display='none';
}
function renderPinned(){
  var pins=getPref('pins_'+ME.email,[]);
  var sec=document.getElementById('pinSec');
  var list=document.getElementById('pinList');list.innerHTML='';
  if(!pins.length){sec.style.display='none';return;}
  sec.style.display='block';
  pins.forEach(function(id){
    var ct=myCts().filter(function(c){return c.email===id;})[0];
    var g=gDB()[id];
    if(ct)list.appendChild(buildCtRow(ct,0));
    else if(g)list.appendChild(buildGrpRow(g,0));
  });
}
function archiveChat(){
  var id=getChId();if(!id)return;
  var k='arcs_'+ME.email;var arcs=getPref(k,[]);
  var i=arcs.indexOf(id);
  if(i<0){arcs.push(id);toast('Archived 📦');}else{arcs.splice(i,1);toast('Unarchived');}
  setPref(k,arcs);updLabels();renderCts();renderArc();
  document.getElementById('chatMenu').style.display='none';
}
function renderArc(){
  var arcs=getPref('arcs_'+ME.email,[]);
  var list=document.getElementById('arcList');
  var noEl=document.getElementById('noArc');
  if(!list)return;list.innerHTML='';
  if(!arcs.length){if(noEl)noEl.style.display='block';return;}
  if(noEl)noEl.style.display='none';
  arcs.forEach(function(id){
    var ct=myCts().filter(function(c){return c.email===id;})[0];
    var g=gDB()[id];var nm=ct?ct.name:(g?g.name:id);
    var div=document.createElement('div');div.className='tog-row';
    div.innerHTML='<span style="font-size:14px;color:var(--t1)">'+esc(nm)+'</span><button class="btn btn-gh" style="width:auto;padding:4px 10px;font-size:12px;margin:0" onclick="unArc(\''+id+'\')">Unarchive</button>';
    list.appendChild(div);
  });
}
function unArc(id){var k='arcs_'+ME.email;setPref(k,getPref(k,[]).filter(function(i){return i!==id;}));renderArc();renderCts();toast('Unarchived');}
function blockCt(){
  if(!CHAT)return;var id=getChId();var k='blks_'+ME.email;var blks=getPref(k,[]);
  if(blks.indexOf(id)>=0){if(!confirm('Unblock '+CHAT.name+'?'))return;setPref(k,blks.filter(function(i){return i!==id;}));toast(CHAT.name+' unblocked');}
  else{if(!confirm('Block '+CHAT.name+'?'))return;blks.push(id);setPref(k,blks);toast(CHAT.name+' blocked 🚫');}
  renderCts();document.getElementById('chatMenu').style.display='none';
}

// ── Report ─────────────────────────────────────────────────────
function buildRptOpts(){
  var w=document.getElementById('reportOpts');if(!w)return;
  RPT_REASONS.forEach(function(r){
    var d=document.createElement('div');d.className='r-opt';
    d.innerHTML='<input type="radio" name="rr" value="'+r+'"/><label>'+r+'</label>';
    (function(reason){d.onclick=function(){selReport=reason;};})(r);
    w.appendChild(d);
  });
}
function reportCt(){
  selReport='';var rb=document.querySelectorAll('input[name=rr]');
  for(var i=0;i<rb.length;i++)rb[i].checked=false;
  showMod('modReport');document.getElementById('chatMenu').style.display='none';
}
function submitReport(){if(!selReport){toast('Select a reason!');return;}hideMod('modReport');toast('Report submitted ✅');}

// ── Chat Menu ──────────────────────────────────────────────────
function toggleChatMenu(){var m=document.getElementById('chatMenu');m.style.display=m.style.display==='block'?'none':'block';}
function clearChat(){
  if(!CHAT||!confirm('Clear all messages?'))return;
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  var all=mDB();all[key]=[];ds('vc_m',all);
  renderMsgs();document.getElementById('chatMenu').style.display='none';toast('Chat cleared');
}
function exportChat(){
  if(!CHAT)return;
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  var msgs=getMK(key);var txt='VibeChat — '+CHAT.name+'\n\n';
  msgs.forEach(function(m){txt+='['+new Date(m.ts).toLocaleString()+'] '+(m.from===ME.email?'You':CHAT.name)+': '+(m.text||'[media]')+'\n';});
  var a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([txt],{type:'text/plain'}));
  a.download='vibechat_'+CHAT.name+'_'+Date.now()+'.txt';a.click();
  document.getElementById('chatMenu').style.display='none';
}

// ── Wallpaper ──────────────────────────────────────────────────
function buildWalls(){
  var grid=document.getElementById('wallGrid');if(!grid)return;
  WALLS.forEach(function(w){
    var d=document.createElement('div');d.className='wall-opt';d.style.background=w;
    d.onclick=function(){applyWall(w);};grid.appendChild(d);
  });
  var none=document.createElement('div');none.className='wall-opt';
  none.style.cssText='display:flex;align-items:center;justify-content:center;color:var(--t2);font-size:12px;background:var(--bg)';
  none.textContent='None';none.onclick=function(){applyWall('');};grid.appendChild(none);
}
function openWall(){document.getElementById('chatMenu').style.display='none';showMod('modWall');}
function applyWall(w){
  if(!CHAT)return;
  var key=cKey(ME.email,CHAT.isGroup?CHAT.id:CHAT.email);
  setPref('wall_'+key,w);
  document.getElementById('msgsArea').style.background=w||'var(--bg)';
  hideMod('modWall');toast('Wallpaper applied 🖼️');
}
function applyWallUp(e){
  var f=e.target.files[0];if(!f)return;
  var r=new FileReader();
  r.onload=function(ev){applyWall('url("'+ev.target.result+'") center/cover no-repeat');};
  r.readAsDataURL(f);e.target.value='';
}

// ── Gallery ────────────────────────────────────────────────────
function openGallery(){document.getElementById('chatMenu').style.display='none';showMod('modGal');showGal('photos',document.querySelector('.gal-tab'));}
function showGal(tab,btn){
  var tabs=document.querySelectorAll('.gal-tab');
  for(var i=0;i<tabs.length;i++)tabs[i].classList.remove('on');
  if(btn)btn.classList.add('on');
  var cont=document.getElementById('galCont');cont.innerHTML='';
  cont.style.display='grid';cont.style.flexDirection='';cont.style.gap='6px';
  if(!CHAT){cont.innerHTML='<div class="gal-empty">Open a chat first</div>';return;}
  var key=CHAT.isGroup?cKey('group',CHAT.id):cKey(ME.email,CHAT.email);
  var msgs=getMK(key);
  if(tab==='photos'){
    var items=msgs.filter(function(m){return m.type==='image';});
    if(!items.length){cont.innerHTML='<div class="gal-empty">📷 No photos yet</div>';return;}
    items.forEach(function(m){var img=document.createElement('img');img.src=m.data;img.className='gal-img';img.onclick=function(){viewImg(m.data);};cont.appendChild(img);});
  }else if(tab==='videos'){
    var items=msgs.filter(function(m){return m.type==='video';});
    if(!items.length){cont.innerHTML='<div class="gal-empty">🎥 No videos yet</div>';return;}
    items.forEach(function(m){var v=document.createElement('video');v.src=m.data;v.className='gal-img';v.onclick=function(){v.controls=!v.controls;};cont.appendChild(v);});
  }else if(tab==='files'){
    cont.style.display='flex';cont.style.flexDirection='column';
    var items=msgs.filter(function(m){return m.type==='document'||m.type==='folder';});
    if(!items.length){cont.innerHTML='<div class="gal-empty">📄 No files yet</div>';return;}
    items.forEach(function(m){
      var d=document.createElement('div');d.className='gal-file';
      d.innerHTML='<span style="font-size:20px">'+(m.type==='folder'?'📁':'📄')+'</span><div><div style="font-size:13px;font-weight:600;color:var(--t1)">'+esc(m.fileName||'File')+'</div><div style="font-size:11px;color:var(--t2)">'+fmtDate(m.ts)+'</div></div>';
      cont.appendChild(d);
    });
  }else if(tab==='links'){
    cont.style.display='flex';cont.style.flexDirection='column';
    var items=msgs.filter(function(m){return m.type==='text'&&m.text&&m.text.indexOf('http')>=0;});
    if(!items.length){cont.innerHTML='<div class="gal-empty">🔗 No links yet</div>';return;}
    items.forEach(function(m){
      (m.text.match(/https?:\/\/[^\s]+/g)||[]).forEach(function(url){
        var d=document.createElement('div');d.className='gal-file';
        d.innerHTML='<span style="font-size:20px">🔗</span><div><div style="font-size:13px;color:var(--p);cursor:pointer" onclick="window.open(\''+url+'\',\'_blank\')">'+url+'</div><div style="font-size:11px;color:var(--t2)">'+fmtDate(m.ts)+'</div></div>';
        cont.appendChild(d);
      });
    });
  }
}

// ── Calls ──────────────────────────────────────────────────────
// ── WebRTC Call ───────────────────────────────────────────────
var _iceServers = {iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun1.l.google.com:19302'}]};

function startCall(type){
  if(!CHAT) return;
  if(!DB){ toast('⚠️ Firebase not connected — check config!'); return; }

  var contactEmail = CHAT.email || CHAT.id;
  var av = CHAT.avatar || avURL(CHAT.name, getClr(CHAT.name));

  // Show call UI
  _showCallUI(CHAT.name, av, type, false);

  // Log history
  var calls = caDB();
  calls.push({from:ME.email, to:contactEmail, name:CHAT.name, type:type, ts:Date.now()});
  ds('vc_ca', calls);

  // Get media
  var constraints = type==='video' ? {video:true, audio:true} : {audio:true, video:false};
  navigator.mediaDevices.getUserMedia(constraints)
  .then(function(stream){
    _localStream = stream;
    _showLocalVideo(stream, type);
    _peerConn = _createPeer(contactEmail);
    stream.getTracks().forEach(function(t){ _peerConn.addTrack(t, stream); });
    return _peerConn.createOffer();
  })
  .then(function(offer){
    return _peerConn.setLocalDescription(offer);
  })
  .then(function(){
    fbSendSignal(contactEmail, {
      type:'offer',
      sdp: _peerConn.localDescription,
      callType: type,
      fromName: ME.name,
      fromAvatar: ME.avatar || avURL(ME.name,'7C4DFF')
    });
    document.getElementById('callSt').textContent = '📡 Ringing...';
  })
  .catch(function(e){
    console.warn('Call error:', e);
    toast('❌ Mic/Camera access denied!');
    endCall();
  });
}

function _createPeer(remoteEmail){
  var pc = new RTCPeerConnection(_iceServers);

  pc.onicecandidate = function(ev){
    if(ev.candidate) fbSendSignal(remoteEmail, {type:'ice', candidate:ev.candidate});
  };

  pc.ontrack = function(ev){
    var rv = document.getElementById('remoteVid');
    if(rv){
      rv.srcObject = ev.streams[0];
      rv.style.display = 'block';
    }
    document.getElementById('callSt').textContent = '● Connected';
    document.getElementById('callTm').style.display = 'block';
    clearInterval(callInt);
    callSec = 0;
    callInt = setInterval(function(){
      callSec++;
      var mm = ('0'+Math.floor(callSec/60)).slice(-2);
      var ss = ('0'+(callSec%60)).slice(-2);
      document.getElementById('callTm').textContent = mm+':'+ss;
    }, 1000);
  };

  pc.oniceconnectionstatechange = function(){
    if(pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed'){
      toast('Call disconnected'); endCall();
    }
  };

  return pc;
}

function _showCallUI(name, av, type, isIncoming){
  document.getElementById('modCall').style.display = 'flex';
  document.getElementById('callAv').innerHTML = '<img src="'+av+'" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" alt=""/>';
  document.getElementById('callNm').textContent = name;
  document.getElementById('callSt').textContent = isIncoming ? '📲 Incoming '+( type==='video'?'Video':'Voice')+' call...' : (type==='video'?'📹 Calling...':'📞 Calling...');
  document.getElementById('callTm').style.display = 'none';
  // Show camera button for video calls
  var camBtn = document.getElementById('camBtn');
  if(camBtn) camBtn.style.display = type==='video' ? 'flex' : 'none';
  callSec = 0; clearInterval(callInt);
}

function _showLocalVideo(stream, type){
  var lv = document.getElementById('localVid');
  if(lv){
    lv.srcObject = stream;
    lv.style.display = type==='video' ? 'block' : 'none';
  }
}

function endCall(){
  clearInterval(callInt);
  if(_peerConn){ try{_peerConn.close();}catch(e){} _peerConn = null; }
  if(_localStream){ _localStream.getTracks().forEach(function(t){t.stop();}); _localStream = null; }
  var lv = document.getElementById('localVid'); if(lv){ lv.srcObject=null; lv.style.display='none'; }
  var rv = document.getElementById('remoteVid'); if(rv){ rv.srcObject=null; rv.style.display='none'; }
  if(DB && CHAT) fbSendSignal(CHAT.email||CHAT.id, {type:'hangup'});
  document.getElementById('modCall').style.display = 'none';
  document.getElementById('incomingCall').style.display = 'none';
}

var _isMuted = false;
var _isCamOff = false;

function toggleMute(){
  _isMuted = !_isMuted;
  if(_localStream) _localStream.getAudioTracks().forEach(function(t){ t.enabled = !_isMuted; });
  var btn = document.getElementById('muteBtn');
  if(btn){
    btn.classList.toggle('muted', _isMuted);
    btn.innerHTML = _isMuted ? '<i class="fa fa-microphone-slash"></i>' : '<i class="fa fa-microphone"></i>';
  }
}

function toggleCamera(){
  _isCamOff = !_isCamOff;
  if(_localStream) _localStream.getVideoTracks().forEach(function(t){ t.enabled = !_isCamOff; });
  var btn = document.getElementById('camBtn');
  if(btn) btn.innerHTML = _isCamOff ? '<i class="fa fa-video-slash"></i>' : '<i class="fa fa-video"></i>';
  var lv = document.getElementById('localVid');
  if(lv) lv.style.opacity = _isCamOff ? '0.3' : '1';
}

function toggleSpeaker(){
  var rv = document.getElementById('remoteVid');
  if(rv) rv.muted = !rv.muted;
  var btn = document.getElementById('spkBtn');
  if(btn) btn.innerHTML = (rv&&rv.muted) ? '<i class="fa fa-volume-mute"></i>' : '<i class="fa fa-volume-up"></i>';
}

// ── Incoming call ─────────────────────────────────────────────
var _pendingOffer = null;

function handleIncomingSignal(d){
  if(!d || !d.data) return;
  var sig = d.data; var from = d.from;

  if(sig.type === 'offer'){
    _pendingOffer = d;
    // Show incoming call UI
    var ic = document.getElementById('incomingCall');
    var icAv = document.getElementById('inCallAv');
    var icNm = document.getElementById('inCallNm');
    var icTp = document.getElementById('inCallType');
    if(ic){
      var avHtml = sig.fromAvatar ? '<img src="'+sig.fromAvatar+'" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" />' : '<div style="width:100%;height:100%;border-radius:50%;background:#7C4DFF;display:flex;align-items:center;justify-content:center;font-size:22px;color:#fff;">'+( sig.fromName||'?')[0].toUpperCase()+'</div>';
      if(icAv) icAv.innerHTML = avHtml;
      if(icNm) icNm.textContent = sig.fromName || from;
      if(icTp) icTp.textContent = sig.callType==='video' ? '📹 Incoming Video Call' : '📞 Incoming Voice Call';
      ic.style.display = 'block';
      // Play ring sound
      try{
        var ctx = new AudioContext();
        function ring(){ var o=ctx.createOscillator(); var g=ctx.createGain(); o.connect(g); g.connect(ctx.destination); o.frequency.value=480; g.gain.value=0.3; o.start(); setTimeout(function(){o.stop();},300); }
        ring(); setTimeout(ring,600); setTimeout(ring,1200);
      }catch(e){}
    }

  } else if(sig.type === 'answer' && _peerConn){
    _peerConn.setRemoteDescription(new RTCSessionDescription(sig.sdp));

  } else if(sig.type === 'ice' && _peerConn){
    try{ _peerConn.addIceCandidate(new RTCIceCandidate(sig.candidate)); }catch(e){}

  } else if(sig.type === 'hangup'){
    toast('📵 Call ended');
    endCall();
  }
}

function acceptIncoming(){
  document.getElementById('incomingCall').style.display = 'none';
  if(!_pendingOffer) return;
  var d = _pendingOffer; _pendingOffer = null;
  var sig = d.data; var from = d.from;

  // Find contact
  var users = uDB();
  var callerCt = users[from] || {name: sig.fromName||from, email: from, avatar: sig.fromAvatar||''};
  CHAT = callerCt;

  var av = sig.fromAvatar || avURL(sig.fromName||from, '7C4DFF');
  _showCallUI(sig.fromName||from, av, sig.callType, false);
  document.getElementById('callSt').textContent = '📡 Connecting...';

  var constraints = sig.callType==='video' ? {video:true,audio:true} : {audio:true,video:false};
  navigator.mediaDevices.getUserMedia(constraints)
  .then(function(stream){
    _localStream = stream;
    _showLocalVideo(stream, sig.callType);
    _peerConn = _createPeer(from);
    stream.getTracks().forEach(function(t){ _peerConn.addTrack(t, stream); });
    return _peerConn.setRemoteDescription(new RTCSessionDescription(sig.sdp));
  })
  .then(function(){ return _peerConn.createAnswer(); })
  .then(function(ans){ return _peerConn.setLocalDescription(ans); })
  .then(function(){ fbSendSignal(from, {type:'answer', sdp:_peerConn.localDescription}); })
  .catch(function(e){ toast('❌ Could not answer call'); endCall(); });
}

function rejectIncoming(){
  document.getElementById('incomingCall').style.display = 'none';
  if(_pendingOffer){
    fbSendSignal(_pendingOffer.from, {type:'hangup'});
    _pendingOffer = null;
  }
}

function reCl(c){
  var ct = myCts().filter(function(x){return x.email===c.to;})[0];
  CHAT = ct || {name:c.name, email:c.to};
  startCall(c.type);
}


function renderCalls(){
  var list=document.getElementById('callsList');list.innerHTML='';
  var calls=caDB().reverse();
  if(!calls.length){list.innerHTML='<div style="text-align:center;padding:80px 20px;color:var(--t2)"><div style="font-size:50px;margin-bottom:12px">📞</div>No call history yet</div>';return;}
  calls.forEach(function(c,i){
    var div=document.createElement('div');div.className='cl-row';
    div.innerHTML='<img src="'+avURL(c.name,getClr(c.name))+'" style="width:46px;height:46px;border-radius:50%;object-fit:cover;" alt=""/>'+
      '<div class="cl-inf"><div class="cl-nm">'+esc(c.name)+'</div><div class="cl-dt"><i class="fa fa-'+(c.type==='video'?'video':'phone')+'" style="color:var(--p)"></i> '+(c.type==='video'?'Video':'Voice')+' · '+fmtDT(c.ts)+'</div></div>'+
      '<button class="ib" onclick=\'reCl('+JSON.stringify(c)+')\' ><i class="fa fa-'+(c.type==='video'?'video':'phone')+'" style="color:var(--p)"></i></button>';
    list.appendChild(div);
  });
}
function reCl(c){
  var ct=myCts().filter(function(x){return x.email===c.to;})[0];
  CHAT=ct||{name:c.name,email:c.to};startCall(c.type);
}

// ── Status (with image / video support) ──────────────────────
function buildStatEmojis(){
  var row=document.getElementById('statEmojis');if(!row)return;
  ['😊','🎉','❤️','🔥','💡','🌟','😂','🙏','💯','✨'].forEach(function(em){
    var b=document.createElement('button');b.textContent=em;
    b.style.cssText='background:none;border:none;font-size:22px;cursor:pointer;padding:3px;transition:transform .2s';
    b.onmouseenter=function(){b.style.transform='scale(1.3)';};
    b.onmouseleave=function(){b.style.transform='scale(1)';};
    b.onclick=function(){selEm=em;};row.appendChild(b);
  });
}
function buildStatColors(){
  var row=document.getElementById('statColors');if(!row)return;
  STAT_CLR.forEach(function(c){
    var d=document.createElement('div');d.className='csw';d.style.background=c;
    d.onclick=function(){selBg=c;var all=row.querySelectorAll('.csw');for(var i=0;i<all.length;i++)all[i].classList.remove('on');d.classList.add('on');};
    row.appendChild(d);
  });
}

function switchStatType(t){
  currentStatType=t;statMediaData=null;
  ['text','photo','video'].forEach(function(k){
    var btn=document.getElementById('stb'+k.charAt(0).toUpperCase()+k.slice(1));
    var sec=document.getElementById('stat'+k.charAt(0).toUpperCase()+k.slice(1)+'Sec');
    if(btn)btn.classList.toggle('on',k===t);
    if(sec)sec.style.display=k===t?'':'none';
  });
  // reset previews
  document.getElementById('statPhotoPreview').innerHTML='<i class="fa fa-cloud-arrow-up"></i><br/>Tap to pick image';
  document.getElementById('statVideoPreview').innerHTML='<i class="fa fa-cloud-arrow-up"></i><br/>Tap to pick video';
  document.getElementById('statPhotoInp').value='';
  document.getElementById('statVideoInp').value='';
}

function previewStatMedia(e,type){
  var file=e.target.files[0];if(!file)return;
  var maxMB=type==='video'?30:8;
  if(file.size>maxMB*1024*1024){toast('File too large (max '+maxMB+'MB)');return;}
  var r=new FileReader();
  r.onload=function(ev){
    statMediaData={data:ev.target.result,mtype:file.type,type:type,name:file.name};
    if(type==='photo'){
      var prev=document.getElementById('statPhotoPreview');
      prev.innerHTML='<img src="'+ev.target.result+'" style="width:100%;height:200px;object-fit:cover;border-radius:12px;"/>';
    } else {
      var prev=document.getElementById('statVideoPreview');
      prev.innerHTML='<video src="'+ev.target.result+'" controls style="width:100%;max-height:200px;border-radius:12px;"></video>';
    }
  };
  r.readAsDataURL(file);
}

function postStatus(){
  var stats=stDB();var entry;
  if(currentStatType==='text'){
    var txt=document.getElementById('statTxt').value.trim();
    if(!txt){toast('Write something!');return;}
    entry={email:ME.email,name:ME.name,text:txt,emoji:selEm,bg:selBg,type:'text',ts:Date.now(),expires:Date.now()+86400000};
    document.getElementById('statTxt').value='';
  } else if(currentStatType==='photo'){
    if(!statMediaData){toast('Pick a photo first!');return;}
    var cap=document.getElementById('statPhotoCaption').value.trim();
    entry={email:ME.email,name:ME.name,text:cap||'',type:'photo',mediaData:statMediaData.data,mtype:statMediaData.mtype,emoji:selEm,bg:selBg,ts:Date.now(),expires:Date.now()+86400000};
    document.getElementById('statPhotoCaption').value='';
    statMediaData=null;
    switchStatType('photo'); // reset preview
  } else if(currentStatType==='video'){
    if(!statMediaData){toast('Pick a video first!');return;}
    var cap=document.getElementById('statVideoCaption').value.trim();
    entry={email:ME.email,name:ME.name,text:cap||'',type:'video',mediaData:statMediaData.data,mtype:statMediaData.mtype,emoji:selEm,bg:selBg,ts:Date.now(),expires:Date.now()+86400000};
    document.getElementById('statVideoCaption').value='';
    statMediaData=null;
    switchStatType('video');
  }
  stats.push(entry);
  ds('vc_st',stats);
  renderStatus();
  toast('Status shared ✅');
}

function renderStatus(){
  var now=Date.now();var stats=stDB().filter(function(s){return s.expires>now;});
  var mine=stats.filter(function(s){return s.email===ME.email;});
  var oth=stats.filter(function(s){return s.email!==ME.email;});
  var ml=document.getElementById('myStatList');
  ml.innerHTML=mine.length?'':'<p style="color:var(--t2);font-size:13px;padding:8px 0">No active status.</p>';
  mine.forEach(function(s){ml.appendChild(buildStatCard(s,true));});
  var ol=document.getElementById('othStatList');
  ol.innerHTML=oth.length?'':'<p style="color:var(--t2);font-size:13px;padding:8px 0">No updates.</p>';
  oth.forEach(function(s){ol.appendChild(buildStatCard(s,false));});
}

function buildStatCard(s,isMe){
  var d=document.createElement('div');d.className='st-card';
  d.onclick=function(){viewStat(s);};
  var mediaHtml='';
  if(s.type==='photo'&&s.mediaData){
    mediaHtml='<div class="st-card-media"><img src="'+s.mediaData+'"/></div>';
  } else if(s.type==='video'&&s.mediaData){
    mediaHtml='<div class="st-card-media"><video src="'+s.mediaData+'" muted playsinline></video><div class="play-icon"><i class="fa fa-play-circle"></i></div></div>';
  }
  var bodyBg=(!s.type||s.type==='text')?'background:'+( s.bg||'#7C4DFF'):'background:#1A1A2E';
  d.style.cssText=bodyBg;
  var captionHtml=s.text?'<div class="stc-tx">'+esc(s.text.substring(0,80))+'</div>':'';
  d.innerHTML=mediaHtml+'<div class="st-card-body"><div class="stc-h"><span class="stc-em">'+(s.emoji||'😊')+'</span><div><div class="stc-u">'+(isMe?'You':esc(s.name))+'</div><div class="stc-t">'+fmtDT(s.ts)+'</div></div></div>'+captionHtml+'</div>';
  return d;
}

function viewStat(s){
  var box=document.getElementById('statFullBox');
  var content=document.getElementById('statFullContent');
  var footer=document.getElementById('statFullFooter');
  var bar=document.getElementById('statFullBar');
  bar.style.width='0';
  if(s.type==='photo'&&s.mediaData){
    box.style.background='#000';
    content.innerHTML='<img src="'+s.mediaData+'" style="width:100%;max-height:80vh;object-fit:contain;"/>';
  } else if(s.type==='video'&&s.mediaData){
    box.style.background='#000';
    content.innerHTML='<video src="'+s.mediaData+'" controls autoplay style="width:100%;max-height:80vh;"></video>';
  } else {
    box.style.background=s.bg||'#7C4DFF';
    content.innerHTML='<div class="stat-full-text-view"><div style="font-size:60px;margin-bottom:16px">'+(s.emoji||'😊')+'</div><div style="font-size:20px;color:#fff;font-weight:800;margin-bottom:10px">'+esc(s.name)+'</div><div style="font-size:17px;color:rgba(255,255,255,.9);line-height:1.6">'+esc(s.text)+'</div></div>';
  }
  footer.innerHTML='<b>'+esc(s.name)+'</b> &nbsp;·&nbsp; '+fmtDT(s.ts)+(s.text&&s.type!=='text'?'<br/><span style="opacity:.75">'+esc(s.text)+'</span>':'');
  showMod('modStatFull');
  setTimeout(function(){bar.style.width='100%';},50);
}

// ── Settings ───────────────────────────────────────────────────
function renderSettings(){
  document.getElementById('sNm').value=ME.name;
  document.getElementById('sBio').value=ME.bio||'';
  document.getElementById('sPh').value=ME.phone||'';
  document.getElementById('sEm').value=ME.email||'';
  document.getElementById('setAv').src=ME.avatar||avURL(ME.name,'7C4DFF');
  updateLangBtns();renderArc();
}
function saveProfile(){
  var nm=document.getElementById('sNm').value.trim();var bio=document.getElementById('sBio').value.trim();
  if(!nm){toast('Name required!');return;}
  var u=uDB();u[ME.email].name=nm;u[ME.email].bio=bio;ds('vc_u',u);
  ME.name=nm;ME.bio=bio;ds('vc_me',ME);
  document.getElementById('myNm').textContent=nm;
  document.getElementById('myBio2').textContent=bio||'Hey there! 💜';
  renderCts();toast('Saved ✅');
}
function changeAv(){document.getElementById('avInp').click();}
function handleAvUp(e){
  var f=e.target.files[0];if(!f)return;
  var r=new FileReader();
  r.onload=function(ev){
    var data=ev.target.result;var u=uDB();u[ME.email].avatar=data;ds('vc_u',u);
    ME.avatar=data;ds('vc_me',ME);
    document.getElementById('setAv').src=data;document.getElementById('myAv').src=data;
    renderCts();toast('Avatar updated ✅');
  };
  r.readAsDataURL(f);e.target.value='';
}
function toggleDark(el){var dark=el.checked;document.body.classList.toggle('light',!dark);setPref('dark',dark);toast(dark?'🌙 Dark mode':'☀️ Light mode');}
function setFont(sz,btn){
  applyFont(sz);setPref('fs',sz);toast('Font changed');
  var btns=document.querySelectorAll('.fn-btn');for(var i=0;i<btns.length;i++)btns[i].classList.toggle('on',btns[i]===btn);
}
function applyFont(sz){document.body.classList.remove('fs-s','fs-m','fs-l');document.body.classList.add('fs-'+sz);}
function buildLangs(){
  var grid=document.getElementById('langGrid');if(!grid)return;grid.innerHTML='';
  LANGS.forEach(function(l){
    var b=document.createElement('button');b.className='lng-btn'+(l===selLang?' on':'');b.textContent=l;b.dataset.lang=l;
    b.onclick=function(){applyLang(l);};grid.appendChild(b);
  });
}
function applyLang(lang){
  selLang=lang;var u=uDB();u[ME.email].language=lang;ds('vc_u',u);
  ME.language=lang;ds('vc_me',ME);updateLangBtns();toast('Language: '+lang);
}
function updateLangBtns(){
  var btns=document.querySelectorAll('.lng-btn');
  for(var i=0;i<btns.length;i++)btns[i].classList.toggle('on',btns[i].dataset.lang===selLang);
}
function buildThemes(){
  var row=document.getElementById('themeRow');if(!row)return;
  THEMES.forEach(function(c){
    var b=document.createElement('button');b.className='th-circ';b.style.background=c;
    b.onclick=function(){
      document.documentElement.style.setProperty('--p',c);
      document.documentElement.style.setProperty('--p2',c);
      var all=row.querySelectorAll('.th-circ');for(var i=0;i<all.length;i++)all[i].classList.remove('on');
      b.classList.add('on');setPref('theme',c);toast('Theme changed 🎨');
    };
    row.appendChild(b);
  });
}

// ============================================================
//  AI ASSISTANT TAB
//  The chat UI, commands, and generative replies for the "AI"
//  nav tab are implemented in React — see the AITab component
//  in the <script type="text/babel"> block at the bottom of
//  index-1.html. findCtByNm below is used by that component.
// ============================================================
function findCtByNm(name){
  var cts=myCts();var low=name.toLowerCase();
  for(var i=0;i<cts.length;i++){
    if(cts[i].name.toLowerCase().indexOf(low)>=0||low.indexOf(cts[i].name.toLowerCase().split(' ')[0])>=0)return cts[i];
  }
  return null;
}

function voiceAI(){
  var SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!SR){toast('Voice needs Chrome/Edge!');return;}
  var rec=new SR();rec.lang=LANG_CD[selLang]||'en-US';rec.interimResults=false;
  var btn=document.getElementById('voiceAIBtn');
  btn.style.color='#F44336';btn.style.background='rgba(244,67,54,.15)';
  toast('🎤 Listening...');
  rec.onresult=function(e){
    var t=e.results[0][0].transcript;
    btn.style.color='';btn.style.background='';
    if(window.aiTabVoiceInput) window.aiTabVoiceInput(t);
  };
  rec.onerror=function(){toast('❌ Could not understand');btn.style.color='';btn.style.background='';};
  rec.onend=function(){btn.style.color='';btn.style.background='';};
  rec.start();
}

// ── Utilities ──────────────────────────────────────────────────
function fmtT(ts){return new Date(ts).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});}
function fmtDate(ts){
  var d=new Date(ts),t=new Date();
  if(d.toDateString()===t.toDateString())return'Today';
  var y=new Date(t-86400000);if(d.toDateString()===y.toDateString())return'Yesterday';
  return d.toLocaleDateString();
}
function fmtDT(ts){return new Date(ts).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});}
function fmtBytes(b){if(b<1024)return b+' B';if(b<1048576)return(b/1024).toFixed(1)+' KB';return(b/1048576).toFixed(1)+' MB';}
function avURL(name,clr){return'https://ui-avatars.com/api/?name='+encodeURIComponent(name)+'&background='+clr+'&color=fff&size=80';}
function getClr(n){
  var c=['7C4DFF','E91E63','2196F3','00BCD4','FF5722','4CAF50','FF9800','9C27B0'];
  var h=0;for(var i=0;i<n.length;i++)h=n.charCodeAt(i)+((h<<5)-h);
  return c[Math.abs(h)%c.length];
}
function hashClr(s){var h=0;for(var i=0;i<s.length;i++){h=((h<<5)-h)+s.charCodeAt(i);h=h&h;}return'hsl('+(Math.abs(h*137%360))+',70%,65%)';}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/\n/g,'<br>');}
function esc2(s){return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}

// ── Close popups on outside click ─────────────────────────────
document.addEventListener('click',function(e){
  if(!e.target.closest('#attPop')&&!e.target.closest('.ib[onclick="toggleAtt()"]')){
    var p=document.getElementById('attPop');if(p)p.style.display='none';
  }
  if(!e.target.closest('.em-wrap')){
    var eb=document.getElementById('emBox');if(eb)eb.style.display='none';
  }
  if(!e.target.closest('#chatMenu')&&!e.target.closest('#moreBtn')){
    var cm=document.getElementById('chatMenu');if(cm)cm.style.display='none';
  }
});
