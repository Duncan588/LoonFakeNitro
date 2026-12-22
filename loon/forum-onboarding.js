(function () {
/* Discord Translate 1.25 RC3. HTTP display text only. Keep credentials and form answers out of translation requests. */
var ARG_ORDER = [
  "enabled", "probe", "debug", "target_lang", "engine", "provider",
  "api_key", "model", "custom_base_url",
  "cache_on", "maxmsgs", "maxcalls", "first_batch", "bilingual", "custom_prompt", "concurrency"
];

function bool(v, dflt) {
  if (v === true || v === false) return v;
  if (v === "true") return true;
  if (v === "false") return false;
  return dflt;
}
function num(v, dflt) {
  var n = parseInt(v, 10);
  return isNaN(n) ? dflt : n;
}
function str(v, dflt) {
  return (v === null || v === undefined) ? dflt : String(v);
}
function cleanArgValue(v) {
  if (typeof v === "string" && /^\{\{\{[^}]*\}\}\}$/.test(v.trim())) return "";
  return v;
}

/* ---------- 跨平台兼容层(Loon / Shadowrocket / Surge 通用) ---------- */
/* Loon:  argument=[{enabled},{probe},...]  -> $argument 已是具名对象
   Shadowrocket / Surge: argument="{\"enabled\":true,...}" -> $argument 是 JSON 字符串
   位置数组(部分版本) -> 按 ARG_ORDER 映射。这里统一成具名对象。 */
function parseArgString(s) {
  var o = {}, parts = String(s).split("&");
  for (var i = 0; i < parts.length; i++) {
    var p = parts[i];
    if (!p) continue;
    var eq = p.indexOf("=");
    if (eq < 0) continue;
    var k = p.slice(0, eq), v = p.slice(eq + 1);
    try { k = decodeURIComponent(k); } catch (e) { }
    try { v = decodeURIComponent(v); } catch (e) { }
    /* 只转换布尔;数字一律保持字符串 —— 18 位雪花 ID 转 Number 会丢精度 */
    if (v === "true") v = true; else if (v === "false") v = false;
    o[k] = v;
  }
  return o;
}
var __ARG = (typeof $argument === "undefined") ? null : $argument;
if (typeof __ARG === "string") {
  var __s = __ARG.replace(/^\s+|\s+$/g, "");
  if (__s.charAt(0) === "{" || __s.charAt(0) === "[") {
    try { __ARG = JSON.parse(__s); } catch (e) { __ARG = null; }
  } else if (__s.indexOf("=") !== -1) {
    /* Shadowrocket 文档格式: argument=enabled=true&target_lang=zh-CN&... */
    __ARG = parseArgString(__s);
  } else { __ARG = null; }
}
if (Array.isArray(__ARG)) {
  var __pos = {};
  for (var __i = 0; __i < ARG_ORDER.length; __i++) { __pos[ARG_ORDER[__i]] = __ARG[__i]; }
  __ARG = __pos;
}
if (__ARG && typeof __ARG !== "object") __ARG = null;
if (__ARG && typeof __ARG === "object") {
  for (var __ak in __ARG) {
    if (Object.prototype.hasOwnProperty.call(__ARG, __ak)) __ARG[__ak] = cleanArgValue(__ARG[__ak]);
  }
}

function bodyText(b) {
  if (b === null || b === undefined) return null;
  if (typeof b === "string") return b;
  try {
    if (b && typeof b.length === "number" && typeof b.byteLength === "number" && typeof b.charCodeAt !== "function") {
      var s = "";
      for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i] & 0xff);
      try { return decodeURIComponent(escape(s)); } catch (e2) { return s; }
    }
    if (b && typeof b.byteLength === "number" && b.length === undefined) return bodyText(new Uint8Array(b));
  } catch (e3) { }
  try { return String(b); } catch (e4) { return null; }
}

var CFG = {};
for (var ai = 0; ai < ARG_ORDER.length; ai++) {
  var k = ARG_ORDER[ai];
  CFG[k] = __ARG ? __ARG[k] : null;
}
var DEBUG = bool(CFG.debug, false);
var PROBE = bool(CFG.probe, false);

function probeLog(stage, detail) {
  if (!PROBE) return;
  try { console.log("[Translate] " + stage + " " + detail); } catch (e) { }
}
function log(stage, detail) {
  if (!DEBUG) return;
  try { console.log({ plugin: "Translate", stage: stage, detail: detail }); } catch (e) { }
}

