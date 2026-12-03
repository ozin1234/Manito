const DAY = 86_400_000;
const KST = 9 * 3_600_000;
const OPEN = new Set(["unassigned", "reviewing", "assigned", "in_progress"]);
const HAZARDS = new Set(["vehicle_incident", "flooding", "rockfall"]);
const KNOWN_ISSUES = new Set([
  "trash_scattered", "trash_pile", "streetlight_fault", "facility_damage",
  "pothole", "road_damage", "road_obstruction", "vehicle_incident",
  "flooding", "ice_risk", "rockfall", "safety_facility",
]);
const RULES = {
  hazard: { score: 64, label: "사고·재난 유형 확인" },
  month: { score: 32, label: "접수 후 한 달 경과" },
  repeat: { score: 16, label: "최근 7일 동일 유형 반복" },
  accidentZone: { score: 8, label: "공식 사고다발지점과 겹침" },
  idle: { score: 4, label: "7일 이상 처리 이력 없음" },
  unassigned: { score: 2, label: "담당 미배정" },
  location: { score: 1, label: "상세 위치 미확인" },
};

function parseTime(value) {
  if (value instanceof Date) return Number.isFinite(+value) ? +value : null;
  if (typeof value !== "string") return null;
  // API timestamps carry an offset. Interpret a date or a zone-less local time in Korea.
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:(?:T| )(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour = "00", min = "00", sec = "00", fraction = "", zone = "+09:00"] = match;
  if (+month < 1 || +month > 12 || +day < 1 || +day > new Date(Date.UTC(+year, +month, 0)).getUTCDate()
    || +hour > 23 || +min > 59 || +sec > 59) return null;
  const time = Date.parse(year + "-" + month + "-" + day + "T" + hour + ":" + min + ":" + sec + fraction + zone);
  return Number.isFinite(time) ? time : null;
}

function localDay(time) { return Math.floor((time + KST) / DAY); }
function midnight(day) { return new Date(day * DAY - KST).toISOString(); }
function monthAnniversary(day) {
  const local = new Date(day * DAY);
  const y = local.getUTCFullYear(), m = local.getUTCMonth();
  const last = new Date(Date.UTC(y, m + 2, 0)).getUTCDate();
  return Date.UTC(y, m + 1, Math.min(local.getUTCDate(), last)) / DAY;
}

function compareText(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

function intakeTime(row) {
  return parseTime(row.receivedAt) ?? parseTime(row.postedAt);
}

function latestProgress(row) {
  const history = Array.isArray(row.management?.history) ? row.management.history : [];
  const times = [intakeTime(row), parseTime(row.management?.updatedAt), ...history.map(item => parseTime(item?.at))];
  const valid = times.filter(time => time !== null);
  return valid.length ? Math.max(...valid) : null;
}

function versionOrder(a, b) {
  // Duplicate snapshots of one canonical ID count once. Prefer the newest management revision.
  const rev = (Number(b.management?.revision) || 0) - (Number(a.management?.revision) || 0);
  return rev || (latestProgress(b) ?? -Infinity) - (latestProgress(a) ?? -Infinity)
    || compareText(JSON.stringify(a), JSON.stringify(b));
}

function locationOf(row) {
  const area = typeof row.region === "string" ? row.region.trim().normalize("NFC").replace(/\s+/g, " ") : "";
  const label = ["위치 확인 필요", "현장 위치 제공", "위치 미등록"].includes(area) ? "" : area;
  if (row.locationStatus === "pending") return { label: "위치 미등록", point: null, address: "" };
  const point = row.location;
  const valid = Number.isFinite(point?.lat) && Number.isFinite(point?.lng)
    && point.lat >= 33 && point.lat <= 39 && point.lng >= 124 && point.lng <= 132;
  // City, district and neighborhood names lack a precise site. Use a full numbered
  // road or parcel address only; never derive a point from the report title.
  const address = /(?:시|군|구)\s+.+(?:대로|로|길|동|리|가)\s+(?:산\s*)?\d+(?:-\d+)?(?:번지)?$/.test(label) ? label : "";
  if (valid) return { label: label || (point.lat.toFixed(4) + ", " + point.lng.toFixed(4)), point, address };
  return { label: label || "위치 미등록", point: null, address };
}

function near(a, b) {
  if (!a.point || !b.point) return Boolean(a.address && a.address === b.address);
  const rad = Math.PI / 180;
  const dlat = (a.point.lat - b.point.lat) * rad / 2;
  const dlng = (a.point.lng - b.point.lng) * rad / 2;
  const h = Math.sin(dlat) ** 2 + Math.cos(a.point.lat * rad) * Math.cos(b.point.lat * rad) * Math.sin(dlng) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, h))) <= 250;
}

function groupRegions(records) {
  const clusters = [];
  const recent = records.filter(r => r.ageDays !== null && r.ageDays <= 6 && (r.site.point || r.site.address) && KNOWN_ISSUES.has(r.issueType));
  recent.sort((a,b) => a.time - b.time || compareText(a.id, b.id));
  for (const record of recent) {
    // Complete linkage prevents a long chain of nearby points from acting as one site.
    const group = clusters.find(g => g[0].issueType === record.issueType && g.every(other => near(other.site, record.site)));
    if (group) group.push(record);
    else clusters.push([record]);
  }
  return clusters.filter(g => g.length >= 3).map(group => {
    const first = group[0], active = group.filter(r => OPEN.has(r.status));
    const hazard = HAZARDS.has(first.issueType);
    const zone = group.find(r => r.accidentZone)?.accidentZone ?? null;
    const address = first.site.address;
    const label = first.site.point && !address && first.site.label !== (first.site.point.lat.toFixed(4) + ", " + first.site.point.lng.toFixed(4))
      ? first.site.label + " (" + first.site.point.lat.toFixed(4) + ", " + first.site.point.lng.toFixed(4) + ") 인근"
      : first.site.label + " 인근";
    return {
      // The oldest report anchors this repeat episode; polling and later incoming cases retain its ID.
      id: "site:" + first.issueType + ":" + first.id, label, issueType: first.issueType,
      count: group.length, caseIds: group.map(r => r.id), activeCount: active.length,
      caseId: active[active.length - 1]?.id ?? group[group.length - 1].id,
      triggeredAt: new Date(group[2].time).toISOString(), hazard, accidentZone: zone,
      score: group.length * 4 + 2 * Number(hazard) + Number(Boolean(zone)),
    };
  }).sort((a,b) => b.score - a.score || b.activeCount - a.activeCount || compareText(a.id,b.id));
}

