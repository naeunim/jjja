// server.js (UTF-8 저장 필수)
const path = require("path");
const fs = require("fs");
const express = require("express");
const session = require("express-session");
const axios = require("axios");
const bcrypt = require("bcrypt");
require("dotenv").config();

const app = express();
app.use(express.json());
app.use(express.static("public"));

app.use(
  session({
    secret: process.env.SESSION_SECRET || "dev-secret",
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, maxAge: 1000 * 60 * 60 * 12 }, // 12시간
  })
);

// 파일 경로
const ROOT = __dirname || ".";
const USERS_FILE = path.join(ROOT, "users.json");
const CONVO_FILE = path.join(ROOT, "conversations.json");

// JSON 헬퍼
function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return fallback;
  }
}
function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf-8");
}

// 유저 / 대화
function loadUsers() {
  return readJSON(USERS_FILE, []);
}
function saveUsers(u) {
  writeJSON(USERS_FILE, u);
}

function loadConvos() {
  return readJSON(CONVO_FILE, {}); // { [username]: [ {ts,prompt,reply} ] }
}
function saveConvos(c) {
  writeJSON(CONVO_FILE, c);
}
function getUserHistory(username, limit = 200) {
  const all = loadConvos();
  const arr = all[username] || [];
  return arr.slice(-limit);
}
function appendTurn(username, turn) {
  const all = loadConvos();
  if (!all[username]) all[username] = [];
  all[username].push(turn);
  if (all[username].length > 500) all[username] = all[username].slice(-500);
  saveConvos(all);
}
function clearHistory(username) {
  const all = loadConvos();
  all[username] = [];
  saveConvos(all);
}

function requireAuth(req, res, next) {
  if (req.session?.user) return next();
  return res.status(401).json({ reply: "⚠️ 로그인 후 이용해 주세요." });
}

// API 응답 UTF-8
app.use((req, res, next) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  next();
});

// ── 인증 ────────────────────────────────────────────────────────────────
app.get("/me", (req, res) => {
  res.json({ user: req.session.user || null });
});

app.post("/auth/register", (req, res) => {
  const { username, password, gender } = req.body || {};
  if (!username || !password)
    return res
      .status(400)
      .json({ ok: false, msg: "아이디/비밀번호를 입력하세요." });

  const users = loadUsers();
  if (users.find((u) => u.username === username))
    return res.status(409).json({ ok: false, msg: "이미 존재하는 아이디입니다." });

  const hash = bcrypt.hashSync(password, 10);
  users.push({
    username,
    hash,
    gender: gender || "unknown",
    createdAt: Date.now(),
  });
  saveUsers(users);
  res.json({ ok: true });
});

app.post("/auth/login", (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password)
    return res
      .status(400)
      .json({ ok: false, msg: "아이디/비밀번호를 입력하세요." });

  const users = loadUsers();
  const user = users.find((u) => u.username === username);
  if (!user || !bcrypt.compareSync(password, user.hash)) {
    return res
      .status(401)
      .json({ ok: false, msg: "아이디 또는 비밀번호가 올바르지 않습니다." });
  }
  req.session.user = { username: user.username, gender: user.gender };
  res.json({ ok: true, user: req.session.user });
});