var DONE_CALLED = false;
function doneOnce(arg) {
  if (DONE_CALLED) return;
  DONE_CALLED = true;
  try { $done(arg); } catch (e) { }
}

var BILINGUAL = bool(CFG.bilingual, true);
var CACHE_ON = bool(CFG.cache_on, true);
/* Discord 单条 content 上限 2000, 双语要拼 原文+换行+译文, 超长就只给译文(否则消息发不出去) */
var BILINGUAL_MAX = 1900;

/* 判断文本是否已是目标语言(不再送翻) —— 只有目标语言本身才跳过, 其他的(包括日文当目标是中文)送翻 */

var _KANA = /[\u3040-\u30FF]/;
var _HANGUL = /[\uAC00-\uD7AF\u1100-\u11FF]/;
function isTargetLang(s, tl) {
  if (!s) return false;
  var han = (s.match(/[\u4E00-\u9FFF\u3400-\u4DBF]/g) || []).length;


  if (tl === "zh-CN" || tl === "zh-TW" || tl === "zh") {
    if (_KANA.test(s) || _HANGUL.test(s)) return false;
    if (han < 3) return han > 0 && !/[a-zA-Z]/.test(s);
    // 中英混排(长英文部分)仍送翻, 由分段逻辑保护/翻译各自的段
    var words = (s.match(/[A-Za-z]{2,}/g) || []).length;
    return words < 6;
  }
  if (tl === "ja") return _KANA.test(s);
  if (tl === "ko") return _HANGUL.test(s);
  return false;  // 其他目标语言不启用本盾
}