/**
 * Derived operational signals for private, non-test K-ROAD direct intakes.
 * Thresholds use Seoul calendar dates (including today); 1 month clamps to the last day
 * of the destination month. Missing times stay unknown. Resolved and closed cases
 * contribute to received volume and repeat signals; neither appears in the open queue.
 * Queue ties use longest idle time, then oldest intake, then canonical case ID.
 */
export function analyzeCases(rows, now = new Date(), findAccidentZone = () => null) {
  const clock = parseTime(now);
  if (clock === null) throw new RangeError("조회 기준 시각을 확인해 주세요.");
  const today = localDay(clock);
  const unique = new Map();
  for (const row of rows ?? []) {
    if (!row || typeof row.id !== "string" || !row.id.trim() || row.test || row.visibility !== "private"
      || row.origin !== "community" || row.submission?.destination !== "kroad_admin") continue;
    const previous = unique.get(row.id);
    if (!previous || versionOrder(row, previous) < 0) unique.set(row.id, row);
  }
  const records = [...unique.values()].map(row => {
    const time = intakeTime(row), last = latestProgress(row);
    const ageDays = time !== null && time <= clock ? today - localDay(time) : null;
    const idleDays = last !== null && last <= clock && (time === null || time <= clock) ? today - localDay(last) : null;
    const site = locationOf(row);
    const accidentZone = site.point && ["road", "safety"].includes(row.topic)
      ? findAccidentZone(site.point.lat, site.point.lng) ?? null : null;
    return {row, id: row.id, time, last, ageDays, idleDays, status: row.management?.status, issueType: row.issueType || "", site, accidentZone};
  });
  const regions = groupRegions(records);
  const repeats = new Set(regions.flatMap(g => g.caseIds));
  const alerts = regions.map(g => ({
    id: "repeat:" + g.id, type: "repeat", title: "같은 현장·유형 반복 제보",
    description: g.label + " · 최근 7일 제보 " + g.count + "건",
    priority: "high", caseIds: g.caseIds, caseId: g.caseId, triggeredAt: g.triggeredAt,
  }));
  const queue = [];
  const stats = {total: records.length, open: 0, unassigned: 0, highPriority: 0, monthOverdue: 0, idleWeek: 0, repeatRegions: regions.length, accidentZoneOpen: 0, missingLocation: 0, todayReceived: records.filter(r => r.ageDays === 0).length};
  for (const r of records) {
    if (!OPEN.has(r.status)) continue;
    const due = r.ageDays === null ? null : monthAnniversary(localDay(r.time));
    const month = due !== null && today >= due;
    const idle = r.idleDays !== null && r.idleDays >= 7;
    const flags = {hazard: HAZARDS.has(r.issueType), month, repeat: repeats.has(r.id), accidentZone: Boolean(r.accidentZone), idle, unassigned: r.status === "unassigned", location: !r.site.point && !r.site.address};
    const reasons = Object.keys(RULES).filter(code => flags[code]).map(code => ({
      code, label: code === "accidentZone" && r.accidentZone.year
        ? r.accidentZone.year + "년 사고다발지점과 겹침" : RULES[code].label,
    }));
    const score = reasons.reduce((sum,r) => sum + RULES[r.code].score, 0);
    const priority = score >= 8 ? "high" : score >= 2 ? "medium" : "normal";
    queue.push({id: r.id, row: r.row, priority, score, ageDays: r.ageDays, idleDays: r.idleDays, reasons, region: r.site.label, issueType: r.issueType, status: r.status, accidentZone: r.accidentZone});
    stats.open++;
    stats.unassigned += Number(flags.unassigned);
    stats.highPriority += Number(priority === "high");
    stats.monthOverdue += Number(month);
    stats.idleWeek += Number(idle);
    stats.missingLocation += Number(flags.location);
    stats.accidentZoneOpen += Number(flags.accidentZone);
    for (const [type, on] of [["month",month],["idle",idle]]) {
      if (!on) continue;
      const anchor = type === "month" ? due : localDay(r.last) + 7;
      alerts.push({
        id: type + ":" + r.id + (type === "idle" ? ":" + anchor : ""), type,
        title: RULES[type].label, description: r.row.title || r.row.submission.reference || r.id,
        caseIds: [r.id], caseId: r.id, priority: type === "month" ? "high" : "medium", triggeredAt: midnight(anchor),
      });
    }
  }
  queue.sort((a,b) => b.score - a.score || (b.idleDays ?? -1) - (a.idleDays ?? -1)
    || (intakeTime(a.row) ?? Infinity) - (intakeTime(b.row) ?? Infinity) || compareText(a.id,b.id));
  alerts.sort((a,b) => Number(b.priority === "high") - Number(a.priority === "high")
    || compareText(b.triggeredAt,a.triggeredAt) || compareText(a.id,b.id));
  return {queue, regions, alerts, stats};
}
