const el = id => document.getElementById(id);
const login = el("login"), second = el("second"), editor = el("editor");
const school = el("schoolForm"), admin = el("adminForm");
let challenge, token, editing, institutions = [];

function signOut() {
  token = challenge = null;
  login.reset();
  second.reset();
  editor.close();
  el("institutions").replaceChildren();
  el("admins").replaceChildren();
  el("console").hidden = el("logout").hidden = second.hidden = true;
  login.hidden = el("gate").hidden = false;
  el("title").textContent = "Sign in";
  el("hint").textContent = "Step 1 of 2 · Use your fixed administrator email.";
  el("loginError").textContent = el("status").textContent = "";
}
el("logout").onclick = el("restart").onclick = signOut;
el("close").onclick = () => editor.close();
window.addEventListener("pagehide", signOut);

async function request(path, method, body, key = token) {
  const res = await fetch("/api/super/" + path, {
    method, headers: { "Content-Type": "application/json", Authorization: "Bearer " + (key || "") },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401 && token) {
      signOut();
      el("loginError").textContent = "Session ended. Sign in again.";
    }
    throw new Error(data.message || "Unable to complete this request.");
  }
  return data;
}

function handle(form, action) {
  form.onsubmit = async event => {
    event.preventDefault();
    const error = el(editor.open ? "editError" : "loginError");
    error.textContent = "";
    const button = form.querySelector(".primary");
    button.disabled = true;
    try { await action(Object.fromEntries(new FormData(form))); }
    catch (err) { error.textContent = err.message; }
    finally { button.disabled = false; }
  };
}

handle(login, async fields => {
  ({ challenge } = await request("login", "POST", fields));
  login.reset();
  login.hidden = true;
  second.hidden = false;
  el("title").textContent = "Verify sign-in";
  el("hint").textContent = "Step 2 of 2 · Open your authenticator app.";
  second.elements.otp.focus();
});
handle(second, async fields => {
  ({ token } = await request("verify", "POST", fields, challenge));
  second.reset();
  challenge = null;
  await refresh();
});

function addRow(list, record, title, info, state, form) {
  const row = document.createElement("div");
  row.className = "row";
  const details = document.createElement("div");
  const name = document.createElement("strong");
  name.textContent = title;
  const sub = document.createElement("small");
  sub.textContent = info;
  details.append(name, sub);
  const status = document.createElement("div");
  status.textContent = state;
  const edit = document.createElement("button");
  edit.textContent = "Edit";
  edit.setAttribute("aria-label", "Edit " + title);
  edit.onclick = () => openForm(form, record);
  row.append(details, status, edit);
  list.append(row);
}
async function refresh() {
  const data = await request("overview");
  institutions = data.institutions;
  el("gate").hidden = true;
  el("console").hidden = el("logout").hidden = false;
  el("institutions").replaceChildren();
  el("admins").replaceChildren();
  for (const item of institutions) {
    addRow(el("institutions"), item, item.name, item.type,
      !item.active ? "Disabled" : item.hasCode ? "Tracking enabled" : "Set a code to enable tracking", school);
  }
  for (const item of data.admins) {
    const campus = institutions.find(i => i.id === item.institutionId);
    addRow(el("admins"), item, item.name, item.email,
      campus.name + " · " + (item.status === "ACTIVE" ? "Enabled" : "Disabled"), admin);
  }
  if (!data.admins.length) el("admins").textContent = "No administrators yet.";
}

function openForm(form, record) {
  editing = record;
  el("editError").textContent = "";
  form.reset();
  el("heading").textContent = (record ? "Edit " : "Add ") + (form === admin ? "administrator" : "institution");
  admin.hidden = form !== admin;
  school.hidden = form !== school;
  el("remove").hidden = !record;
  admin.elements.institutionId.replaceChildren(new Option("Choose institution", ""),
    ...institutions.map(i => new Option(i.name, i.id)));
  for (const field of form.elements) {
    if (record && Object.hasOwn(record, field.name)) field.value = record[field.name];
  }
  const secret = form === admin ? admin.elements.password : school.elements.code;
  secret.required = !record || (form === school && !record.hasCode);
  secret.placeholder = secret.required ? "Required" : "Leave blank to keep unchanged";
  editor.showModal();
}
el("addInstitution").onclick = () => openForm(school);
el("addAdmin").onclick = () => openForm(admin);

async function saved(message) {
  editor.close();
  el("status").textContent = message;
  try { await refresh(); } catch (err) { el("status").textContent = err.message; }
}
for (const form of [school, admin]) {
  handle(form, async fields => {
    if (form === school) {
      fields.latitude = Number(fields.latitude);
      fields.longitude = Number(fields.longitude);
      fields.active = fields.active === "true";
      if (!fields.code) delete fields.code;
    } else {
      fields.institutionId = Number(fields.institutionId);
      if (!fields.password) delete fields.password;
    }
    const path = form === school ? "institutions" : "admins";
    await request(path + (editing ? "/" + editing.id : ""), editing ? "PUT" : "POST", fields);
    await saved("Saved changes for " + fields.name + ".");
  });
}
el("remove").onclick = async () => {
  if (!confirm("Remove administrator " + editing.email + "? This ends their access.")) return;
  try {
    await request("admins/" + editing.id, "DELETE");
    await saved("Administrator removed.");
  } catch (err) { el("editError").textContent = err.message; }
};
editor.onclose = () => { admin.reset(); school.reset(); };