/* ---------- 分段 ---------- */
function protect_placeholders(text) {
  var patterns = [
    /```[\s\S]*?```/g,
    /`[^`\n]+`/g,
    /<a?:[a-zA-Z0-9_]+:\d+>/g,
    /<@[!&]?\d+>/g,
    /<#\d+>/g,
    /<t:\d+(?::[a-zA-Z])?>/g,
    /@url:/g,
    /* 字符类里 ')' 与 ']' 都要转义, 且 ']' 必须写在最后收尾。
       v1.20 前写成 [^\s<>"\)]]+ —— 第一个 ] 就闭合了字符类, 尾部的 ] 变成字面量要求,
       结果 URL 一条都匹配不到 → URL 混进译文被引擎改写, 「@url: 之后的原文」露出来。 */
    /https?:\/\/[^\s<>"')\]]+/gi,
  ];
  var segs = [{ prot: false, text: text }];
  patterns.forEach(function (re) {
    var out = [];
    segs.forEach(function (s) {
      if (s.prot) { out.push(s); return; }
      var last = 0, m;
      re.lastIndex = 0;
      while ((m = re.exec(s.text)) !== null) {
        if (m.index > last) out.push({ prot: false, text: s.text.slice(last, m.index) });
        out.push({ prot: true, text: m[0] });
        last = m.index + m[0].length;
        if (m[0].length === 0) re.lastIndex++;
      }
      if (last < s.text.length) out.push({ prot: false, text: s.text.slice(last) });
    });
    segs = out;
  });
  var merged = [];
  segs.forEach(function (s) {
    if (s.text === "") return;
    var p = merged[merged.length - 1];
    if (p && p.prot === s.prot) p.text += s.text;
    else merged.push({ prot: s.prot, text: s.text });
  });
  return merged;
}

function restore_placeholders(segs, translatedList) {
  var out = "", ti = 0;
  segs.forEach(function (s) {
    if (s.prot) out += s.text;
    else {
      var t = translatedList[ti++];
      if (t && t.length) {
        /* 引擎返回的译文被 trim 过, 但自由段两端的空格是要保留的:
           没有它 "look at <@123>" 会拼成 "look at<@123>" —— 词和 @提及/URL 粘连。 */
        var lead = s.text.match(/^\s+/), tail = s.text.match(/\s+$/);
        out += (lead ? lead[0] : "") + t.replace(/^\s+|\s+$/g, "") + (tail ? tail[0] : "");
      } else out += s.text;
    }
  });
  return out;
}

/* 双语: 原文+换行+译文。译文与原文相同(本来就是目标语言)或超长时只给译文 */
function applyBilingual(original, translated) {
  if (!BILINGUAL) return translated;
  if (!translated || translated === original) return translated;
  if (original.length + translated.length + 1 > BILINGUAL_MAX) return translated;
  return original + "\n" + translated;
}

/* ---------- 翻译调用 ---------- */
var DEFAULT_PROMPT = "准确保留原意和语气，不增不减、不擅自发挥，避免直译，用目标语言最自然、口语化、接地气的表达快速翻译，只输出译文。";
function buildAIPrompt(targetLang, customPrompt) {
  var style = customPrompt && customPrompt.length ? customPrompt : DEFAULT_PROMPT;
  return "你是 Discord 聊天翻译器。检测源语言, 翻译成 " + targetLang + "。" + style +
    "\n如果原文包含 @@SEG@@ 分隔符, 请按相同顺序、相同数量分割译文, 保留 @@SEG@@ 原样。" +
    "\n只输出译文, 不要解释、不要引号。" +
    "\n如果原文已经是目标语言, 原样输出。";
}

function lanDirect(url) {
  var mh = url.match(/^https?:\/\/([^\/:]+)/i);
  return !!(mh && /^(localhost$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(mh[1]));
}
function providerBase(provider, customBase) {
  if (provider === "openrouter") return "https://openrouter.ai/api";
  if (provider === "自定义端点") return customBase;
  return "https://api.openai.com";
}


function fetchAIModel(cfg, callback) {
  var url = cfg.base.replace(/\/+$/, "") + "/v1/models";
  var opts = { url: url, headers: { "Authorization": "Bearer " + cfg.apiKey, "Accept": "application/json" }, timeout: 10000 };
  if (lanDirect(url)) { opts.node = "DIRECT"; opts.policy = "DIRECT"; }
  $httpClient.get(opts, function (err, resp, data) {
    if (err) { callback(null, "MODELS ERR " + String(err).slice(0, 120)); return; }
    try {
      var out = JSON.parse(data);
      if (out.error && out.error.message) { callback(null, "MODELS " + String(out.error.message).slice(0, 140)); return; }
      var ids = (out.data || []).map(function (x) { return x.id; });
      if (!ids || !ids.length) { callback(null, "MODELS EMPTY"); return; }
      try { probeLog("模型", String(ids.length) + " 个可用: " + ids.slice(0, 12).join(", ")); } catch (le) { }
      var prefer = ids.filter(function (id) {
        return /gpt-4o-mini|gpt-4\.1-mini|gemini|flash|mini|claude/i.test(id);
      });
      var model = prefer.length ? prefer[0] : ids[0];
      callback(model, null);
    } catch (e) { callback(null, "MODELS PARSE head=" + String(data || "").slice(0, 120)); }
  });
}

function translateAI(text, targetLang, cfg, done) {
  var finish = function () {
    var headers = { "Content-Type": "application/json", "Authorization": "Bearer " + cfg.apiKey };
    if (cfg.provider === "openrouter") headers["HTTP-Referer"] = "https://github.com/Duncan588/LoonFakeNitro";
    var payload = {
      model: cfg.model,
      messages: [
        { role: "system", content: buildAIPrompt(targetLang, cfg.customPrompt) },
        { role: "user", content: text }
      ],
      temperature: 0,
      max_tokens: 2000,
      reasoning_effort: "minimal"
    };
    var url = cfg.base.replace(/\/+$/, "") + "/v1/chat/completions";
    var opts = { url: url, headers: headers, body: JSON.stringify(payload), timeout: 20000 };
    if (lanDirect(url)) { opts.node = "DIRECT"; opts.policy = "DIRECT"; }
    $httpClient.post(opts, function (err, resp, data) {
      if (err) { done(null, "AI ERR " + String(err).slice(0, 120)); return; }
      try {
        var out = JSON.parse(data);
        var c = out.choices && out.choices[0] && out.choices[0].message &&
                out.choices[0].message.content;
        if (typeof c === "string" && c.trim()) done(c.trim(), null);
        else {
          var msg = out.error && out.error.message ? out.error.message : (out.message || "");
          done(null, "AI BAD st=" + (resp && resp.status) + (msg ? " " + String(msg).slice(0, 120) : ""));
        }
      } catch (e) { done(null, "AI PARSE " + String(e && e.message || e).slice(0, 80) + " st=" + (resp && resp.status) + " head=" + String(data || "").slice(0, 200)); }
    });
  };
  if (cfg.model) { finish(); return; }
  var cached = null;
  try { cached = $persistentStore.read("TranslateAIModel:" + cfg.provider + ":" + cfg.base); } catch (e) { }
  if (cached) { cfg.model = cached; finish(); return; }
  if (cfg.waiters) { cfg.waiters.push({finish:finish, done:done}); return; }
  cfg.waiters = [{finish:finish, done:done}];
  fetchAIModel(cfg, function (model, er) {
    var waiting = cfg.waiters;
    cfg.waiters = null;
    if (DONE_CALLED) return;
    if (!model) { waiting.forEach(function (w) { w.done(null, er); }); return; }
    cfg.model = model;
    try { $persistentStore.write(model, "TranslateAIModel:" + cfg.provider + ":" + cfg.base); } catch (e) { }
    log("AI model auto", { model: model });
    waiting.forEach(function (w) { w.finish(); });
  });
}

var GG_HOSTS = [
  "https://translate.googleapis.com/translate_a/single?client=gtx",
  "https://clients5.google.com/translate_a/single?client=dict-chrome-ex",
  "https://translate.google.com/translate_a/single?client=gtx"
];
function ggParse(respBody) {
  var out = JSON.parse(respBody);
  var src = out && out[0];
  if (!src) return null;
  var text2 = "";
  for (var i = 0; i < src.length; i++) {
    if (src[i] && src[i][0]) text2 += src[i][0];
  }
  var tr = text2.trim();
  return tr || null;
}
function translateGoogle(text, targetLang, done) {
  var cachedHost = null;
  try { cachedHost = $persistentStore.read("TranslateGGHost"); } catch (e) { }
  var order = [];
  if (cachedHost) {
    for (var h = 0; h < GG_HOSTS.length; h++) if (GG_HOSTS[h].indexOf(cachedHost) !== -1) order.push(GG_HOSTS[h]);
  }
  for (var h2 = 0; h2 < GG_HOSTS.length; h2++) if (order.indexOf(GG_HOSTS[h2]) === -1) order.push(GG_HOSTS[h2]);
  var q = "&sl=auto&tl=" + encodeURIComponent(targetLang) + "&dt=t&q=" + encodeURIComponent(text);
  var idx = 0;
  var tryNext = function () {
    if (DONE_CALLED) return;
    if (idx >= order.length || (forum && idx >= 2)) { probeLog("谷歌", "全部端点失败"); done(null, "GG ALL FAILED"); return; }
    var base = order[idx++];
    var hostTag = base.split("/")[2];
    $httpClient.get({ url: base + q, timeout: 6000 }, function (err, resp, data) {
      if (err) { probeLog("谷歌", hostTag + " 异常, 换下一个"); tryNext(); return; }
      try {
        var tr = ggParse(data);
        if (tr) {
          try { $persistentStore.write(hostTag, "TranslateGGHost"); } catch (e) { }
          done(tr, null);
        } else done(null, "GG EMPTY");
      } catch (pe) {
        probeLog("谷歌", hostTag + " 非JSON st=" + (resp && resp.status));
        tryNext();
      }
    });
  };
  tryNext();
}

/* ---------- 主流程 ---------- */
function cfgBaseInfo() {
  var c = {
    targetLang: str(CFG.target_lang, "zh-CN"),
    engine: str(CFG.engine, "auto"),
    provider: str(CFG.provider, ""),
    apiKey: str(CFG.api_key, ""),
    model: str(CFG.model, ""),
    customPrompt: str(CFG.custom_prompt, ""),
    customBase: str(CFG.custom_base_url, ""),
    cacheOn: bool(CFG.cache_on, true)
  };
  c.base = providerBase(c.provider, c.customBase);
  probeLog("AI 端点", "provider=" + c.provider + " base=" + c.base);
  return c;
}

// Only translate text fields meant for display. Never traverse author, answer or ID fields.
function each(collection, fn) {
  if (collection && typeof collection === "object")
    Object.keys(collection).forEach(function (key) {
      var item = collection[key];
      if (item && typeof item === "object") fn(item, key);
    });
}
function readMap(key) {
  var map = Object.create(null);
  try {
    var saved = JSON.parse($persistentStore.read(key) || "{}");
    Object.keys(saved).forEach(function (k) { map[k] = saved[k]; });
  } catch (e) {}
  return map;
}
function saveMap(key, updates, limit) {
  var map = readMap(key);
  Object.keys(updates).forEach(function (k) { delete map[k]; map[k] = updates[k]; });
  var keys = Object.keys(map);
  for (var i = 0; i < keys.length - limit; i++) delete map[keys[i]];
  try { return $persistentStore.write(JSON.stringify(map), key) !== false; } catch (e) { return false; }
}

var req = typeof $request === "object" && $request || {};
var res = typeof $response === "object" && $response;
var path = (req.url || "").split("?")[0].replace(/^https?:\/\/discord(?:app)?\.com\/api\/v\d+\//i, "");
var guild = (path.match(/^guilds\/(\d+)\//) || [])[1];
var submit = /^guilds\/\d+\/requests\/@me$/.test(path);
var verification = /^guilds\/\d+\/member-verification$/.test(path);
var forum = /^(?:channels\/\d+(?:\/threads\/(?:search|archived\/(?:public|private))|\/users\/@me\/threads\/archived\/private|\/post-data)?|guilds\/\d+\/threads\/active)$/.test(path);
var onboarding = /^guilds\/\d+\/onboarding$/.test(path);
if (!bool(CFG.enabled, true) || !(submit || verification || forum || onboarding)) return doneOnce({});
if (submit ? (req.method !== "PUT" || res) : (!res || (res.status && +res.status !== 200))) return doneOnce({});
var data;
try { data = JSON.parse(bodyText(submit ? req.body : res.body)); } catch (e) { return doneOnce({}); }
if (!data || typeof data !== "object") return doneOnce({});

// The client echoes displayed terms on PUT. Restore only exact, versioned display strings.
// Never persist or translate the applicant's responses.
var termsKey = "TranslateTerms:v125";
var formKey = guild + ":" + data.version;
var edits = [];
function terms(fn) {
  each(data.form_fields, function (field, i) {
    if (field.field_type !== "TERMS") return;
    fn(field, "label", i + ":label");
    fn(field, "description", i + ":description");
    if (Array.isArray(field.values)) field.values.forEach(function (_, j) { fn(field.values, j, i + ":" + j); });
  });
}
if (submit) {
  var saved = readMap(termsKey)[formKey], restored = false;
  if (saved && data.version) terms(function (obj, key, id) {
    var pair = saved[id];
    if (pair && obj[key] === pair[1]) { obj[key] = pair[0]; restored = true; }
  });
  return doneOnce(restored ? {body: JSON.stringify(data)} : {});
}

var cfg = cfgBaseInfo();
var aiMode = cfg.engine !== "google" && !!cfg.apiKey;
var cacheKey = "TranslateForum125:" + cfg.targetLang + ":" + (aiMode ? cfg.provider + ":" + cfg.model : "google");
var cache = CACHE_ON ? readMap(cacheKey) : Object.create(null);
var updates = Object.create(null), byText = Object.create(null), jobs = [];
var titles = Object.create(null), previews = [];
var titleKey = "TranslateTitleRC2:" + cfg.targetLang;
var known = CACHE_ON ? readMap(titleKey) : Object.create(null);
function displayTitle(pair) {
  return pair[1] + (BILINGUAL ? " ｜ " + pair[0] : "");
}
var changed = false;
function add(obj, key, kind, id, onTranslation) {
  if (!obj || typeof obj !== "object") return;
  var text = obj[key];
  if (typeof text !== "string" || !text.trim() || text.length > 4000 || isTargetLang(text, cfg.targetLang)) return;
  function set(tr) {
    if (!tr || tr === text) return;
    if (onTranslation) { onTranslation(tr); changed = true; return; }
    var pair = [text, tr.replace(/[\r\n]+/g, " ")];
    var display = kind === "title" ? displayTitle(pair) :
      kind === "post" && BILINGUAL ? text + "\n" + tr : applyBilingual(text, tr);
    if (kind === "terms") edits.push({obj:obj, key:key, id:id, pair:[text, display]});
    if (kind === "title" && id) titles[id] = pair;
    // Discord's native thread name is limited to 100 characters. Keep the
    // bilingual title in the preview even if the native name needs shortening.
    if (kind === "title" && display.length > 100) display = pair[1].slice(0,100).replace(/[\uD800-\uDBFF]$/, "");
    obj[key] = display;
    changed = true;
  }
  if (typeof cache[text] === "string") return set(cache[text]);
  if (byText[text]) { byText[text].setters.push(set); return; }
  var parts = protect_placeholders(text);
  parts.forEach(function (p) { if (!p.text.trim()) p.prot = true; });
  var free = parts.filter(function (p) { return !p.prot; });
  if (!free.length) return;
  var job = {title:kind === "title", text:text, parts:parts, free:free, setters:[set]};
  byText[text] = job;
  jobs.push(job);
}
function title(th, key) {
  if (!th) return;
  add(th, "name", "title", th.id || key);
  if (th.thread) add(th.thread, "name", "title", th.thread.id || key);
}
function message(m, id) {
  if (!m) return;
  if (m.channel_id) previews.push({id:m.channel_id, msg:m});
  // Translate a single visible preview. Full bodies are handled on opening the post.
  if (typeof m.content !== "string" || !m.content.trim()) return;
  if (typeof cache[m.content] === "string") return add(m, "content", "post");
  var first = m.content.trim().split(/\r?\n/)[0].slice(0, 100).replace(/[\uD800-\uDBFF]$/, "");
  if (!first || /https?:|<[@#:]|`/.test(first)) return;
  if (first === m.content) return add(m, "content", "post");
  add({text:first}, "text", "post", null, function (tr) {
    m.content = tr + "…\n" + m.content;
  });
}
if (verification) {
  if (data.version && (!data.guild_id || String(data.guild_id) === guild)) {
    terms(function (obj, key, id) { add(obj, key, "terms", id); });
  }
  add(data, "description");
} else if (onboarding) {
  each(data.prompts, function (p) {
    add(p, "title");
    each(p.options, function (o) { add(o, "title"); add(o, "description"); });
  });
} else {
  if (data.type === 10 || data.type === 11 || data.type === 12) title(data);
  each(data.threads, function (th, key) { title(th, Array.isArray(data.threads) ? null : key); });
  each(data.threads, function (th, id) {
    message(th.first_message);
  });
  each(data.first_messages, message);
}

