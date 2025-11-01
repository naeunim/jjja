// ====== 뷰 ======
const viewSplash = document.getElementById("view-splash");
const viewLogin  = document.getElementById("view-login");
const viewSignup = document.getElementById("view-signup");
const viewChat   = document.getElementById("view-chat");

function show(view){
  [viewSplash, viewLogin, viewSignup, viewChat].forEach(v=>{
    if(v === view) { v.classList.remove("hidden"); v.style.display="flex"; }
    else { v.classList.add("hidden"); v.style.display="none"; }
  });
}

// 스플래시 유지시간
setTimeout(()=> show(viewLogin), 3600);

// ====== 로그인/회원가입 ======
const loginId = document.getElementById("loginId");
const loginPw = document.getElementById("loginPw");
const loginBtn = document.getElementById("loginBtn");
const toSignupLink = document.getElementById("toSignupLink");
const loginMsg = document.getElementById("loginMsg");

const regId = document.getElementById("regId");
const regPw = document.getElementById("regPw");
const regGender = document.getElementById("regGender");
const regBtn = document.getElementById("regBtn");
const toLoginFromReg = document.getElementById("toLoginFromReg");
const regMsg = document.getElementById("regMsg");
const signupForm = document.getElementById("signupForm");

// 화면 이동
if(toSignupLink){
  toSignupLink.addEventListener("click", (e)=>{ e.preventDefault(); show(viewSignup); });
}
if(toLoginFromReg){
  toLoginFromReg.addEventListener("click", (e)=>{ e.preventDefault(); show(viewLogin); });
}
if(signupForm){
  signupForm.addEventListener("submit", (e)=> e.preventDefault());
}

loginBtn.addEventListener("click", async ()=>{
  loginMsg.textContent = "";
  const username = loginId.value.trim();
  const password = loginPw.value.trim();
  if(!username || !password){ loginMsg.textContent = "아이디/비밀번호를 입력하세요."; return; }
  try{
    const r = await fetch("/auth/login", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({ username, password })
    });
    const d = await r.json();
    if(!r.ok || !d.ok){ loginMsg.textContent = d.msg || "로그인 실패"; return; }
    await onLoggedIn(d.user);
  }catch{ loginMsg.textContent = "네트워크 오류"; }
});

regBtn.addEventListener("click", async ()=>{
  regMsg.textContent = "";
  const username = regId.value.trim();
  const password = regPw.value.trim();
  const gender = regGender.value;
  if(!username || !password){ regMsg.textContent = "아이디/비밀번호를 입력하세요."; return; }
  try{
    const r = await fetch("/auth/register", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({ username, password, gender })
    });
    const d = await r.json();
    if(!r.ok || !d.ok){ regMsg.textContent = d.msg || "회원가입 실패"; return; }
    regMsg.textContent = "";
    show(viewLogin);
    const loginIdEl = document.getElementById("loginId");
    if(loginIdEl) loginIdEl.value = username;
  }catch{ regMsg.textContent = "네트워크 오류"; }
});

// ====== 채팅 ======
const logoutBtn = document.getElementById("logoutBtn");
const chatLog = document.getElementById("chatLog");
const composer = document.getElementById("composer");
const userInput = document.getElementById("userInput");
const sendBtn = document.getElementById("sendBtn");
const chips = document.querySelectorAll(".chip");
const ytRecs = document.getElementById("ytRecs");

function timeLabel(){
  return new Date().toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit"});
}
function bubble(type, text){
  const wrap = document.createElement("div");
  wrap.className = `msg ${type}`;
  const bal = document.createElement("div");
  bal.className = "bubble"; bal.textContent = text;
  const t = document.createElement("div");
  t.className = "time"; t.textContent = timeLabel();
  wrap.appendChild(bal); wrap.appendChild(t);
  chatLog.appendChild(wrap);
  chatLog.scrollTop = chatLog.scrollHeight;
}

// 자동 리사이즈
function autoresize(){
  userInput.style.height = "auto";
  userInput.style.height = Math.min(userInput.scrollHeight, 160) + "px";
}
userInput.addEventListener("input", autoresize); autoresize();

// Enter 전송
userInput.addEventListener("keydown", (e)=>{
  if(e.key==="Enter" && !e.shiftKey){
    e.preventDefault();
    composer.dispatchEvent(new Event("submit",{cancelable:true}));
  }
});

// 추천 질문 세트
const PACKS = [
  ["저녁 메뉴 추천해줘","고백 타이밍 언제가 좋아?","답장 늦을 때 뭐라고 말해?","헤어진 후 연락, 어떻게 해?"],
  ["소개팅 후 톡 언제 보내야 해?","답장 간격 어떻게 맞출까?","사소한 다툼, 어떻게 풀지?","기념일 선물 뭐가 좋을까?"],
  ["상대가 바빠 보일 때 어떻게 배려해?","장거리 연애 팁 알려줘","질투가 날 때 뭐가 현명해?","고민을 말할 타이밍이 있을까?"]
];
let currentPack = 0;
function renderChips(){
  const texts = PACKS[currentPack % PACKS.length];
  chips.forEach((chip, i)=>{ chip.textContent = texts[i]; chip.dataset.pack = String(currentPack); });
}
renderChips();
chips.forEach(chip=>{
  chip.addEventListener("click", ()=>{
    userInput.value = chip.textContent;
    autoresize();
    composer.dispatchEvent(new Event("submit",{cancelable:true}));
    currentPack = (currentPack + 1) % PACKS.length;
    renderChips();
  });
});

