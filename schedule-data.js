// Y-ON 학사일정 공통 로직
// - 학교 일정: public/data/academic-calendar-2026.json (공식 홈페이지 확인 기반 수동 등록 데이터)
// - 개인 일정: 브라우저 localStorage (기존 저장 방식 유지)

const SCHEDULE_DATA_URL = "./data/academic-calendar-2026.json";
const PERSONAL_STORAGE_KEY = "yon.personalSchedules";

const SCHEDULE_CATEGORIES = {
  school: { label: "학교", className: "cat-school" },
  dept: { label: "학과", className: "cat-dept" },
  personal: { label: "개인", className: "cat-personal" },
  extra: { label: "비교과", className: "cat-extra" },
};

let schoolSchedule = { source: null, events: [] };

async function loadSchoolSchedule() {
  const response = await fetch(SCHEDULE_DATA_URL, { cache: "no-store" });
  if (!response.ok) {
    throw new Error("학교 일정 파일을 불러오지 못했습니다.");
  }
  const data = await response.json();
  schoolSchedule = {
    source: data.source,
    events: data.events.map((event) => ({
      id: event.id,
      title: event.title,
      startDate: event.startDate,
      endDate: event.endDate,
      category: "school",
      memo: "",
    })),
  };
  return schoolSchedule;
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function toDateString(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function getTodayString() {
  const now = new Date();
  return toDateString(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function toDayNumber(dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
}

function getDaysUntil(dateString, todayString = getTodayString()) {
  return toDayNumber(dateString) - toDayNumber(todayString);
}

function getWeekdayLabel(dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  return ["일", "월", "화", "수", "목", "금", "토"][new Date(year, month - 1, day).getDay()];
}

function formatShortDate(dateString) {
  const [, month, day] = dateString.split("-").map(Number);
  return `${month}.${day} (${getWeekdayLabel(dateString)})`;
}

function formatDateRange(startDate, endDate) {
  if (startDate === endDate) {
    return formatShortDate(startDate);
  }
  return `${formatShortDate(startDate)} ~ ${formatShortDate(endDate)}`;
}

function getEventStatus(event, todayString = getTodayString()) {
  if (event.endDate < todayString) return "ended";
  if (event.startDate > todayString) return "upcoming";
  return "ongoing";
}

function formatDday(event, todayString = getTodayString()) {
  const status = getEventStatus(event, todayString);
  if (status === "ended") return "종료";
  if (status === "ongoing") return "진행 중";
  const days = getDaysUntil(event.startDate, todayString);
  return days === 0 ? "D-day" : `D-${days}`;
}

function isDateInEvent(dateString, event) {
  return event.startDate <= dateString && dateString <= event.endDate;
}

function loadPersonalEvents() {
  try {
    const stored = JSON.parse(localStorage.getItem(PERSONAL_STORAGE_KEY) || "[]");
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

function savePersonalEvents(events) {
  localStorage.setItem(PERSONAL_STORAGE_KEY, JSON.stringify(events));
}

function getPersonalEvents() {
  return loadPersonalEvents().map((event) => ({
    id: event.id,
    title: event.title,
    startDate: event.date,
    endDate: event.date,
    category: "personal",
    memo: event.memo || "",
  }));
}

function getAllEvents() {
  return [...schoolSchedule.events, ...getPersonalEvents()].sort(compareEvents);
}

function compareEvents(a, b) {
  if (a.startDate !== b.startDate) return a.startDate < b.startDate ? -1 : 1;
  if (a.endDate !== b.endDate) return a.endDate < b.endDate ? -1 : 1;
  return a.title.localeCompare(b.title, "ko");
}

function getEventsOnDate(dateString) {
  return getAllEvents().filter((event) => isDateInEvent(dateString, event));
}

function getEventsInMonth(year, month) {
  const first = toDateString(year, month, 1);
  const last = toDateString(year, month, new Date(year, month, 0).getDate());
  return getAllEvents().filter((event) => event.startDate <= last && event.endDate >= first);
}

// 종료되지 않은 일정(진행 중 + 예정)을 시작일 순으로 반환합니다.
function getUpcomingEvents(limit = Infinity, todayString = getTodayString()) {
  return getAllEvents()
    .filter((event) => event.endDate >= todayString)
    .slice(0, limit);
}

function createUpcomingItem(event, todayString = getTodayString()) {
  const category = SCHEDULE_CATEGORIES[event.category] || SCHEDULE_CATEGORIES.personal;
  const status = getEventStatus(event, todayString);

  const item = document.createElement("li");
  item.className = `event-item ${category.className}`;

  const bar = document.createElement("span");
  bar.className = "event-bar";

  const body = document.createElement("div");
  body.className = "event-body";

  const tag = document.createElement("span");
  tag.className = "tag";
  tag.textContent = status === "ongoing" ? `${category.label} · 진행 중` : category.label;

  const title = document.createElement("h3");
  title.textContent = event.title;

  const meta = document.createElement("p");
  meta.className = "event-meta";
  meta.textContent = formatDateRange(event.startDate, event.endDate);

  const dday = document.createElement("p");
  dday.className = "dday";
  dday.textContent = formatDday(event, todayString);

  body.append(tag, title, meta, dday);
  item.append(bar, body);
  return item;
}
