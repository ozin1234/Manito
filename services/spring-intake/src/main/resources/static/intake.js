const labels = {
  ROAD: "도로", LIFE: "생활불편", SAFETY: "안전재난", RECEIVED: "접수 완료",
  ASSIGNED: "담당 배정", IN_PROGRESS: "처리 중", RESOLVED: "처리 완료",
};
const next = { RECEIVED: "ASSIGNED", ASSIGNED: "IN_PROGRESS", IN_PROGRESS: "RESOLVED" };
const byId = (id) => document.getElementById(id);

async function request(path, options) {
  const response = await fetch(path, { ...options, cache: "no-store" });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw Error(problem.message || `요청을 처리하지 못했습니다 (${response.status}).`);
  }
  return response;
}

function json(method, data, headers = {}) {
  return { method, body: JSON.stringify(data), headers: { ...headers, "Content-Type": "application/json" } };
}

function onSubmit(id, outputId, callback) {
  byId(id).addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const output = byId(outputId);
    const button = event.submitter;
    button.disabled = true;
    output.textContent = "";
    try {
      await callback(new FormData(form), output);
    } catch (error) {
      output.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}

onSubmit("submit-report", "submit-result", async (body, output) => {
  for (const field of ["lat", "lon"]) {
    if (!body.get(field)) body.delete(field);
  }
  const { receipt } = await (await request("/api/reports", { method: "POST", body })).json();
  byId("track").elements.receipt.value = receipt;
  output.textContent = `접수 완료 · 접수증 ${receipt}\n처리 내역을 조회할 수 있도록 접수증을 보관하세요.`;
});

onSubmit("track", "track-result", async (body, output) => {
  const data = await (await request("/api/tracking", json("POST", { receipt: body.get("receipt").trim() }))).json();
  const { TITLE, STATUS, DEPARTMENT, LOCATION_STATUS } = data.report;
  output.textContent = [
    TITLE, labels[STATUS], DEPARTMENT || "담당 배정 전",
    LOCATION_STATUS === "KNOWN" ? "현장 위치 등록" : "위치 확인 필요",
    ...data.history.map((row) => `${labels[row.STATUS]}${row.CITIZEN_MESSAGE ? " · " + row.CITIZEN_MESSAGE : ""}`),
  ].join("\n");
});

function element(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

onSubmit("inbox", "admin-result", async (body, output) => {
  const list = byId("report-list");
  const headers = { "X-Admin-Key": body.get("key") };
  async function refresh() {
    list.replaceChildren();
    const [reports, departments] = await Promise.all(
      ["/api/admin/reports", "/api/admin/departments"].map(async (url) => (await request(url, { headers })).json()),
    );
    output.textContent = reports.length ? `최근 접수 ${reports.length}건` : "접수된 민원 없음";
    for (const report of reports) list.append(reportCard(report, departments, headers, refresh));
  }
  await refresh();
});

function reportCard(report, departments, headers, refresh) {
  const card = element("article", "");
  const department = departments.find(({ ID }) => ID === report.DEPARTMENT_ID);
  card.append(element("h3", report.TITLE), element("p",
    [labels[report.CATEGORY], labels[report.STATUS], department?.NAME, report.LATITUDE == null
      ? "위치 확인 필요" : `${report.LATITUDE}, ${report.LONGITUDE}`].filter(Boolean).join(" · ")));
  const photoButton = element("button", "사진 보기");
  const result = element("output", "");
  result.setAttribute("aria-live", "polite");
  photoButton.onclick = async () => {
    photoButton.disabled = true;
    try {
      const response = await request(`/api/admin/reports/${report.ID}/photo`, { headers });
      const image = element("img", "");
      image.alt = "첨부한 현장 사진";
      const url = URL.createObjectURL(await response.blob());
      image.onload = image.onerror = () => URL.revokeObjectURL(url);
      image.src = url;
      photoButton.after(image);
    } catch (error) {
      result.textContent = error.message;
      photoButton.disabled = false;
    }
  };
  card.append(photoButton, result);
  const status = next[report.STATUS];
  if (!status) return card;

  const form = element("form", "");
  const select = element("select", "");
  if (status === "ASSIGNED") {
    const label = element("label", "담당 부서 ");
    for (const { ID, NAME } of departments) {
      const option = element("option", NAME);
      option.value = ID;
      select.append(option);
    }
    label.append(select);
    form.append(label);
  }
  const label = element("label", "시민 안내 ");
  const message = element("input", "");
  message.maxLength = 500;
  message.required = status === "RESOLVED";
  label.append(message);
  const save = element("button", labels[status]);
  form.append(label, save);
  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      const patch = { revision: report.REVISION, status, citizenMessage: message.value };
      if (status === "ASSIGNED") patch.departmentId = Number(select.value);
      await request(`/api/admin/reports/${report.ID}`, json("PATCH", patch, headers));
      await refresh();
    } catch (error) {
      result.textContent = error.message;
      save.disabled = false;
    }
  };
  card.append(form);
  return card;
}
