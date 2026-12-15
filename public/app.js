import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut, createUserWithEmailAndPassword, signInWithEmailAndPassword, updateProfile } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
const $ = id => document.getElementById(id);
async function readApiJson(response, label="API") {
  const body = await response.text();
  try { return JSON.parse(body); }
  catch {
    const type = response.headers.get("content-type") || "unknown content type";
    throw new Error(label + " returned a webpage instead of JSON (HTTP " + response.status + ", " + type + "). Please check the Render deployment and /api routes.");
  }
}
const configResponse = await fetch("/api/config", {headers:{"accept":"application/json"}});
const config = await readApiJson(configResponse, "Firebase configuration API");
if (!configResponse.ok || !config.firebase) throw new Error(config.error || "Firebase configuration could not be loaded from the server.");
const firebaseApp = initializeApp(config.firebase);
const auth = getAuth(firebaseApp);
const provider = new GoogleAuthProvider();
let currentUser = null, idToken = "", loginWidget = null, isBn = false, sessionUid = "", authResolved = false, signupProfileGate = null, signupProfileGateResolve = null;
const copy = {en:{welcome:"Welcome back",credits:"AVAILABLE CREDITS"},bn:{welcome:"আবার স্বাগতম",credits:"আপনার ক্রেডিট"}};
function widget(target, callback){
  if (!config.turnstileSiteKey) return {error:"Missing TURNSTILE_SITE_KEY. Add the Site Key in Render → Environment, then redeploy."};
  if (!window.turnstile) return {error:"Cloudflare verification is still loading. Tap Try verification again in a moment."};
  try {
    return window.turnstile.render(target,{
      sitekey:config.turnstileSiteKey,
      callback,
      "expired-callback":()=>{ $("entryMessage").textContent="Verification expired. Please complete the check again."; },
      "error-callback":()=>{ $("entryMessage").textContent="Verification could not be completed. Tap Try verification again; you do not need to leave this page."; }
    });
  } catch(e) { return {error:"Turnstile setup error: "+e.message}; }
}
function waitTurnstile(timeoutMs=15000){
  return new Promise(resolve=>{
    if(window.turnstile)return resolve(true);
    let done=false;
    const finish=value=>{if(done)return;done=true;clearInterval(timer);resolve(value);};
    const timer=setInterval(()=>{if(window.turnstile)finish(true);else if(Date.now()-started>=timeoutMs)finish(false);},200);
    const started=Date.now();
  });
}
let entryWidget=null, entryPassed=false, entryVerifying=false;
function openAuthGate(){ $("authView").hidden=false; $("authMessage").textContent=""; document.body.classList.add("auth-open"); }
function closeAuthGate(){ $("authView").hidden=true; document.body.classList.remove("auth-open"); }
function renderEntryWidget(){
  if(!window.turnstile){$("entryMessage").textContent="Cloudflare verification is loading. Tap Try verification again shortly.";return false;}
  if(typeof entryWidget==="number"){try{window.turnstile.remove(entryWidget);}catch{}}
  $("entryTurnstile").innerHTML="";
  entryWidget=widget("#entryTurnstile",token=>{
    if(token)enterWebsite(token);
  });
  if(entryWidget?.error){$("entryMessage").textContent=entryWidget.error;entryWidget=null;return false;}
  $("entryMessage").textContent="Complete the checkbox above. If it fails, tap Try verification again.";
  return true;
}
async function enterWebsite(token){
  if(entryPassed||entryVerifying)return;
  entryVerifying=true;
  $("retryEntryVerification").disabled=true;
  $("entryMessage").textContent="Checking verification...";
  try{
    const response=await fetch("/api/verify-turnstile",{method:"POST",headers:{"content-type":"application/json","accept":"application/json"},body:JSON.stringify({turnstileToken:token})});
    const contentType=response.headers.get("content-type")||"";
    if(!contentType.includes("application/json")){
      await response.text();
      throw new Error(response.status===404
        ?"Verification service is updating. Please tap Try verification again shortly."
        :"Verification service returned an unexpected response (HTTP "+response.status+"). Please try again here.");
    }
    const result=await response.json();
    if(!response.ok||!result.success)throw new Error(result.error||"Verification failed. Please complete the check again.");
    entryPassed=true;
    $("entryGate").hidden=true;
    $("siteContent").hidden=false;
    if(location.pathname==="/admin"){
      $("dashboard").hidden=true;$("bottomNav").hidden=true;$("adminView").hidden=false;
    } else if(authResolved && !currentUser) {
      $("dashboard").hidden=true;$("bottomNav").hidden=true;openAuthGate();
    } else if(currentUser) {
      $("dashboard").hidden=false;$("bottomNav").hidden=false;
    }
  }catch(error){
    $("entryMessage").textContent=error.message+" You can retry without closing the website.";
    if(typeof entryWidget==="number"&&window.turnstile){try{window.turnstile.reset(entryWidget);}catch{}}
  }finally{
    entryVerifying=false;
    $("retryEntryVerification").disabled=false;
  }
}
async function retryEntryVerification(){
  if(entryPassed||entryVerifying)return;
  $("retryEntryVerification").disabled=true;
  $("entryMessage").textContent="Reloading the security check. Please wait...";
  try{
    if(!window.turnstile){
      const existing=document.querySelector('script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]');
      if(existing)existing.remove();
      const script=document.createElement("script");
      script.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async=true;script.defer=true;
      document.head.appendChild(script);
      const loaded=await waitTurnstile(20000);
      if(!loaded)throw new Error("Cloudflare could not load. Check your internet connection, then tap Try verification again.");
    }
    if(!renderEntryWidget())throw new Error($("entryMessage").textContent);
  }catch(error){$("entryMessage").textContent=error.message;}
  finally{$("retryEntryVerification").disabled=false;}
}
$("retryEntryVerification").addEventListener("click",retryEntryVerification);
(async()=>{
  if(await waitTurnstile(15000)){renderEntryWidget();}
  else{$("entryMessage").textContent="Cloudflare verification did not load. Check your connection and tap Try verification again; do not close the website.";}
})();
$("year").textContent=new Date().getFullYear();
getRedirectResult(auth).then(()=>{$("googleBtn").disabled=false;}).catch(e=>{$("authMessage").textContent=e.code==="auth/unauthorized-domain"?"This website domain is not authorized in Firebase Authentication.":("Google sign-in failed: "+(e.code||e.message));$("googleBtn").disabled=false;});
$("showLogin").addEventListener("click",()=>{ $("loginForm").hidden=false;$("signupForm").hidden=true;$("showLogin").classList.add("active");$("showSignup").classList.remove("active");$("authMessage").textContent="";});
$("showSignup").addEventListener("click",()=>{ $("loginForm").hidden=true;$("signupForm").hidden=false;$("showSignup").classList.add("active");$("showLogin").classList.remove("active");$("authMessage").textContent="";});
$("emailLoginBtn").addEventListener("click",async()=>{const email=$("loginEmail").value.trim(),password=$("loginPassword").value;if(!email||!password){$("authMessage").textContent="Email এবং Password লিখুন।";return;}try{$("emailLoginBtn").disabled=true;$("authMessage").textContent="Logging in...";await signInWithEmailAndPassword(auth,email,password);}catch(e){$("authMessage").textContent=e.code==="auth/invalid-credential"?"Email অথবা Password সঠিক নয়।":(e.message||e.code);}finally{$("emailLoginBtn").disabled=false;}});
$("emailSignupBtn").addEventListener("click",async()=>{const name=$("signupName").value.trim(),email=$("signupEmail").value.trim(),password=$("signupPassword").value;if(!name||!email||password.length<6){$("authMessage").textContent="Username/Name, সঠিক Email এবং কমপক্ষে ৬ অক্ষরের Password দিন।";return;}try{$("emailSignupBtn").disabled=true;$("authMessage").textContent="Creating account...";signupProfileGate=new Promise(resolve=>{signupProfileGateResolve=resolve;});const credential=await createUserWithEmailAndPassword(auth,email,password);await updateProfile(credential.user,{displayName:name});await credential.user.reload();signupProfileGateResolve?.();signupProfileGate=null;}catch(e){if(signupProfileGateResolve)signupProfileGateResolve();signupProfileGate=null;$("authMessage").textContent=e.code==="auth/email-already-in-use"?"এই Email দিয়ে আগে থেকেই অ্যাকাউন্ট আছে। Login করুন।":(e.code==="auth/weak-password"?"Password কমপক্ষে ৬ অক্ষরের হতে হবে।":(e.message||e.code));}finally{$("emailSignupBtn").disabled=false;}});
$("googleBtn").addEventListener("click",async()=>{try{$("googleBtn").disabled=true;await signInWithRedirect(auth,provider);}catch(e){$("authMessage").textContent=e.code==="auth/unauthorized-domain"?"This website domain is not authorized in Firebase Authentication.":e.message;$("googleBtn").disabled=false;}});
$("profileSignInBtn").addEventListener("click",openAuthGate);
document.querySelectorAll("[data-toggle-password]").forEach(btn=>btn.addEventListener("click",()=>{const field=$(btn.dataset.togglePassword);const show=field.type==="password";field.type=show?"text":"password";btn.textContent=show?"🙈":"👁";btn.setAttribute("aria-label",show?"Hide password":"Show password");}));
onAuthStateChanged(auth,async user=>{currentUser=user;authResolved=true;if(user && signupProfileGate)await signupProfileGate;if(!user){if(location.pathname!=="/admin"){ $("dashboard").hidden=true;$("bottomNav").hidden=true;$("profileSignInBtn").hidden=false;$("logoutBtn").hidden=true;$("credits").textContent="0";if(entryPassed)openAuthGate();}return;}idToken=await user.getIdToken();if(sessionUid!==user.uid){const session=await fetch("/api/session",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({idToken})});if(!session.ok){const err=await session.json().catch(()=>({}));if(entryPassed)openAuthGate();$("authMessage").textContent=err.error||"Could not create your account profile. Please try again.";return;}sessionUid=user.uid;}if(entryPassed && location.pathname!=="/admin"){closeAuthGate();$("dashboard").hidden=false;$("bottomNav").hidden=false;} $("profileSignInBtn").hidden=true;$("logoutBtn").hidden=false;$("accountStatus").textContent="Account status: Signed in";$("welcomeText").textContent=(isBn?copy.bn.welcome:copy.en.welcome)+", "+(user.displayName||"User");$("credits").textContent="0";$("userName").textContent=user.displayName||"User";$("userEmail").textContent=user.email||"";$("supportId").textContent="...";$("avatar").src=user.photoURL||"";try{const r=await fetch("/api/me",{headers:{authorization:"Bearer "+idToken}});if(r.ok){const data=await r.json();if(data.user){$("credits").textContent=data.user.credits||0;$("supportId").textContent=data.user.supportId||$("supportId").textContent;}}}catch{} await loadUserAnnouncements(); if(paymentSettings.supportWhatsApp){const wa=$("whatsappSupportBtn");wa.hidden=false;wa.href=makeWhatsAppUrl(paymentSettings.supportWhatsApp,buildWhatsAppMessage({}));} });
document.querySelectorAll("#bottomNav [data-target]").forEach(btn=>btn.addEventListener("click",()=>{if(!currentUser && ["launchPanel","redeemPanel"].includes(btn.dataset.target)){openAuthGate();return;}$(btn.dataset.target)?.scrollIntoView({behavior:"smooth",block:"start"});}));
$("langBtn").addEventListener("click",()=>{isBn=!isBn;$("langBtn").textContent=isBn?"English":"বাংলা";if(currentUser)$("welcomeText").textContent=(isBn?copy.bn.welcome:copy.en.welcome)+", "+(currentUser.displayName||"User");});
$("logoutBtn").addEventListener("click",()=>{sessionUid="";signOut(auth)});
async function userPost(path,body){return fetch(path,{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+idToken},body:JSON.stringify(body)}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);return d})}
function formatNoticeDate(value){if(!value)return "";const d=new Date(value);return Number.isNaN(d.getTime())?"":d.toLocaleString();}
function renderUserAnnouncements(items){$("notificationCount").textContent=String(items.length);$("notificationList").innerHTML=items.length?items.map(n=>'<article class="noticeCard notice-'+esc(n.type)+'"><div class="noticeMeta"><b>'+esc(n.type==="warning"?"IMPORTANT":n.type==="success"?"UPDATE":"NOTICE")+'</b><small>'+esc(formatNoticeDate(n.createdAt))+'</small></div><h3>'+esc(n.title)+'</h3><p>'+esc(n.body).replace(/\n/g,"<br>")+'</p></article>').join(""):'<p class="hint">No new notifications. Admin updates will appear here.</p>';}
async function loadUserAnnouncements(){if(!currentUser||!idToken)return;try{const r=await fetch("/api/announcements",{headers:{authorization:"Bearer "+idToken}});const d=await r.json();if(!r.ok)throw Error(d.error);renderUserAnnouncements(d.announcements||[]);}catch(e){$("notificationList").innerHTML='<p class="hint">Could not load notifications. Tap Refresh to try again.</p>';}}
function renderAdminAnnouncements(items){$("adminAnnouncementList").innerHTML=items.length?items.map(n=>'<article class="adminNotice"><div><b>'+esc(n.title)+'</b><small>'+esc(formatNoticeDate(n.createdAt))+' · '+esc(n.type)+'</small><p>'+esc(n.body)+'</p></div><button type="button" class="smallAction dangerAction" data-delete-announcement="'+esc(n.id)+'">Delete</button></article>').join(""):'<p class="hint">No notifications published yet.</p>';}
async function refreshAdminAnnouncements(){const d=await adminFetch("/api/admin/announcements");renderAdminAnnouncements(d.announcements||[]);}
$("publishAnnouncement").addEventListener("click",async()=>{try{$("publishAnnouncement").disabled=true;$("announcementAdminMessage").textContent="Publishing…";await adminFetch("/api/admin/announcements",{title:$("announcementTitle").value,body:$("announcementBody").value,type:$("announcementType").value});$("announcementTitle").value="";$("announcementBody").value="";$("announcementAdminMessage").textContent="Notification published for all users.";await refreshAdminAnnouncements();}catch(e){$("announcementAdminMessage").textContent=e.message;}finally{$("publishAnnouncement").disabled=false;}});
$("adminAnnouncementList").addEventListener("click",async e=>{const b=e.target.closest("[data-delete-announcement]");if(!b)return;if(!confirm("Delete this notification for all users?"))return;try{const r=await fetch("/api/admin/announcements/"+encodeURIComponent(b.dataset.deleteAnnouncement),{method:"DELETE"});const d=await r.json();if(!r.ok)throw Error(d.error);await refreshAdminAnnouncements();}catch(err){$("announcementAdminMessage").textContent=err.message;}});
$("refreshNotifications").addEventListener("click",loadUserAnnouncements);

