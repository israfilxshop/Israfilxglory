import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import admin from "firebase-admin";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.set("trust proxy", 1);
app.use(helmet({ crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" }, contentSecurityPolicy: { directives: {
  defaultSrc: ["'self'"], scriptSrc: ["'self'", "https://challenges.cloudflare.com", "https://www.gstatic.com"],
  frameSrc: ["'self'", "https://challenges.cloudflare.com", "https://accounts.google.com"], connectSrc: ["'self'", "https://identitytoolkit.googleapis.com", "https://securetoken.googleapis.com", "https://firestore.googleapis.com", "https://www.googleapis.com", "https://accounts.google.com"],
  styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", "data:", "https:"]
}}}));
app.use(express.json({ limit: "750kb" }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "public")));
app.use("/api", rateLimit({ windowMs: 60_000, limit: 90, standardHeaders: true, legacyHeaders: false }));

let db = null;
if (!admin.apps.length && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
  admin.initializeApp({ credential: admin.credential.cert({
    projectId: process.env.FIREBASE_PROJECT_ID || "israfilxshop1",
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n")
  }) });
}
if (admin.apps.length) db = admin.firestore();

const fail = (res, status, error) => res.status(status).json({ success: false, error });
const requireDb = (res) => { if (!db) { fail(res, 503, "Firebase Admin is not configured."); return false; } return true; };
const sign = (value) => crypto.createHmac("sha256", process.env.ADMIN_SESSION_SECRET || "missing-secret").update(value).digest("hex");
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
async function verifyTurnstile(token, ip) {
  if (!process.env.TURNSTILE_SECRET_KEY || !token) return false;
  const body = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY, response: token });
  if (ip) body.set("remoteip", ip);
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const result = await response.json();
    return result.success === true;
  } catch { return false; }
}
async function userAuth(req, res, next) {
  try {
    if (!requireDb(res)) return;
    const header = req.headers.authorization || "";
    const idToken = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!idToken) return fail(res, 401, "Please sign in to continue.");
    req.user = await admin.auth().verifyIdToken(idToken);
    next();
  } catch { return fail(res, 401, "Your session expired. Please sign in again."); }
}
function adminAuth(req, res, next) {
  const raw = req.cookies.admin_session || "";
  const [payload, signature] = raw.split(".");
  if (!payload || !signature || !safeEqual(sign(payload), signature)) return fail(res, 401, "Admin login required.");
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (data.exp < Date.now()) return fail(res, 401, "Admin session expired.");
    next();
  } catch { return fail(res, 401, "Invalid admin session."); }
}
const settingsRef = () => db.collection("app").doc("settings");

app.get("/api/health", (_req, res) => res.json({ success: true, app: process.env.APP_NAME || "Israfilxglory" }));
app.get("/api/config", (_req, res) => res.json({
  appName: process.env.APP_NAME || "Israfilxglory",
  turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || "",
  firebase: {
    apiKey: "AIzaSyBb2foG_ZA041o8paAjEMn6qBe38f8fKYw",
    authDomain: "israfilxshop1.firebaseapp.com",
    projectId: "israfilxshop1",
    storageBucket: "israfilxshop1.firebasestorage.app",
    messagingSenderId: "872777644024",
    appId: "1:872777644024:web:0ae65417ece9abd343480d"
  }
}));

app.get("/api/health", (_req, res) => res.json({ success: true, service: "Israfilxglory", verificationEndpoint: true }));

app.post("/api/verify-turnstile", async (req, res) => {
  const { turnstileToken } = req.body || {};
  if (!(await verifyTurnstile(turnstileToken, req.ip))) return fail(res, 403, "Verification failed. Please try the checkbox again.");
  res.json({ success: true });
});