var limit = num(CFG.maxmsgs, 30), batch = num(CFG.first_batch, 30);
var budget = forum ? num(__ARG && __ARG.forum_calls, num(CFG.maxcalls, 12)) : num(CFG.maxcalls, 30);
var concurrency = Math.min(16, Math.max(1, num(CFG.concurrency, aiMode ? 4 : 8)));
var running = 0, next = 0, timer, pumping = false;
// Count posts, not fields. A page of 25 titles plus 25 bodies is 25 posts.
var cap = Math.min(limit > 0 ? limit : Infinity, batch > 0 ? batch : Infinity);
if (forum) {
  var headerJobs = jobs.filter(function (j) { return j.title; });
  var bodyJobs = jobs.filter(function (j) { return !j.title; });
  jobs = headerJobs.slice(0, cap).concat(bodyJobs.slice(0, cap));
} else jobs = jobs.slice(0, cap);
function finish() {
  if (DONE_CALLED) return;
  if (timer && typeof clearTimeout === "function") clearTimeout(timer);
  if (edits.length) {
    var pairs = readMap(termsKey)[formKey] || {}, forms = {};
    edits.forEach(function (e) { pairs[e.id] = e.pair; });
    forms[formKey] = pairs;
    if (!saveMap(termsKey, forms, 12) || JSON.stringify(readMap(termsKey)[formKey]) !== JSON.stringify(pairs)) edits.forEach(function (e) { e.obj[e.key] = e.pair[0]; });
  }
  if (CACHE_ON) {
    if (Object.keys(updates).length) saveMap(cacheKey, updates, 600);
    if (Object.keys(titles).length) saveMap(titleKey, titles, 300);
  }
  previews.forEach(function (p) {
    var pair = titles[p.id] || known[p.id];
    if (!pair || typeof p.msg.content !== "string") return;
    var header = displayTitle(pair);
    if (p.msg.content.indexOf(header) !== 0) {
      p.msg.content = header + "\n" + p.msg.content;
      changed = true;
    }
  });
  probeLog("完成", "jobs=" + jobs.length + " translated=" + Object.keys(updates).length);
  doneOnce(changed ? {body:JSON.stringify(data)} : {});
}
function groupRows(list) {
  var packed = [], batch = null;
  list.forEach(function (j) {
    if (j.free.length !== 1 || j.parts.length !== 1 || /[\r\n]/.test(j.text)) {
      packed.push(j);
      return;
    }
    if (!batch || batch.title !== j.title || batch.rows.length >= 9 || batch.size + j.text.length > 750) {
      batch = {rows:[], size:0, title:j.title};
      packed.push(batch);
    }
    batch.rows.push(j);
    batch.size += j.text.length;
  });
  return packed;
}
function startForum() {
  if (DONE_CALLED) return;
  if (forum && !aiMode) jobs = groupRows(jobs);
  pump();
}
function run(job) {
  if (job.rows) {
    budget--;
    var lines = job.rows.map(function (j) { return j.text; });
    translateGoogle(lines.join("\n"), cfg.targetLang, function (tr) {
      if (DONE_CALLED) return;
      var rows = tr ? tr.split(/\r?\n/) : [];
      if (rows.length === lines.length && rows.every(function (v) { return v.trim(); })) {
        job.rows.forEach(function (j, i) {
          updates[j.text] = rows[i].trim();
          j.setters.forEach(function (set) { set(updates[j.text]); });
        });
      } else if (job.title && budget > 0) {
        jobs = jobs.concat(job.rows);
      }
      running--;
      pump();
    });
    return;
  }
  var out = [];
  function complete() {
    if (DONE_CALLED) return;
    if (out.length === job.free.length && out.every(function (s) { return s && s.trim(); })) {
      var result = restore_placeholders(job.parts, out);
      updates[job.text] = result;
      job.setters.forEach(function (set) { set(result); });
    }
    running--;
    pump();
  }
  if (aiMode) {
    budget--;
    translateAI(job.free.map(function (p) { return p.text; }).join("\n\n@@SEG@@\n\n"), cfg.targetLang, cfg, function (tr) {
      if (tr) out = tr.split("@@SEG@@").map(function (s) { return s.trim(); });
      complete();
    });
  } else {
    function step() {
      if (DONE_CALLED) return;
      if (out.length === job.free.length || budget <= 0) return complete();
      budget--;
      translateGoogle(job.free[out.length].text, cfg.targetLang, function (tr) {
        if (!tr) return complete();
        out.push(tr);
        step();
      });
    }
    step();
  }
}
function pump() {
  if (pumping || DONE_CALLED) return;
  pumping = true;
  while (running < concurrency && next < jobs.length && budget > 0) {
    running++;
    run(jobs[next++]);
  }
  pumping = false;
  if (!running) finish();
}
// Some post-data responses carry only first_message. Resolve missing thread names
// with a bounded, same-origin Discord metadata read. Never forward headers to translators.
function resolveMissing() {
  var origin = /^https:\/\/discord\.com\/api\/v(\d+)\/channels\/(\d+)\/post-data(?:\?|$)/.exec(req.url || "");
  var h = req.headers || {}, auth = h.Authorization || h.authorization;
  if (!origin || !auth || !previews.length) return startForum();
  var ids = previews.filter(function (p) {
    return /^\d{15,22}$/.test(p.id) && !known[p.id] && data.threads[p.id] &&
      !data.threads[p.id].name && !data.threads[p.id].thread;
  }).slice(0, Math.min(10, cap));
  var left = ids.length;
  if (!left) return startForum();
  function ready() {
    if (--left || DONE_CALLED) return;
    jobs.sort(function (a,b) { return Number(b.title) - Number(a.title); });
    startForum();
  }
  ids.forEach(function (p) {
    var opts = {url:"https://discord.com/api/v" + origin[1] + "/channels/" + p.id,
      headers:{Authorization:auth}, timeout:1400, "auto-redirect":false};
    try {
      $httpClient.get(opts, function (err, resp, body) {
        if (DONE_CALLED) return;
        try {
          var th = !err && resp && +resp.status === 200 && JSON.parse(body);
          if (th && th.id === p.id && th.parent_id === origin[2] && (th.type === 11 || th.type === 12)) title(th);
        } catch (e) {}
        ready();
      });
    } catch (e) { ready(); }
  });
}
if ((jobs.length || previews.length) && typeof setTimeout === "function") timer = setTimeout(finish, forum ? 2400 : 24000);
resolveMissing();
})();