$("redeemBtn").addEventListener("click",async()=>{if(!currentUser){openAuthGate();return;}try{await userPost("/api/redeem",{code:$("coupon").value});$("redeemMessage").textContent="Code redeemed.";location.reload()}catch(e){$("redeemMessage").textContent=e.message}});
$("runBtn").addEventListener("click",async()=>{if(!currentUser){openAuthGate();return;}if(!confirm("This action costs 1 credit. Continue?"))return;const resultBox=$("runResult");resultBox.hidden=true;resultBox.textContent="";try{$("runBtn").disabled=true;$("runMessage").textContent="Connecting to Glory Bot server…";const d=await userPost("/api/bot/run",{payload:{region:$("region").value,clanId:$("clanId").value}});$("runMessage").textContent="Glory Bot API response received. Status: "+(d.result?.status||d.result?.message||"Accepted")+" · Run ID: "+d.runId;resultBox.textContent=JSON.stringify(d.result,null,2);resultBox.hidden=false;const token=await currentUser.getIdToken();const me=await fetch("/api/me",{headers:{authorization:"Bearer "+token}});if(me.ok){const profile=await me.json();if(profile.user)$("credits").textContent=profile.user.credits??$("credits").textContent;}}catch(e){$("runMessage").textContent=e.message;resultBox.hidden=true;}finally{$("runBtn").disabled=false;}});
async function adminFetch(path,body){const r=await fetch(path,{method:body?"POST":"GET",headers:{"content-type":"application/json"},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(d.error);return d}
$("toggleAdminPassword").addEventListener("click",()=>{const field=$("adminPassword");const show=field.type==="password";field.type=show?"text":"password";$("toggleAdminPassword").textContent=show?"🙈":"👁";$("toggleAdminPassword").title=show?"Hide password":"Show password";});
async function compressLogo(file){if(!file.type.startsWith("image/"))throw Error("Please select an image file.");const img=new Image();const url=URL.createObjectURL(file);try{await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;img.src=url});const scale=Math.min(1,600/Math.max(img.width,img.height));const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);const data=canvas.toDataURL("image/jpeg",0.78);if(data.length>500000)throw Error("Logo is too large. Choose a smaller image.");return data;}finally{URL.revokeObjectURL(url)}}
$("logoFile").addEventListener("change",async()=>{const file=$("logoFile").files[0];if(!file)return;try{$("logoPreview").src=await compressLogo(file);$("logoPreview").hidden=false;}catch(e){$("adminMessage").textContent=e.message;}});
$("adminLoginBtn").addEventListener("click",async()=>{try{await adminFetch("/api/admin/login",{password:$("adminPassword").value});$("adminLogin").hidden=true;$("adminArea").hidden=false;await loadAdmin()}catch(e){$("adminMessage").textContent=e.message;}});
function showAdminSection(name){document.querySelectorAll(".adminSection").forEach(el=>el.hidden=el.id!=="adminSection-"+name);document.querySelectorAll("[data-admin-section]").forEach(btn=>btn.classList.toggle("active",btn.dataset.adminSection===name));}
document.querySelectorAll("[data-admin-section]").forEach(btn=>btn.addEventListener("click",()=>showAdminSection(btn.dataset.adminSection)));
async function loadAdmin(){const [o,u,s,p,c,n]=await Promise.all([adminFetch("/api/admin/overview"),adminFetch("/api/admin/users"),fetch("/api/settings").then(r=>r.json()),adminFetch("/api/admin/payment-orders"),adminFetch("/api/admin/coupons"),adminFetch("/api/admin/announcements")]);$("stats").innerHTML=[["Users",o.users],["Bot Runs",o.botRuns],["Transactions",o.transactions],["Credits",o.totalCredits]].map(([k,v])=>'<div class="stat"><small>'+k+'</small><b>'+v+'</b></div>').join("");$("usersTable").innerHTML=u.users.map(x=>'<tr><td>'+esc(x.displayName)+'</td><td>'+esc(x.email)+'</td><td>'+esc(x.supportId)+'</td><td>'+x.credits+'</td><td>'+esc(x.uid)+'</td></tr>').join("");for(const k of ["siteName","accent","supportWhatsApp","whatsappMessageTemplate","supportTelegram","facebook","tiktok","youtube","bkashNumber","nagadNumber"])$(k).value=s.settings[k]||"";$("creditPriceBdt").value=s.settings.creditPriceBdt||"";if(s.settings.logoDataUrl){$("logoPreview").src=s.settings.logoDataUrl;$("logoPreview").hidden=false;}renderPaymentOrders(p.orders||[]);renderCoupons(c.coupons||[]);renderAdminAnnouncements(n.announcements||[]);showAdminSection("overview");}
function esc(s=""){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
$("saveSettings").addEventListener("click",async()=>{try{const body={};for(const k of ["siteName","accent","supportWhatsApp","whatsappMessageTemplate","supportTelegram","facebook","tiktok","youtube","bkashNumber","nagadNumber"])body[k]=$(k).value;body.creditPriceBdt=Number($("creditPriceBdt").value||0);const logo=$("logoFile").files[0];if(logo){body.logoDataUrl=await compressLogo(logo);}$("saveSettings").disabled=true;await adminFetch("/api/admin/settings",body);if(body.logoDataUrl){$("logoPreview").src=body.logoDataUrl;$("logoPreview").hidden=false;}$("saveSettings").disabled=false;$("adminMessage").textContent="Settings saved."}catch(e){$("adminMessage").textContent=e.message}});
function renderCoupons(items){$("couponsTable").innerHTML=items.length?items.map(c=>'<tr><td><b>'+esc(c.code)+'</b> <button class="smallAction" data-copy-code="'+esc(c.code)+'">Copy</button></td><td>'+Number(c.credits||0)+'</td><td>'+Number(c.usesLeft||0)+'</td><td>'+esc(c.expiresAtText||"—")+'</td></tr>').join(""):'<tr><td colspan="4">No generated codes yet.</td></tr>';}
$("generateCoupon").addEventListener("click",async()=>{try{const credits=Number($("couponCredits").value),expiryDays=Number($("couponExpiryDays").value),maxUses=Number($("couponUses").value);$("generateCoupon").disabled=true;const result=await adminFetch("/api/admin/coupons",{credits,expiryDays,maxUses});$("couponAdminMessage").textContent="New code: "+result.code+" — copy and share it securely.";await loadAdmin();}catch(e){$("couponAdminMessage").textContent=e.message;}finally{$("generateCoupon").disabled=false;}});
$("couponsTable").addEventListener("click",async e=>{const b=e.target.closest("[data-copy-code]");if(!b)return;try{await navigator.clipboard.writeText(b.dataset.copyCode);$("couponAdminMessage").textContent="Coupon code copied.";}catch{$("couponAdminMessage").textContent="Copy unavailable. Code: "+b.dataset.copyCode;}});
$("addCredits").addEventListener("click",async()=>{try{await adminFetch("/api/admin/credits",{uid:$("creditUid").value,amount:Number($("creditAmount").value)});$("adminMessage").textContent="Credits added.";await loadAdmin()}catch(e){$("adminMessage").textContent=e.message}});
$("adminLogout").addEventListener("click",async()=>{await adminFetch("/api/admin/logout",{});location.reload()});
if(location.pathname!=="/admin"){fetch("/api/settings").then(r=>r.json()).then(({settings})=>{paymentSettings={creditPriceBdt:Number(settings.creditPriceBdt)||0,bkashNumber:settings.bkashNumber||"",nagadNumber:settings.nagadNumber||"",supportWhatsApp:settings.supportWhatsApp||"",whatsappMessageTemplate:settings.whatsappMessageTemplate||""};updatePaymentView();const purchaseWa=$("creditWhatsAppBtn");if(paymentSettings.supportWhatsApp){purchaseWa.hidden=false;purchaseWa.href=makeWhatsAppUrl(paymentSettings.supportWhatsApp,buildWhatsAppMessage({credits:"Credit purchase enquiry"}));}else{purchaseWa.hidden=true;}const supportBtn=$("whatsappSupportBtn");if(paymentSettings.supportWhatsApp){supportBtn.hidden=false;supportBtn.href=makeWhatsAppUrl(paymentSettings.supportWhatsApp,buildWhatsAppMessage({}));}else{supportBtn.hidden=true;}if(settings.siteName){$("brandName").textContent=settings.siteName;$("welcomeText").textContent="Welcome to "+settings.siteName}if(settings.logoDataUrl){$("logoImage").src=settings.logoDataUrl;}if(settings.accent)document.documentElement.style.setProperty("--accent",settings.accent);const links=[["WhatsApp",settings.supportWhatsApp],["Telegram",settings.supportTelegram],["Facebook",settings.facebook],["TikTok",settings.tiktok],["YouTube",settings.youtube]];$("socialLinks").innerHTML=links.filter(x=>x[1]).map(x=>'<a target="_blank" rel="noopener" href="'+esc(x[1])+'">'+x[0]+'</a>').join("")})}

let selectedPaymentMethod="bkash", paymentSettings={creditPriceBdt:0,bkashNumber:"",nagadNumber:"",supportWhatsApp:"",whatsappMessageTemplate:""};
function buildWhatsAppMessage(details={}){
 const base={name:currentUser?.displayName||$("userName").textContent||"User",supportId:$("supportId").textContent||"N/A",orderId:"N/A",credits:"N/A",amount:"N/A",method:"N/A",transactionId:"N/A",...details};
 const template=paymentSettings.whatsappMessageTemplate||"Hello, I need support.\nName: {name}\nSupport ID: {supportId}\nOrder ID: {orderId}\nCredits: {credits}\nAmount: {amount}\nPayment: {method}\nTransaction ID: {transactionId}";
 return template.replaceAll("{name}",String(base.name)).replaceAll("{supportId}",String(base.supportId)).replaceAll("{orderId}",String(base.orderId)).replaceAll("{credits}",String(base.credits)).replaceAll("{amount}",String(base.amount)).replaceAll("{method}",String(base.method)).replaceAll("{transactionId}",String(base.transactionId));
}
function makeWhatsAppUrl(raw,message){
 const value=String(raw||"").trim();if(!value)return "#";
 if(/^https:\/\/(wa\.me|api\.whatsapp\.com)\//i.test(value)){try{const url=new URL(value);url.searchParams.set("text",message);return url.toString();}catch{}}
 const digits=value.replace(/\D/g,"");return digits.length>=8?"https://wa.me/"+digits+"?text="+encodeURIComponent(message):"#";
}
function moneyBDT(value){return "৳"+Number(value||0).toFixed(2);}
function updatePaymentView(){
 const method=selectedPaymentMethod,credits=Math.max(0,Number($("buyCredits").value)||0),number=method==="bkash"?paymentSettings.bkashNumber:paymentSettings.nagadNumber;
 $("paymentBrand").textContent=method==="bkash"?"bKash":"Nagad";
 $("paymentNumber").textContent=number||"Admin has not added a number yet";
 $("creditUnitPrice").textContent=paymentSettings.creditPriceBdt>0?moneyBDT(paymentSettings.creditPriceBdt):"Set by admin";
 $("paymentTotal").textContent=moneyBDT(credits*paymentSettings.creditPriceBdt);
 document.querySelectorAll(".payMethod").forEach(b=>b.classList.toggle("selected",b.dataset.method===method));
}
document.querySelectorAll(".payMethod").forEach(b=>b.addEventListener("click",()=>{selectedPaymentMethod=b.dataset.method;updatePaymentView()}));
$("buyCredits").addEventListener("input",updatePaymentView);
$("copyPaymentNumber").addEventListener("click",async()=>{const n=selectedPaymentMethod==="bkash"?paymentSettings.bkashNumber:paymentSettings.nagadNumber;if(!n){$("paymentMessage").textContent="Payment number has not been configured yet.";return;}try{await navigator.clipboard.writeText(n);$("paymentMessage").textContent="Payment number copied."}catch{$("paymentMessage").textContent="Copy is unavailable. Please copy the number manually."}});
$("submitPayment").addEventListener("click",async()=>{
 if(!currentUser){openAuthGate();return;}
 const credits=Number($("buyCredits").value),transactionId=$("paymentTxId").value.trim();
 if(!Number.isInteger(credits)||credits<1||credits>50000){$("paymentMessage").textContent="Enter a credit amount between 1 and 50000.";return;}
 if(!transactionId){$("paymentMessage").textContent="Enter your payment transaction ID.";return;}
 if(!(paymentSettings.creditPriceBdt>0)){ $("paymentMessage").textContent="Credit price has not been set by admin yet.";return;}
 const number=selectedPaymentMethod==="bkash"?paymentSettings.bkashNumber:paymentSettings.nagadNumber;
 if(!number){$("paymentMessage").textContent="This payment method has not been configured by admin.";return;}
 try{$("submitPayment").disabled=true;const result=await userPost("/api/payment-orders",{method:selectedPaymentMethod,credits,transactionId});$("paymentMessage").textContent="Payment request submitted. Order ID: "+result.orderId+". Credits will be added after admin verifies your transaction.";
 if(paymentSettings.supportWhatsApp){const msg=buildWhatsAppMessage({orderId:result.orderId,credits:String(credits),amount:moneyBDT(credits*paymentSettings.creditPriceBdt),method:selectedPaymentMethod.toUpperCase(),transactionId});const supportBtn=$("whatsappSupportBtn");supportBtn.hidden=false;supportBtn.href=makeWhatsAppUrl(paymentSettings.supportWhatsApp,msg);$("paymentMessage").innerHTML=esc($("paymentMessage").textContent)+' <a target="_blank" rel="noopener" href="'+esc(supportBtn.href)+'">Contact WhatsApp Support</a>';}
 $("paymentTxId").value="";}catch(e){$("paymentMessage").textContent=e.message;}finally{$("submitPayment").disabled=false;}
});
function renderPaymentOrders(orders){
 $("paymentOrdersTable").innerHTML=orders.length?orders.map(o=>'<tr><td>'+esc(o.displayName||"User")+'<small>'+esc(o.supportId||"")+'</small></td><td>'+esc(String(o.method||"").toUpperCase())+'</td><td>'+Number(o.credits||0)+'</td><td>'+moneyBDT(o.amountBdt)+'</td><td>'+esc(o.transactionId||"")+'</td><td>'+esc(o.status||"pending")+(o.status==="pending"?' <button class="smallAction approvePayment" data-id="'+esc(o.id)+'">Approve</button><button class="smallAction rejectPayment" data-id="'+esc(o.id)+'">Reject</button>':"")+'</td></tr>').join(""):'<tr><td colspan="6">No payment requests yet.</td></tr>';
}
$("paymentOrdersTable").addEventListener("click",async e=>{
 const btn=e.target.closest("button[data-id]");if(!btn)return;
 const id=btn.dataset.id,action=btn.classList.contains("approvePayment")?"approve":"reject";
 if(!confirm((action==="approve"?"Approve this payment and add credits?":"Reject this payment request?")))return;
 try{await adminFetch("/api/admin/payment-orders/"+encodeURIComponent(id)+"/"+action,{});$("adminMessage").textContent=action==="approve"?"Payment approved and credits added.":"Payment request rejected.";await loadAdmin()}catch(err){$("adminMessage").textContent=err.message}
});

setInterval(()=>{if(currentUser && !document.hidden)loadUserAnnouncements();},30000);