// ✅ 맞춤 영상 추천: 처음 3개만 보이고, 스크롤 시 추가 로드
let YT_CACHE = [];
let YT_INDEX = 0;
const YT_PAGE_SIZE = 3;
let YT_SCROLL_BOUND = false; 

function ytCardHTML(v){
  const thumb = v.thumb || `https://img.youtube.com/vi/${v.id}/hqdefault.jpg`;
  return `
    <a class="yt-card" href="https://www.youtube.com/watch?v=${v.id}" target="_blank" rel="noopener">
      <img class="yt-thumb" src="${thumb}" alt="" loading="lazy">
      <div class="yt-meta">
        <p class="yt-title">${v.title}</p>
        <p class="yt-chan">${v.channel || "YouTube"}</p>
        ${v.reason ? `<p class="yt-reason">이유: ${v.reason}</p>` : ""}
      </div>
    </a>
  `;
}

function renderMore(count = YT_PAGE_SIZE){
  if(!ytRecs || !YT_CACHE.length) return;
  const end = Math.min(YT_INDEX + count, YT_CACHE.length);
  const frag = document.createDocumentFragment();
  for(let i = YT_INDEX; i < end; i++){
    const wrapper = document.createElement("div");
    wrapper.innerHTML = ytCardHTML(YT_CACHE[i]);
    frag.appendChild(wrapper.firstElementChild);
  }
  ytRecs.appendChild(frag);
  YT_INDEX = end;

  // 끝났으면 센티널 숨기기
  if (YT_INDEX >= YT_CACHE.length) {
    const sentinel = document.getElementById("ytSentinel");
    if (sentinel) sentinel.style.display = "none";
  }
}

async function refreshRecs(){
  if(!ytRecs) return;
  ytRecs.innerHTML = `<p class="yt-reason">맞춤 영상을 불러오는 중...</p>`;
  YT_CACHE = []; YT_INDEX = 0;

  try{
    const r = await fetch("/recs");
    const d = await r.json();
    if(!d.ok || !Array.isArray(d.items) || !d.items.length){
      ytRecs.innerHTML = `<p class="yt-reason">${d.msg || "추천할 영상을 아직 찾지 못했어요. 대화를 조금 더 해볼까요?"}</p>`;
      return;
    }

    YT_CACHE = d.items; // 서버에서 온 실제 유튜브 결과
    ytRecs.innerHTML = "";      // 초기화
    renderMore(3);              // ⬅️ 최초 3개만 렌더

    // ⬇️ 스크롤이 바닥 근처면 추가 로드
    // (ytRecs 자체가 스크롤 영역이므로 그 요소에 이벤트 연결)
    if (!YT_SCROLL_BOUND) {
  ytRecs.addEventListener("scroll", onYtScroll);
  YT_SCROLL_BOUND = true;
}
    // 바닥 감지용 센티널(옵션, 시각적 요소 아님)
    const sentinel = document.createElement("div");
    sentinel.id = "ytSentinel";
    sentinel.style.height = "1px";
    ytRecs.appendChild(sentinel);
  }catch(e){
    ytRecs.innerHTML = `<p class="yt-reason">추천을 불러오지 못했어요.</p>`;
  }
}

function onYtScroll(){
  // 스크롤이 바닥 40px 근처면 다음 페이지 로드
  if(ytRecs.scrollTop + ytRecs.clientHeight >= ytRecs.scrollHeight - 40){
    renderMore(YT_PAGE_SIZE);
  }
}


// 로그인 직후: 기록 불러오기 + 추천 생성
async function onLoggedIn(user){
  show(viewChat);
  chatLog.innerHTML = "";
  try{
    const r = await fetch("/history");
    const d = await r.json();
    if(d.ok && d.history.length){
      d.history.forEach(turn=>{
        const hh = new Date(turn.ts).toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit"});
        const u = document.createElement("div");
        u.className = "msg user";
        const ub = document.createElement("div"); ub.className = "bubble"; ub.textContent = turn.prompt;
        const ut = document.createElement("div"); ut.className = "time"; ut.textContent = hh;
        u.appendChild(ub); u.appendChild(ut);

        const b = document.createElement("div");
        b.className = "msg bot";
        const bb = document.createElement("div"); bb.className = "bubble"; bb.textContent = turn.reply;
        const bt = document.createElement("div"); bt.className = "time"; bt.textContent = hh;
        b.appendChild(bb); b.appendChild(bt);

        chatLog.appendChild(u); chatLog.appendChild(b);
      });
      chatLog.scrollTop = chatLog.scrollHeight;
    }else{
      bubble("bot","안녕! 편하게 고민을 얘기해줘.");
    }
  }catch{
    bubble("bot","기록을 불러오지 못했어요. 계속 이용은 가능해요!");
  }
  refreshRecs();
}

// 로그아웃
logoutBtn.addEventListener("click", async ()=>{
  try{
    await fetch("/auth/logout",{method:"POST"});
    show(viewLogin);
    const loginMsg = document.getElementById("loginMsg");
    if(loginMsg) loginMsg.textContent = "";
  }catch{}
});

// 전송
composer.addEventListener("submit", async (e)=>{
  e.preventDefault();
  const text = userInput.value.trim(); if(!text) return;
  sendBtn.disabled = true;
  bubble("user", text);
  userInput.value = ""; autoresize();

  try{
    const r = await fetch("/chat",{
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({ message: text })
    });
    const d = await r.json();
    bubble("bot", d.reply || "빈 응답입니다.");
  }catch{
    bubble("bot","⚠️ 네트워크 오류가 발생했어요.");
  }finally{
    sendBtn.disabled = false;
    // 메시지 보낼 때마다 추천 갱신
    refreshRecs();
  }
});
