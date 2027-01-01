const token = document.querySelector('meta[name="token"]').content;
const at = (id) => document.getElementById(id);
const RESULTS = { pass: "Pass", fail: "Fail", skip: "Skip" };
let state;

async function post(path, body = {}) {
  try {
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Token": token }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error();
    at("problem").textContent = "";
    return await r.json();
  } catch {
    at("problem").textContent = "Nothing was saved. Is the black window still open? If not, double-click RUN-CHECKS.cmd again.";
    return null;
  }
}

/** Everything is added as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

function progress() {
  const keys = state.steps.flatMap((s) => s.places.map((p) => `${s.id}:${p}`));
  const done = keys.filter((k) => state.answers[k]?.result).length;
  const failed = keys.filter((k) => state.answers[k]?.result === "fail").length;
  at("progress").textContent = `${done} of ${keys.length} done${failed ? `, ${failed} failed` : ""}.`;
}

function place(step, where) {
  const key = `${step.id}:${where}`;
  const name = state.places[where];
  const ready = where !== "app" || (step.id === "install" ? state.installerBuilt : state.appBuilt);
  const note = el("textarea", { rows: 2, maxLength: 500, value: state.answers[key]?.note ?? "" });
  const buttons = Object.entries(RESULTS).map(([value, label]) => {
    const b = el("button", { type: "button", textContent: label });
    b.dataset.result = value;
    b.setAttribute("aria-label", `${label}: ${step.title}, ${name}`);
    b.addEventListener("click", () => save(state.answers[key]?.result === value ? null : value));
    return b;
  });
  const paint = () => buttons.forEach((b) => b.setAttribute("aria-pressed", String(state.answers[key]?.result === b.dataset.result)));
  async function save(result) {
    const next = await post("/answer", { key, result, note: note.value });
    if (next) state = next;
    paint();
    progress();
  }
  note.addEventListener("change", () => save(state.answers[key]?.result ?? null));
  const open = el("button", { type: "button", textContent: `Open in ${name}` });
  if (where === "app") {
    open.textContent = step.id === "install" ? "Open the installer folder" : "Open the Windows app";
    open.disabled = !ready;
  }
  open.addEventListener("click", () => post("/open", { what: step.id === "install" ? "installer" : where }));
  const box = el("div", { className: "place" }, el("h3", { textContent: name }), el("div", { className: "actions" }, open, ...buttons), el("label", {}, "What happened, if it didn't pass", note));
  if (!ready) box.append(el("p", { className: "note", textContent: "Not built yet, so this can't be checked. Close the black window, double-click BUILD-WINDOWS-APP.cmd, then RUN-CHECKS.cmd." }));
  paint();
  return box;
}

document.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => post("/open", { what: b.dataset.open })));
at("copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(state.report);
  at("copy").textContent = "Copied";
});

state = await post("/state");
if (state) {
  at("automatic").append(...(state.automatic.length ? state.automatic.map((c) => el("li", { textContent: `${c.ok ? "Pass" : "FAIL"}: ${c.title}${c.detail ? ` (${c.detail})` : ""}` })) : [el("li", { textContent: "Not run yet." })]));
  at("steps").append(
    ...state.steps.map((s, i) =>
      el("section", {}, el("h2", { textContent: `${i + 1}. ${s.title}` }), ...(s.ownerOnly ? [el("p", { className: "note", textContent: "Only you can do this one. Your files never leave this computer." })] : []), el("ol", {}, ...s.steps.map((t) => el("li", { textContent: t }))), el("p", {}, el("strong", { textContent: "You should see: " }), s.expect), ...s.places.map((p) => place(s, p))),
    ),
  );
  progress();
}