app.post("/auth/logout", (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

// ── 히스토리 ─────────────────────────────────────────────────────────────
app.get("/history", requireAuth, (req, res) => {
  const hist = getUserHistory(req.session.user.username, 200);
  res.json({ ok: true, history: hist });
});
app.post("/history/clear", requireAuth, (req, res) => {
  clearHistory(req.session.user.username);
  res.json({ ok: true });
});
app.get("/history/export", requireAuth, (req, res) => {
  const username = req.session.user.username;
  const hist = getUserHistory(username, 10000);
  const fname = `jason-history-${username}.json`;
  res.setHeader("Content-Disposition", `attachment; filename="${fname}"`);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify({ username, history: hist }, null, 2));
});

// ── Gemini 호출 유틸 ─────────────────────────────────────────────────────
async function listModelsAll() {
  const urls = [
    "https://generativelanguage.googleapis.com/v1/models",
    "https://generativelanguage.googleapis.com/v1beta/models",
  ];
  const out = [];
  for (const u of urls) {
    try {
      const r = await axios.get(u, {
        params: { key: process.env.GEMINI_API_KEY },
        timeout: 10000,
      });
      if (Array.isArray(r.data?.models)) out.push(...r.data.models);
    } catch (e) {
      console.warn("ListModels error:", e?.response?.data?.error?.message);
    }
  }
  return out;
}
async function pickModelAndEndpoints() {
  const preferred = [
    "models/gemini-2.5-flash",
    "models/gemini-2.0-flash",
    "models/gemini-1.5-flash",
    "models/gemini-pro",
  ];
  const models = await listModelsAll();
  const ok = models
    .filter((m) =>
      (m.supportedGenerationMethods || []).includes("generateContent")
    )
    .map((m) => m.name);
  let name = preferred.find((n) => ok.includes(n)) || ok[0];
  if (!name) throw new Error("generateContent 지원 모델이 없음");
  return {
    name,
    endpoints: [
      `https://generativelanguage.googleapis.com/v1/${name}:generateContent`,
      `https://generativelanguage.googleapis.com/v1beta/${name}:generateContent`,
    ],
  };
}

// ── 챗봇 ────────────────────────────────────────────────────────────────
app.post("/chat", requireAuth, async (req, res) => {
  const userMessage = req.body?.message || "";
  if (!userMessage)
    return res.status(400).json({ reply: "⚠️ 빈 메시지입니다." });

  try {
    const { name, endpoints } = await pickModelAndEndpoints();

    const payload = {
      systemInstruction: {
        parts: [
          {
            text: "너는 따뜻하고 공감력 있는 연애상담 챗봇 제이슨이야. 친구처럼 한국어로 대화해줘. 현실적인 조언도 해줘.",
          },
        ],
      },
      contents: [{ role: "user", parts: [{ text: userMessage }] }],
      generationConfig: { temperature: 0.7, maxOutputTokens: 1024 },
    };

    const extractText = (d) =>
      d?.candidates?.[0]?.content?.parts
        ?.map((p) => p?.text)
        .filter(Boolean)
        .join("\n")
        .trim();

    let reply = "";
    for (const ep of endpoints) {
      try {
        const r = await axios.post(ep, payload, {
          params: { key: process.env.GEMINI_API_KEY },
          headers: { "Content-Type": "application/json" },
          timeout: 20000,
        });
        reply = extractText(r.data);
        if (reply) break;
      } catch (e) {
        continue;
      }
    }

    if (!reply) reply = "답변을 가져오지 못했어요.";

    appendTurn(req.session.user.username, {
      ts: Date.now(),
      prompt: userMessage,
      reply,
    });

    res.json({ reply });
  } catch (e) {
    res
      .status(500)
      .json({ reply: `⚠️ 서버 오류: ${e.message || "알 수 없는 오류"}` });
  }
});

// ── 유튜브 추천 기능 (실제 YouTube Data API v3 사용) ─────────────────────
const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;

// 대화에서 태그/키워드 추출
function extractTagsForYt(text) {
  const table = [
    { tag: "고백", kws: ["고백", "타이밍", "告白"] },
    { tag: "연락", kws: ["연락", "답장", "카톡", "톡", "DM"] },
    { tag: "다툼", kws: ["다툼", "싸움", "사과", "화해", "갈등"] },
    { tag: "장거리", kws: ["장거리", "롱디"] },
    { tag: "질투", kws: ["질투", "비교", "불안"] },
    { tag: "이별", kws: ["이별", "헤어짐", "재회", "정리"] },
    { tag: "데이트", kws: ["데이트", "선물", "기념일"] },
    { tag: "배려", kws: ["배려", "바쁠 때", "공감"] },
  ];
  const found = new Set();
  const lower = text.toLowerCase();
  for (const row of table) {
    for (const k of row.kws) {
      if (lower.includes(k.toLowerCase())) {
        found.add(row.tag);
        break;
      }
    }
  }
  // 아무것도 없으면 기본 키워드
  if (!found.size) { found.add("연락"); found.add("고백"); }
  return [...found];
}

// 태그 → 검색 질의 생성
function buildYtQueries(tags) {
  const map = {
    고백: ["고백 타이밍", "고백 방법"],
    연락: ["답장 심리", "연락 템포", "카톡 대화 팁"],
    다툼: ["커플 다툼 해결", "연애 사과 방법"],
    장거리: ["장거리 연애 팁", "롱디 연락 빈도"],
    질투: ["질투 감정 다루기", "연애 불안 관리"],
    이별: ["헤어진 후 연락", "이별 극복"],
    데이트: ["기념일 선물 추천", "데이트 대화 주제"],
    배려: ["연애 배려 대화법", "공감 대화법"],
  };
  const queries = [];
  for (const t of tags) {
    (map[t] || [t]).forEach(q => queries.push(q));
  }
  // 한국어 가중치용 보정
  return queries.slice(0, 6).map(q => `${q} 연애 상담 팁`);
}

// YouTube API 호출
async function searchYouTube(q, max = 5) {
  const url = "https://www.googleapis.com/youtube/v3/search";
  const params = {
    key: YOUTUBE_API_KEY,
    q,
    part: "snippet",
    type: "video",
    maxResults: max,
    regionCode: "KR",
    relevanceLanguage: "ko",
    safeSearch: "moderate",
  };
  const r = await axios.get(url, { params, timeout: 12000 });
  const items = Array.isArray(r.data?.items) ? r.data.items : [];
  return items
    .map(it => ({
      id: it.id?.videoId,
      title: it.snippet?.title,
      channel: it.snippet?.channelTitle,
      thumb: it.snippet?.thumbnails?.high?.url || it.snippet?.thumbnails?.medium?.url,
    }))
    .filter(v => v.id && v.title);
}

app.get("/recs", requireAuth, async (req, res) => {
  try {
    const username = req.session.user.username;
    const hist = getUserHistory(username, 200);
    const text = hist.map(h => `${h.prompt} ${h.reply}`).join(" ");
    const tags = extractTagsForYt(text);

    // 키가 없으면 정중히 안내
    if (!YOUTUBE_API_KEY) {
      return res.json({
        ok: false,
        items: [],
        msg: "YouTube API 키가 설정되어 있지 않습니다. .env에 YOUTUBE_API_KEY를 추가하세요.",
      });
    }

    const queries = buildYtQueries(tags);
    const seen = new Set();
    const results = [];

    for (const q of queries) {
      const arr = await searchYouTube(q, 5);
      for (const v of arr) {
        if (results.length >= 6) break;
        if (seen.has(v.id)) continue;
        seen.add(v.id);
        results.push({ ...v, reason: q });
      }
      if (results.length >= 6) break;
    }

    // 혹시 결과가 비면, 태그 없이 일반 키워드로 한 번 더 시도
    if (!results.length) {
      const arr = await searchYouTube("연애 상담 대화 팁", 6);
      arr.forEach(v => results.push({ ...v, reason: "일반 추천" }));
    }

    res.json({ ok: true, items: results.slice(0, 6) });
  } catch (e) {
    const msg = e?.response?.data?.error?.message || e.message;
    res.status(500).json({ ok: false, items: [], msg: `추천을 불러오지 못했어요: ${msg}` });
  }
});


// ── 기본 라우트 ─────────────────────────────────────────────────────────
app.get("*", (req, res) => {
  res.sendFile(path.join(ROOT, "public", "index.html"));
});

// ── 서버 실행 ──────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`✅ 내 친구 제이슨 서버 실행: http://localhost:${PORT}`));