async function sendTelegramNotification(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.warn("Telegram notifications skipped: TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is missing.");
    return false;
  }
  try {
    const response = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ok !== true) {
      console.error("Telegram notification failed:", result.description || response.status);
      return false;
    }
    return true;
  } catch (error) {
    console.error("Telegram notification error:", error.message);
    return false;
  }
}
app.post("/api/session", async (req, res) => {
  if (!requireDb(res)) return;
  const { idToken } = req.body || {};
  try {
    const decoded = await admin.auth().verifyIdToken(idToken || "");
    const ref = db.collection("users").doc(decoded.uid);
    const counterRef = db.collection("app").doc("counters");
    let isNewAccount = false;
    let accountNotice = null;
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      const counterSnap = await tx.get(counterRef);
      const old = snap.data() || {};
      isNewAccount = !snap.exists;
      let supportId = old.supportId;
      let currentCounter = Number(counterSnap.data()?.supportId) || 0;
      if (!counterSnap.exists) {
        const existingUsers = await tx.get(db.collection("users"));
        for (const userDoc of existingUsers.docs) {
          const existingId = Number(userDoc.data().supportId);
          if (Number.isSafeInteger(existingId) && existingId > currentCounter) currentCounter = existingId;
        }
      }
      if (!/^\d+$/.test(String(supportId || ""))) {
        const nextId = currentCounter + 1;
        supportId = String(nextId);
        tx.set(counterRef, { supportId: nextId }, { merge: true });
      }
      tx.set(ref, {
        uid: decoded.uid, email: decoded.email || "", displayName: decoded.name || "",
        photoURL: decoded.picture || "", supportId,
        credits: Number.isFinite(old.credits) ? old.credits : 0,
        createdAt: old.createdAt || admin.firestore.FieldValue.serverTimestamp(),
        lastLoginAt: admin.firestore.FieldValue.serverTimestamp()
      }, { merge: true });
      accountNotice = { displayName: decoded.name || "নাম দেওয়া নেই", supportId, signInProvider: decoded.firebase?.sign_in_provider || "unknown" };
    });
    if (isNewAccount && accountNotice) {
      const name = String(accountNotice.displayName).replace(/[<>]/g, "").slice(0, 100);
      await sendTelegramNotification(
        "🆕 নতুন অ্যাকাউন্ট তৈরি হয়েছে\n\n👤 নাম: " + name +
        "\n🆔 Support ID: " + accountNotice.supportId +
        "\n🌐 ওয়েবসাইট: Israfilxglory\n🔐 লগইন: " + (accountNotice.signInProvider === "google.com" ? "Google" : "Email/Password")
      );
    }
    res.json({ success: true });
  } catch { fail(res, 401, "Google sign-in could not be verified."); }
});
app.get("/api/me", userAuth, async (req, res) => {
  const snap = await db.collection("users").doc(req.user.uid).get();
  res.json({ success: true, user: snap.data() || null });
});
app.get("/api/settings", async (_req, res) => {
  let s = {};
  if (db) {
    const snap = await settingsRef().get();
    s = snap.data() || {};
  }
  res.json({ success: true, settings: {
    siteName: s.siteName || process.env.APP_NAME || "Israfilxglory",
    logoDataUrl: s.logoDataUrl || "", accent: s.accent || "#ef233c",
    supportWhatsApp: s.supportWhatsApp || "", whatsappMessageTemplate: s.whatsappMessageTemplate || "", supportTelegram: s.supportTelegram || "",
    facebook: s.facebook || "", tiktok: s.tiktok || "", youtube: s.youtube || "",
    creditPriceBdt: Number(s.creditPriceBdt) || 0, bkashNumber: s.bkashNumber || "", nagadNumber: s.nagadNumber || "",
    language: s.language || "en"
  }});
});
app.post("/api/admin/login", async (req, res) => {
  const { password } = req.body || {};
  if (!process.env.ADMIN_PASSWORD || !process.env.ADMIN_SESSION_SECRET || !safeEqual(password || "", process.env.ADMIN_PASSWORD))
    return fail(res, 401, "Incorrect admin password.");
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + 8 * 60 * 60 * 1000 })).toString("base64url");
  res.cookie("admin_session", payload + "." + sign(payload), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", maxAge: 8 * 60 * 60 * 1000 });
  res.json({ success: true });
});
app.post("/api/admin/logout", (_req, res) => { res.clearCookie("admin_session"); res.json({ success: true }); });
app.get("/api/announcements", userAuth, async (_req, res) => {
  if (!requireDb(res)) return;
  const snap = await db.collection("announcements").where("active", "==", true).limit(50).get();
  const items = snap.docs.map(d => { const v=d.data(); return { id:d.id, title:v.title, body:v.body, type:v.type || "info", createdAt:v.createdAt?.toDate?.().toISOString() || null }; }).sort((a,b)=>(b.createdAt||"").localeCompare(a.createdAt||""));
  res.json({ success:true, announcements:items });
});
app.get("/api/admin/announcements", adminAuth, async (_req, res) => {
  if (!requireDb(res)) return;
  const snap = await db.collection("announcements").limit(100).get();
  const items = snap.docs.map(d => { const v=d.data(); return { id:d.id, title:v.title, body:v.body, type:v.type || "info", active:v.active !== false, createdAt:v.createdAt?.toDate?.().toISOString() || null }; }).sort((a,b)=>(b.createdAt||"").localeCompare(a.createdAt||""));
  res.json({ success:true, announcements:items });
});
app.post("/api/admin/announcements", adminAuth, async (req, res) => {
  if (!requireDb(res)) return;
  const title=String(req.body?.title || "").trim(), body=String(req.body?.body || "").trim();
  const type=["info","warning","success"].includes(req.body?.type) ? req.body.type : "info";
  if (!title || title.length>100) return fail(res,400,"Title is required (maximum 100 characters).");
  if (!body || body.length>2000) return fail(res,400,"Message is required (maximum 2000 characters).");
  const ref=db.collection("announcements").doc();
  await ref.set({title,body,type,active:true,createdAt:admin.firestore.FieldValue.serverTimestamp()});
  await sendTelegramNotification(
    "📢 নতুন Admin Notice প্রকাশিত হয়েছে\n\n📝 শিরোনাম: " + title +
    "\n📌 ধরন: " + (type === "warning" ? "গুরুত্বপূর্ণ" : type === "success" ? "সার্ভিস আপডেট" : "সাধারণ") +
    "\n\n" + body +
    "\n\n🌐 ওয়েবসাইট: Israfilxglory"
  );
  res.json({success:true,id:ref.id});
});
app.delete("/api/admin/announcements/:id", adminAuth, async (req, res) => {
  if (!requireDb(res)) return;
  const id=String(req.params.id || "");
  if (!/^[A-Za-z0-9_-]{10,100}$/.test(id)) return fail(res,400,"Invalid notification ID.");
  const deleted = await db.collection("announcements").doc(id).get();
  await db.collection("announcements").doc(id).delete();
  if (deleted.exists) {
    const notice = deleted.data() || {};
    await sendTelegramNotification(
      "🗑️ Admin Notice মুছে ফেলা হয়েছে\n\n📝 শিরোনাম: " + String(notice.title || "N/A").slice(0,100) +
      "\n🌐 ওয়েবসাইট: Israfilxglory"
    );
  }
  res.json({success:true});
});
app.get("/api/admin/overview", adminAuth, async (_req, res) => {
  if (!requireDb(res)) return;
  const [users, txs, runs] = await Promise.all([
    db.collection("users").get(), db.collection("transactions").get(), db.collection("botRuns").get()
  ]);
  const totalCredits = users.docs.reduce((n, d) => n + (Number(d.data().credits) || 0), 0);
  res.json({ success: true, users: users.size, transactions: txs.size, botRuns: runs.size, totalCredits });
});
app.get("/api/admin/users", adminAuth, async (_req, res) => {
  if (!requireDb(res)) return;
  const snap = await db.collection("users").orderBy("lastLoginAt", "desc").limit(200).get();
  res.json({ success: true, users: snap.docs.map(d => d.data()) });
});
app.post("/api/admin/settings", adminAuth, async (req, res) => {
  if (!requireDb(res)) return;
  const allowed = ["siteName", "accent", "supportWhatsApp", "whatsappMessageTemplate", "supportTelegram", "facebook", "tiktok", "youtube", "bkashNumber", "nagadNumber"];
  const data = {};
  for (const key of allowed) if (typeof req.body?.[key] === "string") data[key] = req.body[key].slice(0, 500);
  if (Number.isFinite(Number(req.body?.creditPriceBdt)) && Number(req.body.creditPriceBdt) >= 0 && Number(req.body.creditPriceBdt) <= 100000) data.creditPriceBdt = Number(req.body.creditPriceBdt);
  if (typeof req.body?.logoDataUrl === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(req.body.logoDataUrl) && req.body.logoDataUrl.length <= 500000) data.logoDataUrl = req.body.logoDataUrl;
  await settingsRef().set(data, { merge: true });
  res.json({ success: true });
});
app.get("/api/admin/coupons", adminAuth, async (_req, res) => {
  if (!requireDb(res)) return;
  const snap = await db.collection("coupons").orderBy("createdAt", "desc").limit(100).get();
  const coupons = snap.docs.map(d => { const v=d.data(); return { code:d.id, credits:v.credits, usesLeft:v.usesLeft, expiresAtText:v.expiresAt?.toDate?.().toLocaleString("en-GB",{timeZone:"Asia/Dhaka"}) || "No expiry" }; });
  res.json({ success:true, coupons });
});
app.post("/api/admin/coupons", adminAuth, async (req, res) => {
  if (!requireDb(res)) return;
  const credits=Number(req.body?.credits), expiryDays=Number(req.body?.expiryDays), maxUses=Number(req.body?.maxUses);
  if (!Number.isInteger(credits)||credits<1||credits>100000) return fail(res,400,"Credits must be between 1 and 100000.");
  if (!Number.isInteger(expiryDays)||expiryDays<1||expiryDays>3650) return fail(res,400,"Expiry must be between 1 and 3650 days.");
  if (!Number.isInteger(maxUses)||maxUses<1||maxUses>10000) return fail(res,400,"Maximum uses must be between 1 and 10000.");
  const code="ISX-"+crypto.randomBytes(6).toString("hex").toUpperCase();
  const expiresAt=admin.firestore.Timestamp.fromDate(new Date(Date.now()+expiryDays*86400000));
  await db.collection("coupons").doc(code).create({credits,usesLeft:maxUses,maxUses,active:true,expiresAt,createdAt:admin.firestore.FieldValue.serverTimestamp()});
  res.json({success:true,code,credits,usesLeft:maxUses,expiresAt:expiresAt.toDate().toISOString()});
});
app.post("/api/admin/credits", adminAuth, async (req, res) => {
  if (!requireDb(res)) return;
  const { uid, amount, note = "Admin credit adjustment" } = req.body || {};
  const n = Number(amount);
  if (!uid || !Number.isInteger(n) || n < 1 || n > 100000) return fail(res, 400, "Enter a valid user ID and positive credit amount.");
  const ref = db.collection("users").doc(uid);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error("User not found.");
    tx.update(ref, { credits: admin.firestore.FieldValue.increment(n) });
    tx.set(db.collection("transactions").doc(), { uid, amount: n, type: "admin_credit", note: String(note).slice(0, 200), createdAt: admin.firestore.FieldValue.serverTimestamp() });
  }).catch(e => { throw e; });
  res.json({ success: true });
});
app.post("/api/payment-orders", userAuth, async (req, res) => {
  if (!requireDb(res)) return;
  const method = String(req.body?.method || "").toLowerCase();
  const txid = String(req.body?.transactionId || "").trim().toUpperCase();
  const credits = Number(req.body?.credits);
  if (!["bkash", "nagad"].includes(method)) return fail(res, 400, "Choose bKash or Nagad.");
  if (!/^[A-Z0-9-]{6,40}$/.test(txid)) return fail(res, 400, "Enter a valid transaction ID.");
  if (!Number.isInteger(credits) || credits < 1 || credits > 50000) return fail(res, 400, "Enter credits between 1 and 50000.");
  const settingsSnap = await settingsRef().get();
  const settings = settingsSnap.data() || {};
  const price = Number(settings.creditPriceBdt) || 0;
  const accountNumber = String(method === "bkash" ? settings.bkashNumber || "" : settings.nagadNumber || "").trim();
  if (!(price > 0) || !accountNumber) return fail(res, 503, "Credit purchase is not configured yet. Please contact the admin.");
  const amountBdt = Math.round(price * credits * 100) / 100;
  const orderRef = db.collection("paymentOrders").doc();
  const txKey = crypto.createHash("sha256").update(method + ":" + txid).digest("hex");
  const txRef = db.collection("paymentTransactionIds").doc(txKey);
  try {
    await db.runTransaction(async tx => {
      const existing = await tx.get(txRef);
      if (existing.exists) throw new Error("This transaction ID has already been submitted.");
      const userSnap = await tx.get(db.collection("users").doc(req.user.uid));
      const user = userSnap.data() || {};
      tx.create(orderRef, { uid: req.user.uid, displayName: user.displayName || req.user.name || "User", supportId: user.supportId || "", method, transactionId: txid, credits, amountBdt, accountNumber, status: "pending", createdAt: admin.firestore.FieldValue.serverTimestamp() });
      tx.create(txRef, { orderId: orderRef.id, uid: req.user.uid, createdAt: admin.firestore.FieldValue.serverTimestamp() });
    });
    res.json({ success: true, orderId: orderRef.id, amountBdt, status: "pending" });
  } catch (e) { fail(res, 400, e.message || "Could not submit payment."); }
});
app.get("/api/admin/payment-orders", adminAuth, async (_req, res) => {
  if (!requireDb(res)) return;
  const snap = await db.collection("paymentOrders").orderBy("createdAt", "desc").limit(100).get();
  res.json({ success: true, orders: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
});
app.post("/api/admin/payment-orders/:id/approve", adminAuth, async (req, res) => {
  if (!requireDb(res)) return;
  const orderRef = db.collection("paymentOrders").doc(req.params.id);
  try {
    await db.runTransaction(async tx => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) throw new Error("Payment order not found.");
      const order = orderSnap.data();
      if (order.status !== "pending") throw new Error("This order has already been processed.");
      const userRef = db.collection("users").doc(order.uid);
      const userSnap = await tx.get(userRef);
      if (!userSnap.exists) throw new Error("User account not found.");
      tx.update(userRef, { credits: admin.firestore.FieldValue.increment(order.credits) });
      tx.update(orderRef, { status: "approved", reviewedAt: admin.firestore.FieldValue.serverTimestamp() });
      tx.set(db.collection("transactions").doc(), { uid: order.uid, amount: order.credits, type: "credit_purchase", paymentMethod: order.method, transactionId: order.transactionId, amountBdt: order.amountBdt, createdAt: admin.firestore.FieldValue.serverTimestamp() });
    });
    res.json({ success: true });
  } catch (e) { fail(res, 400, e.message || "Could not approve payment."); }
});
app.post("/api/admin/payment-orders/:id/reject", adminAuth, async (req, res) => {
  if (!requireDb(res)) return;
  const ref = db.collection("paymentOrders").doc(req.params.id);
  try {
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("Payment order not found.");
      if (snap.data().status !== "pending") throw new Error("This order has already been processed.");
      tx.update(ref, { status: "rejected", reviewedAt: admin.firestore.FieldValue.serverTimestamp() });
    });
    res.json({ success: true });
  } catch (e) { fail(res, 400, e.message || "Could not reject payment."); }
});
app.post("/api/redeem", userAuth, async (req, res) => {
  if (!requireDb(res)) return;
  const code = String(req.body?.code || "").trim().toUpperCase();
  if (!code || code.length > 80) return fail(res, 400, "Enter a valid credit code.");
  const codeRef = db.collection("coupons").doc(code);
  const userRef = db.collection("users").doc(req.user.uid);
  try {
    await db.runTransaction(async tx => {
      const c = await tx.get(codeRef); const u = await tx.get(userRef);
      if (!c.exists || c.data().active !== true || (c.data().usesLeft ?? 1) < 1) throw new Error("Invalid or expired code.");
      const expiresAt=c.data().expiresAt;
      if (expiresAt && typeof expiresAt.toMillis==="function" && expiresAt.toMillis() <= Date.now()) throw new Error("This credit code has expired.");
      const amount = Number(c.data().credits);
      if (!Number.isInteger(amount) || amount < 1) throw new Error("Invalid credit code.");
      tx.update(userRef, { credits: admin.firestore.FieldValue.increment(amount) });
      tx.update(codeRef, { usesLeft: admin.firestore.FieldValue.increment(-1) });
      tx.set(db.collection("transactions").doc(), { uid: req.user.uid, amount, type: "redeem", code, createdAt: admin.firestore.FieldValue.serverTimestamp() });
    });
    res.json({ success: true });
  } catch (e) { fail(res, 400, e.message || "Could not redeem code."); }
});
app.post("/api/bot/run", userAuth, async (req, res) => {
  if (!requireDb(res)) return;
  if (!process.env.BOT_API_URL || !process.env.BOT_API_KEY || !process.env.BOT_MASTER_KEY) return fail(res, 503, "Bot service is not configured yet. Add BOT_API_URL, BOT_API_KEY and BOT_MASTER_KEY in Render.");
  const uid = req.user.uid; const userRef = db.collection("users").doc(uid);
  const runRef = db.collection("botRuns").doc();
  let charged = false;
  try {
    const payload = req.body?.payload || {};
    const regionMap = { "bd": "bd", "me": "me" };
    const region = regionMap[String(payload.region || "")];
    const clanId = String(payload.clanId || payload.clan_id || "").trim();
    if (!region) throw new Error("Please select a supported region.");
    if (!/^\d{3,30}$/.test(clanId)) throw new Error("Enter a valid Clan ID (numbers only).");
    await db.runTransaction(async tx => {
      const snap = await tx.get(userRef);
      if (!snap.exists || (Number(snap.data().credits) || 0) < 1) throw new Error("Not enough credits. One credit is required.");
      tx.update(userRef, { credits: admin.firestore.FieldValue.increment(-1) });
      tx.set(runRef, { uid, status: "queued", cost: 1, region, clanId, createdAt: admin.firestore.FieldValue.serverTimestamp() });
      tx.set(db.collection("transactions").doc(), { uid, amount: -1, type: "bot_run", runId: runRef.id, createdAt: admin.firestore.FieldValue.serverTimestamp() });
    });
    charged = true;
    const endpoint = new URL(process.env.BOT_API_URL);
    endpoint.searchParams.set("api_key", process.env.BOT_API_KEY);
    const apiRes = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": process.env.BOT_MASTER_KEY },
      body: JSON.stringify({ region, clan_id: clanId })
    });
    const data = await apiRes.json().catch(() => ({}));
    if (!apiRes.ok || data.success === false) throw new Error(data.error || data.message || "FFGlory rejected the launch request.");
    await runRef.update({ status: "started", external: data, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    const userSnap = await userRef.get();
    const userData = userSnap.data() || {};
    const safeName = String(userData.displayName || req.user.name || "নাম দেওয়া নেই").replace(/[<>]/g, "").slice(0, 100);
    await sendTelegramNotification(
      "🚀 নতুন Bot Launch হয়েছে\n\n👤 ইউজারের নাম: " + safeName +
      "\n🆔 Support ID: " + (userData.supportId || "N/A") +
      "\n🌍 Region: " + (region === "bd" ? "Bangladesh (BD)" : "Middle East (ME)") +
      "\n🏷️ Clan ID: " + clanId +
      "\n📋 Run ID: " + runRef.id +
      "\n📌 Status: সফলভাবে API-তে পাঠানো হয়েছে"
    );
    res.json({ success: true, runId: runRef.id, result: data });
  } catch (e) {
    if (charged) {
      await db.runTransaction(async tx => {
        tx.update(userRef, { credits: admin.firestore.FieldValue.increment(1) });
        tx.update(runRef, { status: "failed", error: String(e.message).slice(0, 300), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        tx.set(db.collection("transactions").doc(), { uid, amount: 1, type: "bot_refund", runId: runRef.id, createdAt: admin.firestore.FieldValue.serverTimestamp() });
      }).catch(() => {});
    }
    fail(res, 400, e.message || "Bot could not start.");
  }
});
app.get("/api/bot/runs/:runId", userAuth, async (req, res) => {
  if (!requireDb(res)) return;
  const runId=String(req.params.runId||"");
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(runId)) return fail(res,400,"Invalid run ID.");
  const snap=await db.collection("botRuns").doc(runId).get();
  if (!snap.exists || snap.data().uid !== req.user.uid) return fail(res,404,"Bot run not found.");
  const run=snap.data();
  res.json({success:true,run:{runId,status:run.status,region:run.region,clanId:run.clanId,result:run.external||null,error:run.error||null,createdAt:run.createdAt?.toDate?.().toISOString()||null,updatedAt:run.updatedAt?.toDate?.().toISOString()||null}});
});
app.use("/api", (req, res) => fail(res, 404, "API endpoint not found: " + req.method + " " + req.path));
app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
const port = Number(process.env.PORT || 10000);
app.listen(port, () => console.log("IsrafilX panel listening on " + port));
