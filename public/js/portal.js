const byId = id => document.getElementById(id);
const institution = byId("institution");
const code = byId("code");
const submit = byId("submit");

async function route() {
  const choosing = location.hash === "#track";
  byId("intro").hidden = choosing;
  byId("access").hidden = !choosing;
  if (!choosing) return;
  for (const key of ["viewer", "studentToken", "studentUser", "trackBusId"]) sessionStorage.removeItem(key);
  byId("access-title").focus({ preventScroll: true });
  code.value = "";
  code.type = "password";
  byId("reveal").textContent = "Show";
  byId("notice").textContent = "";
  submit.disabled = institution.disabled = true;
  try {
    const response = await fetch("/api/institutions");
    const { institutions } = await response.json();
    institution.replaceChildren(new Option("Select your institution", ""));
    institutions.sort((a,b) => a.name.localeCompare(b.name)).forEach(item => {
      institution.add(new Option(item.name, item.id));
    });
    if (!institutions.length) {
      byId("notice").textContent = "No institutions are available yet. Contact your school or college administrator.";
      return;
    }
    submit.disabled = institution.disabled = false;
  } catch {
    byId("notice").textContent = "Couldn’t load institutions. Refresh the page to retry.";
  }
}
byId("reveal").onclick = e => {
  code.type = code.type === "password" ? "text" : "password";
  e.currentTarget.textContent = code.type === "password" ? "Show" : "Hide";
};
byId("verify").onsubmit = async e => {
  e.preventDefault();
  submit.disabled = true;
  byId("notice").textContent = "";
  try {
    const response = await fetch("/api/institutions/verify", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ institutionId: Number(institution.value), code: code.value }),
    });
    const data = await response.json();
    if (!response.ok) {
      byId("notice").textContent = data.message;
      code.focus();
      return;
    }
    sessionStorage.setItem("viewer", data.token);
    code.value = "";
    location.assign("/tracking.html");
  } catch {
    byId("notice").textContent = "Couldn’t connect. Check your connection and try again.";
  } finally { submit.disabled = false; }
};
window.addEventListener("hashchange", route);
window.addEventListener("pageshow", route);
