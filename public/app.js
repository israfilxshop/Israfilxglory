import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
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
let currentUser = null, idToken = "", loginWidget = null, adminWidget = null, isBn = false, sessionUid = "";
const copy = {en:{welcome:"Welcome back",credits:"AVAILABLE CREDITS"},bn:{welcome:"আবার স্বাগতম",credits:"আপনার ক্রেডিট"}};
function widget(target, callback){
  if (!config.turnstileSiteKey) return {error:"Missing TURNSTILE_SITE_KEY. Add the Site Key in Render → Environment, then redeploy."};
  if (!window.turnstile) return {error:"Cloudflare Turnstile did not load. Check network access and Content Security Policy."};
  try { return window.turnstile.render(target,{sitekey:config.turnstileSiteKey,callback, "expired-callback":()=>callback(""),"error-callback":()=>callback("")}); }
  catch(e) { return {error:"Turnstile setup error: "+e.message}; }
}
function waitTurnstile(){return new Promise(resolve=>{let n=0;const t=setInterval(()=>{if(window.turnstile){clearInterval(t);resolve(true)}else if(++n>60){clearInterval(t);resolve(false)}},250)})}
let adminToken="", runToken="", runWidget=null;
const turnstileLoaded = await waitTurnstile();
let entryWidget=null, entryPassed=false;
function openAuthGate(){ $("authView").hidden=false; $("authMessage").textContent=""; document.body.classList.add("auth-open"); }
function closeAuthGate(){ $("authView").hidden=true; document.body.classList.remove("auth-open"); }
function enterWebsite(){
  if(entryPassed)return;
  entryPassed=true;
  $("entryGate").hidden=true;
  $("siteContent").hidden=false;
  runWidget=turnstileLoaded ? widget("#runTurnstile",v=>runToken=v) : {error:"Cloudflare verification could not load."};
  if(runWidget?.error)$("runMessage").textContent=runWidget.error;
}
$("authClose").addEventListener("click",closeAuthGate);
if(location.pathname==="/admin"){
  $("entryGate").hidden=true;$("siteContent").hidden=false;
  $("dashboard").hidden=true;$("bottomNav").hidden=true;$("adminView").hidden=false;
  adminWidget=turnstileLoaded ? widget("#adminTurnstile",v=>adminToken=v) : {error:"Cloudflare verification script could not load."};
  if(adminWidget?.error)$("adminMessage").textContent=adminWidget.error;
}else if(turnstileLoaded){
  entryWidget=widget("#entryTurnstile",()=>enterWebsite());
  if(entryWidget?.error)$("entryMessage").textContent=entryWidget.error;
}else{
  $("entryMessage").textContent="Security verification could not load. Please refresh and try again.";
}
$("year").textContent=new Date().getFullYear();
getRedirectResult(auth).catch(e=>{openAuthGate();$("authMessage").textContent=e.code==="auth/unauthorized-domain"?"This website domain is not authorized in Firebase Authentication.":("Google sign-in failed: "+(e.code||e.message));$("googleBtn").disabled=false;});
$("googleBtn").addEventListener("click",async()=>{try{$("googleBtn").disabled=true;await signInWithRedirect(auth,provider);}catch(e){$("authMessage").textContent=e.code==="auth/unauthorized-domain"?"This website domain is not authorized in Firebase Authentication.":e.message;$("googleBtn").disabled=false;}});
$("profileSignInBtn").addEventListener("click",openAuthGate);
onAuthStateChanged(auth,async user=>{currentUser=user;if(!user){if(location.pathname!=="/admin"){$("authView").hidden=true;$("dashboard").hidden=false;$("bottomNav").hidden=false;$("userName").textContent="Guest";$("userEmail").textContent="Not signed in";$("supportId").textContent="—";$("accountStatus").textContent="Account status: Guest";$("profileSignInBtn").hidden=false;$("logoutBtn").hidden=true;$("credits").textContent="0";}return;}idToken=await user.getIdToken();if(sessionUid!==user.uid){const session=await fetch("/api/session",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({idToken})});if(!session.ok){const err=await session.json().catch(()=>({}));openAuthGate();$("authMessage").textContent=err.error||"Could not create your account profile. Please try again.";return;}sessionUid=user.uid;}closeAuthGate();$("dashboard").hidden=false;$("bottomNav").hidden=false;$("profileSignInBtn").hidden=true;$("logoutBtn").hidden=false;$("accountStatus").textContent="Account status: Signed in";$("welcomeText").textContent=(isBn?copy.bn.welcome:copy.en.welcome)+", "+(user.displayName||"User");$("credits").textContent="0";$("userName").textContent=user.displayName||"User";$("userEmail").textContent=user.email||"";$("supportId").textContent="...";$("avatar").src=user.photoURL||"";try{const r=await fetch("/api/me",{headers:{authorization:"Bearer "+idToken}});if(r.ok){const data=await r.json();if(data.user){$("credits").textContent=data.user.credits||0;$("supportId").textContent=data.user.supportId||$("supportId").textContent;}}}catch{} });
document.querySelectorAll("#bottomNav [data-target]").forEach(btn=>btn.addEventListener("click",()=>{if(!currentUser && ["launchPanel","redeemPanel"].includes(btn.dataset.target)){openAuthGate();return;}$(btn.dataset.target)?.scrollIntoView({behavior:"smooth",block:"start"});}));
$("langBtn").addEventListener("click",()=>{isBn=!isBn;$("langBtn").textContent=isBn?"English":"বাংলা";if(currentUser)$("welcomeText").textContent=(isBn?copy.bn.welcome:copy.en.welcome)+", "+(currentUser.displayName||"User");});
$("logoutBtn").addEventListener("click",()=>{sessionUid="";signOut(auth)});
async function userPost(path,body){return fetch(path,{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+idToken},body:JSON.stringify(body)}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);return d})}
$("redeemBtn").addEventListener("click",async()=>{if(!currentUser){openAuthGate();return;}try{await userPost("/api/redeem",{code:$("coupon").value});$("redeemMessage").textContent="Code redeemed.";location.reload()}catch(e){$("redeemMessage").textContent=e.message}});
$("runBtn").addEventListener("click",async()=>{if(!currentUser){openAuthGate();return;}if(!confirm("This action costs 1 credit. Continue?"))return;try{$("runBtn").disabled=true;const d=await userPost("/api/bot/run",{turnstileToken:runToken,payload:{region:$("region").value,clanId:$("clanId").value}});$("runMessage").textContent="Bot launch accepted. Run ID: "+d.runId;location.reload()}catch(e){$("runMessage").textContent=e.message}finally{$("runBtn").disabled=false}});
async function adminFetch(path,body){const r=await fetch(path,{method:body?"POST":"GET",headers:{"content-type":"application/json"},body:body?JSON.stringify(body):undefined});const d=await r.json();if(!r.ok)throw Error(d.error);return d}
$("toggleAdminPassword").addEventListener("click",()=>{const field=$("adminPassword");const show=field.type==="password";field.type=show?"text":"password";$("toggleAdminPassword").textContent=show?"🙈":"👁";$("toggleAdminPassword").title=show?"Hide password":"Show password";});
async function compressLogo(file){if(!file.type.startsWith("image/"))throw Error("Please select an image file.");const img=new Image();const url=URL.createObjectURL(file);try{await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;img.src=url});const scale=Math.min(1,600/Math.max(img.width,img.height));const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);const data=canvas.toDataURL("image/jpeg",0.78);if(data.length>500000)throw Error("Logo is too large. Choose a smaller image.");return data;}finally{URL.revokeObjectURL(url)}}
$("logoFile").addEventListener("change",async()=>{const file=$("logoFile").files[0];if(!file)return;try{$("logoPreview").src=await compressLogo(file);$("logoPreview").hidden=false;}catch(e){$("adminMessage").textContent=e.message;}});
$("adminLoginBtn").addEventListener("click",async()=>{try{await adminFetch("/api/admin/login",{password:$("adminPassword").value,turnstileToken:adminToken});$("adminLogin").hidden=true;$("adminArea").hidden=false;await loadAdmin()}catch(e){$("adminMessage").textContent=e.message;if(typeof adminWidget==="number")turnstile.reset(adminWidget);adminToken=""}});
async function loadAdmin(){const [o,u,s]=await Promise.all([adminFetch("/api/admin/overview"),adminFetch("/api/admin/users"),fetch("/api/settings").then(r=>r.json())]);$("stats").innerHTML=[["Users",o.users],["Bot Runs",o.botRuns],["Transactions",o.transactions],["Credits",o.totalCredits]].map(([k,v])=>'<div class="stat"><small>'+k+'</small><b>'+v+'</b></div>').join("");$("usersTable").innerHTML=u.users.map(x=>'<tr><td>'+esc(x.displayName)+'</td><td>'+esc(x.email)+'</td><td>'+esc(x.supportId)+'</td><td>'+x.credits+'</td><td>'+esc(x.uid)+'</td></tr>').join("");for(const k of ["siteName","accent","supportWhatsApp","supportTelegram","facebook","tiktok","youtube"])$(k).value=s.settings[k]||"";if(s.settings.logoDataUrl){$("logoPreview").src=s.settings.logoDataUrl;$("logoPreview").hidden=false;}}
function esc(s=""){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
$("saveSettings").addEventListener("click",async()=>{try{const body={};for(const k of ["siteName","accent","supportWhatsApp","supportTelegram","facebook","tiktok","youtube"])body[k]=$(k).value;const logo=$("logoFile").files[0];if(logo){body.logoDataUrl=await compressLogo(logo);}$("saveSettings").disabled=true;await adminFetch("/api/admin/settings",body);if(body.logoDataUrl){$("logoPreview").src=body.logoDataUrl;$("logoPreview").hidden=false;}$("saveSettings").disabled=false;$("adminMessage").textContent="Settings saved."}catch(e){$("adminMessage").textContent=e.message}});
$("addCredits").addEventListener("click",async()=>{try{await adminFetch("/api/admin/credits",{uid:$("creditUid").value,amount:Number($("creditAmount").value)});$("adminMessage").textContent="Credits added.";await loadAdmin()}catch(e){$("adminMessage").textContent=e.message}});
$("adminLogout").addEventListener("click",async()=>{await adminFetch("/api/admin/logout",{});location.reload()});
if(location.pathname!=="/admin"){fetch("/api/settings").then(r=>r.json()).then(({settings})=>{if(settings.siteName){$("brandName").textContent=settings.siteName;$("welcomeText").textContent="Welcome to "+settings.siteName}if(settings.logoDataUrl){$("logoImage").src=settings.logoDataUrl;}if(settings.accent)document.documentElement.style.setProperty("--accent",settings.accent);const links=[["WhatsApp",settings.supportWhatsApp],["Telegram",settings.supportTelegram],["Facebook",settings.facebook],["TikTok",settings.tiktok],["YouTube",settings.youtube]];$("socialLinks").innerHTML=links.filter(x=>x[1]).map(x=>'<a target="_blank" rel="noopener" href="'+esc(x[1])+'">'+x[0]+'</a>').join("")})}
