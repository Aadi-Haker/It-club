(() => {
  const editableResources = new Set(["events", "team", "content"]);
  const kindByResource = { events: "event", team: "team", content: "content" };
  const fieldsByKind = {
    event: ["description", "date", "location", "image", "registration_open", "order"],
    team: ["role", "bio", "group", "image", "order"],
    content: ["slug", "summary", "description", "announcement", "message", "image"],
  };
  const statusesByKind = {
    event: ["draft", "published", "completed", "cancelled"],
    team: ["draft", "published", "archived"],
    content: ["draft", "published", "archived"],
  };
  const pagesByResource = { events: "events.html", team: "team.html", content: "index.html", "site-settings": "index.html" };
  const siteSettingKeys = ["facebook_url", "instagram_url", "discord_url", "newsletter_url"];
  const drafts = new Map();
  let principal = null;
  let mounted = false;
  let workspace;
  let editColumn;
  let previewPanel;
  let previewFrame;
  let previewStatus;
  let publishButton;
  let discardButton;
  let contentToolbar;
  let editorPanel;
  let editorForm;
  let editorError;
  let selectedDraftKey = null;
  let currentPreviewPage = "";
  let previewReady = false;
  let currentTheme = localStorage.getItem("it-club-theme") === "light" ? "light" : "dark";
  let originalSettings = null;
  let originalSiteContent = null;
  let settingsRequestWrapped = false;
  let tableDataAnnotationsInstalled = false;
  let editorDebounce = 0;
  let contentObserver;
  const objectUrls = new Set();
  const deviceSizes = { mobile: [390, 844], tablet: [768, 1024], desktop: [1280, 800] };
  let currentDevice = "mobile";

  function makeButton(text, className = "secondary", attributes = {}) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.className = className;
    Object.entries(attributes).forEach(([name, value]) => button.setAttribute(name, value));
    return button;
  }

  function setPreviewStatus(message) {
    if (previewStatus) previewStatus.textContent = message;
  }

  function resizePreview() {
    if (!previewFrame || !previewPanel) return;
    const shell = previewPanel.querySelector(".admin-preview-frame-shell");
    if (!shell) return;
    const [width, height] = deviceSizes[currentDevice];
    const availableWidth = Math.max(1, shell.clientWidth - 20);
    const availableHeight = Math.max(1, shell.clientHeight - 20);
    const scale = Math.min(1, availableWidth / width, availableHeight / height);
    previewFrame.width = String(width);
    previewFrame.height = String(height);
    previewFrame.style.width = `${width}px`;
    previewFrame.style.height = `${height}px`;
    previewFrame.style.left = `${Math.max(0, (shell.clientWidth - width * scale) / 2)}px`;
    previewFrame.style.transform = `scale(${scale})`;
  }

  function frameTarget(page, refresh = false) {
    if (!previewFrame || !principal) return;
    const safePage = Object.values(pagesByResource).includes(page) ? page : "index.html";
    const src = `/admin/preview/${safePage}?admin-preview=1`;
    if (refresh || currentPreviewPage !== src) {
      currentPreviewPage = src;
      previewReady = false;
      previewFrame.title = `${safePage.replace(".html", "")} public page preview`;
      previewFrame.src = refresh ? `${src}&preview-refresh=${Date.now()}` : src;
      setPreviewStatus("Loading the authenticated public-page preview…");
    }
  }

  function postToPreview(message) {
    if (!previewFrame?.contentWindow || !previewReady) return;
    previewFrame.contentWindow.postMessage({ type: "itclub-admin-preview", theme: currentTheme, ...message }, location.origin);
    if (message.action === "reset") previewReady = false;
  }

  function draftForPreview() {
    if (selectedDraftKey && drafts.has(selectedDraftKey)) return drafts.get(selectedDraftKey);
    const candidate = [...drafts.values()].reverse().find((draft) => draft.kind === kindByResource[current] || draft.kind === current || (current === "settings" && ["site-settings", "site-content"].includes(draft.kind)));
    return candidate || null;
  }

  function showDraftInPreview(draft) {
    if (!draft) return;
    if (draft.kind === "site-settings") {
      frameTarget("index.html");
      postToPreview({ kind: "site-settings", settings: draft.settings, changedKeys: draft.changedKeys, focusSection: "footer" });
      return;
    }
    if (draft.kind === "site-content") {
      frameTarget("index.html");
      postToPreview({ kind: "site-content", content: draft.content });
      return;
    }
    const targetPage = draft.kind === "content" && draft.data.slug !== "home" ? "index.html" : pagesByResource[current] || pagesByResource[draft.kind === "event" ? "events" : draft.kind] || "index.html";
    frameTarget(targetPage);
    postToPreview({ kind: draft.kind, record: { id: draft.reference || draft.previewId || `draft-${draft.key}`, name: draft.name, data: draft.data, status: draft.status, deleted: draft.deleted } });
  }

  function refreshDraftActions() {
    if (!publishButton || !discardButton) return;
    const count = drafts.size;
    publishButton.disabled = count === 0;
    discardButton.disabled = count === 0;
    const noun = count === 1 ? "change" : "changes";
    setPreviewStatus(count ? `${count} unpublished ${noun} · visitors still see the published version` : "No unpublished changes · showing the public version");
    if (count) {
      const selected = draftForPreview();
      if (selected) showDraftInPreview(selected);
    }
  }

  function createWorkspace() {
    const app = document.getElementById("app");
    const nav = document.getElementById("nav");
    const toolbar = app?.querySelector(":scope > .toolbar");
    const content = document.getElementById("content");
    if (!app || !nav || !toolbar || !content) return;

    workspace = document.createElement("div");
    workspace.className = "admin-preview-workspace";
    workspace.dataset.panel = "edit";
    const mobileTabs = document.createElement("div");
    mobileTabs.className = "admin-preview-mobile-tabs";
    const editTab = makeButton("Edit", "secondary", { "aria-pressed": "true" });
    const previewTab = makeButton("Preview", "secondary", { "aria-pressed": "false" });
    editTab.addEventListener("click", () => setMobilePanel("edit", editTab, previewTab));
    previewTab.addEventListener("click", () => setMobilePanel("preview", editTab, previewTab));
    mobileTabs.append(editTab, previewTab);

    editColumn = document.createElement("div");
    editColumn.className = "admin-preview-edit-column";
    editColumn.append(nav, toolbar, content);

    previewPanel = document.createElement("aside");
    previewPanel.className = "admin-preview-panel";
    previewPanel.setAttribute("aria-label", "Live public-page preview");
    const header = document.createElement("header");
    const heading = document.createElement("h2");
    heading.textContent = "Live preview";
    const themeControls = document.createElement("div");
    themeControls.className = "admin-preview-devices";
    const lightButton = makeButton("Light", "secondary", { "aria-pressed": String(currentTheme === "light") });
    const darkButton = makeButton("Dark", "secondary", { "aria-pressed": String(currentTheme === "dark") });
    lightButton.addEventListener("click", () => setPreviewTheme("light", lightButton, darkButton));
    darkButton.addEventListener("click", () => setPreviewTheme("dark", lightButton, darkButton));
    themeControls.append(lightButton, darkButton);
    header.append(heading, themeControls);
    const note = document.createElement("p");
    note.className = "admin-preview-note";
    note.textContent = "Draft only. Visitors do not see these changes until you publish.";
    const toolbarRow = document.createElement("div");
    toolbarRow.className = "admin-preview-toolbar";
    const devices = document.createElement("div");
    devices.className = "admin-preview-devices";
    [["mobile", "Mobile"], ["tablet", "Tablet"], ["desktop", "Desktop"]].forEach(([size, label]) => {
      const button = makeButton(label, "secondary", { "aria-pressed": String(size === currentDevice), "data-preview-device": size });
      button.addEventListener("click", () => {
        currentDevice = size;
        devices.querySelectorAll("button").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
        const shell = previewPanel.querySelector(".admin-preview-frame-shell");
        if (shell) shell.dataset.device = size;
        resizePreview();
      });
      devices.append(button);
    });
    toolbarRow.append(devices);
    const shell = document.createElement("div");
    shell.className = "admin-preview-frame-shell";
    shell.dataset.device = currentDevice;
    previewFrame = document.createElement("iframe");
    previewFrame.className = "admin-preview-frame";
    previewFrame.title = "Public homepage preview";
    previewFrame.referrerPolicy = "no-referrer";
    previewFrame.addEventListener("load", resizePreview);
    shell.append(previewFrame);
    previewStatus = document.createElement("p");
    previewStatus.className = "admin-preview-status";
    previewStatus.setAttribute("role", "status");
    const actions = document.createElement("div");
    actions.className = "admin-preview-actions";
    discardButton = makeButton("Discard changes", "secondary", { "data-admin-preview-discard": "true" });
    publishButton = makeButton("Publish", "primary", { "data-admin-preview-publish": "true" });
    discardButton.disabled = true;
    publishButton.disabled = true;
    discardButton.addEventListener("click", discardChanges);
    publishButton.addEventListener("click", publishChanges);
    actions.append(discardButton, publishButton);
    previewPanel.append(header, note, toolbarRow, shell, previewStatus, actions);
    workspace.append(mobileTabs, editColumn, previewPanel);
    app.replaceChildren(workspace);
    app.classList.add("admin-preview-enabled");
    window.addEventListener("resize", resizePreview);
    if ("ResizeObserver" in window) new ResizeObserver(resizePreview).observe(shell);
    installContentObserver();
    frameTarget("index.html");
    resizePreview();
  }

  function setMobilePanel(panel, editTab, previewTab) {
    if (!workspace) return;
    workspace.dataset.panel = panel;
    editTab.setAttribute("aria-pressed", String(panel === "edit"));
    previewTab.setAttribute("aria-pressed", String(panel === "preview"));
    resizePreview();
  }

  function setPreviewTheme(theme, lightButton, darkButton) {
    currentTheme = theme;
    lightButton.setAttribute("aria-pressed", String(theme === "light"));
    darkButton.setAttribute("aria-pressed", String(theme === "dark"));
    const draft = draftForPreview();
    if (draft) showDraftInPreview(draft);
    else postToPreview({ kind: "theme", action: "theme" });
  }

  function installContentObserver() {
    const content = document.getElementById("content");
    if (!content || contentObserver) return;
    contentObserver = new MutationObserver(() => enhanceContent(current));
    contentObserver.observe(content, { childList: true, subtree: true });
    content.addEventListener("input", onEditorInput);
    content.addEventListener("change", onEditorChange);
    content.addEventListener("submit", onSettingsSubmit, true);
    content.addEventListener("click", onEditorClick, true);
  }

  function installRequestObserver() {
    if (settingsRequestWrapped || typeof window.req !== "function") return;
    const priorRequest = window.req;
    window.req = async (path, options = {}) => {
      const result = await priorRequest(path, options);
      if (path === "/api/super-admin/site-settings" && (options.method || "GET").toUpperCase() === "GET") {
        originalSettings = { ...result };
        const form = document.getElementById("siteSettingsForm");
        if (form && !drafts.has("site-settings")) syncSettingsForm(form);
      }
      if (path === "/api/super-admin/site-content" && (options.method || "GET").toUpperCase() === "GET") {
        originalSiteContent = structuredClone(result);
        const form = document.getElementById("siteContentForm");
        if (form && !drafts.has("site-content")) syncSiteContentForm(form);
      }
      return result;
    };
    settingsRequestWrapped = true;
  }

  function wrapLoad() {
    if (typeof window.load !== "function" || window.load.adminPreviewWrapped) return;
    const priorLoad = window.load;
    const wrapped = async (key) => {
      const previewResource = key === "settings" ? "site-settings" : key;
      const previewable = editableResources.has(previewResource) || previewResource === "site-settings";
      if (previewable && !workspace) createWorkspace();
      if (previewable) setTargetForResource(previewResource);
      const result = await priorLoad(key);
      if (principal && current === key) {
        const settingsDraft = previewResource === "site-settings" ? drafts.get("site-settings") : null;
        const settingsForm = settingsDraft ? document.getElementById("siteSettingsForm") : null;
        if (settingsForm) {
          for (const [setting, value] of Object.entries(settingsDraft.settings)) {
            const field = settingsForm.elements.namedItem(setting);
            if (field) field.value = value || "";
          }
        }
        const contentDraft = previewResource === "site-settings" ? drafts.get("site-content") : null;
        const contentForm = contentDraft ? document.getElementById("siteContentForm") : null;
        if (contentForm) contentForm.elements.namedItem("content").value = JSON.stringify(contentDraft.content, null, 2);
        enhanceContent(previewResource);
        const draft = draftForPreview();
        if (draft && previewReady) showDraftInPreview(draft);
      }
      return result;
    };
    wrapped.adminPreviewWrapped = true;
    window.load = wrapped;
  }

  function installTableDataAnnotations() {
    if (tableDataAnnotationsInstalled || typeof window.table !== "function" || typeof window.escapeHtml !== "function") return;
    const priorTable = window.table;
    window.table = (rows) => {
      let markup = priorTable(rows);
      if (current !== "content" || !Array.isArray(rows)) return markup;
      for (const record of rows) {
        const reference = window.escapeHtml(record.reference || record.id);
        const slug = window.escapeHtml(typeof record.data?.slug === "string" ? record.data.slug : "");
        markup = markup.replace(`<tr><td>${reference}</td>`, `<tr data-preview-slug="${slug}"><td>${reference}</td>`);
      }
      return markup;
    };
    tableDataAnnotationsInstalled = true;
  }

  function installStableNavigation() {
    const nav = document.getElementById("nav");
    if (!nav) return;
    const keysByLabel = new Map([["Overview", "overview"], ["Site settings", "site-settings"], ...Object.entries(titles).map(([key, label]) => [label, key])]);
    nav.querySelectorAll("button").forEach((button) => {
      const key = keysByLabel.get(button.textContent.trim());
      if (key) button.dataset.adminPreviewResource = key;
    });
    window.buildNav = () => {
      const group = typeof window.adminNavGroup === "function" ? window.adminNavGroup(current) : current;
      nav.querySelectorAll("button[data-admin-preview-resource]").forEach((button) => {
        const active = button.dataset.adminPreviewResource === current || button.dataset.adminPreviewResource === group;
        button.classList.toggle("active", active);
        button.setAttribute("aria-current", active ? "page" : "false");
      });
    };
  }

  function setTargetForResource(resource) {
    const targetKind = resource === "settings" || resource === "site-settings" ? "site-content" : kindByResource[resource] || resource;
    const selected = selectedDraftKey ? drafts.get(selectedDraftKey) : null;
    if (selected && selected.kind !== targetKind && !(targetKind === "site-content" && selected.kind === "site-settings")) {
      selectedDraftKey = null;
      if (editorPanel) editorPanel.hidden = true;
      editorForm = null;
      editorError = null;
    }
    const target = pagesByResource[resource] || "index.html";
    frameTarget(target);
    if (resource === "site-settings" || resource === "settings") {
      if (originalSettings) postToPreview({ kind: "site-settings", settings: originalSettings, changedKeys: [], focusSection: "footer" });
      if (originalSiteContent) postToPreview({ kind: "site-content", content: originalSiteContent });
    }
  }

  function ensureRecordControls(resource) {
    const content = document.getElementById("content");
    if (!content) return;
    if (!contentToolbar) {
      contentToolbar = document.createElement("div");
      contentToolbar.className = "admin-content-toolbar";
      const heading = document.createElement("strong");
      const newButton = makeButton("+ New item", "secondary", { "data-admin-new-record": "true" });
      newButton.addEventListener("click", () => openNewRecord(current));
      contentToolbar.append(heading, newButton);
      editorPanel = document.createElement("section");
      editorPanel.className = "admin-record-editor";
      editorPanel.hidden = true;
      editorPanel.setAttribute("aria-label", "Edit website content");
      content.prepend(editorPanel);
      content.prepend(contentToolbar);
    }
    if (editorPanel.parentElement !== content) content.prepend(editorPanel);
    if (contentToolbar.parentElement !== content) content.prepend(contentToolbar);
    const heading = contentToolbar.querySelector("strong");
    const labels = { events: "Event content", team: "Team content", content: "Homepage content" };
    const headingText = labels[resource] || "Website content";
    if (heading && heading.textContent !== headingText) heading.textContent = headingText;
    const newButton = contentToolbar.querySelector("[data-admin-new-record]");
    const newButtonText = `+ New ${resource === "events" ? "event" : resource === "team" ? "team member" : "homepage content"}`;
    if (newButton && newButton.textContent !== newButtonText) newButton.textContent = newButtonText;

    content.querySelectorAll("tbody tr").forEach((row) => {
      const actions = row.querySelector(".actions");
      if (!actions || actions.querySelector("[data-admin-edit-record]")) return;
      const deleteButton = actions.querySelector("button[data-delete]");
      const existingEdit = actions.querySelector("button[data-edit-record]");
      const recordId = deleteButton?.dataset.delete || existingEdit?.dataset.editRecord;
      if (!recordId) return;
      if (resource === "content" && row.dataset.previewSlug !== "home") return;
      const editButton = makeButton("Edit", "secondary", { "data-admin-edit-record": recordId, "data-resource": resource });
      editButton.addEventListener("click", () => void openExistingRecord(resource, recordId, row));
      if (existingEdit) existingEdit.replaceWith(editButton);
      else actions.prepend(editButton);
    });
  }

  function enhanceContent(resource) {
    if (!principal || !mounted || (current !== resource && !(current === "settings" && resource === "site-settings"))) return;
    if (resource === "site-settings" || resource === "settings") {
      const form = document.getElementById("siteSettingsForm");
      if (form) installRequestObserver();
      return;
    }
    if (!editableResources.has(resource)) return;
    ensureRecordControls(resource);
  }

  function makeField({ label, name, value = "", type = "text", maxLength, rows, accept, options, fullWidth = false }) {
    const wrapper = document.createElement("label");
    if (fullWidth) wrapper.dataset.fullWidth = "true";
    wrapper.append(document.createTextNode(label));
    let input;
    if (options) {
      input = document.createElement("select");
      options.forEach(([optionValue, optionLabel]) => {
        const option = document.createElement("option");
        option.value = optionValue;
        option.textContent = optionLabel;
        input.append(option);
      });
      input.value = String(value);
    } else if (rows) {
      input = document.createElement("textarea");
      input.value = String(value || "");
      input.rows = rows;
    } else {
      input = document.createElement("input");
      input.type = type;
      if (type !== "file" && type !== "checkbox") input.value = String(value ?? "");
      if (type === "checkbox") input.checked = value === true;
      if (maxLength) input.maxLength = maxLength;
      if (accept) input.accept = accept;
    }
    input.name = name;
    input.dataset.contentField = name;
    wrapper.append(input);
    return wrapper;
  }

  function fieldLabel(key) {
    return ({ title: "Name / title", slug: "Public page", summary: "Summary", description: "Description", date: "Date", location: "Location", role: "Role", bio: "Biography", group: "Team group", image: "Public image URL or /assets path", order: "Display order", registration_open: "Registration is open", announcement: "Announcement", message: "Message" })[key] || key;
  }

  function createEditorForm(draft) {
    if (!editorPanel) return;
    editorPanel.replaceChildren();
    editorPanel.hidden = false;
    const heading = document.createElement("h3");
    heading.textContent = draft.isNew ? "Create content draft" : `Edit ${draft.name}`;
    editorPanel.append(heading);
    editorForm = document.createElement("form");
    editorForm.className = "admin-record-editor-form";
    editorForm.noValidate = true;
    editorForm.addEventListener("submit", (event) => event.preventDefault());
    const nameField = makeField({ label: fieldLabel("title"), name: "name", value: draft.name, maxLength: 160, fullWidth: true });
    nameField.querySelector("input").dataset.contentField = "name";
    editorForm.append(nameField);
    for (const key of fieldsByKind[draft.kind]) {
      let value = draft.data[key] ?? "";
      if (draft.kind === "content" && key === "title" && !value) value = draft.name;
      if (key === "slug") {
        const field = makeField({ label: fieldLabel(key), name: key, value: draft.data.slug || "home", options: [["home", "Homepage"]] });
        editorForm.append(field);
      } else if (key === "registration_open") {
        editorForm.append(makeField({ label: fieldLabel(key), name: key, type: "checkbox", value: value === true }));
      } else if (key === "order") {
        editorForm.append(makeField({ label: fieldLabel(key), name: key, type: "number", value: Number.isInteger(value) ? value : 0 }));
      } else if (key === "image") {
        editorForm.append(makeField({ label: fieldLabel(key), name: key, type: "url", value, maxLength: 2048 }));
        editorForm.append(makeField({ label: "Select an image to preview (not uploaded)", name: "image_file", type: "file", accept: "image/png,image/jpeg,image/webp" }));
      } else {
        editorForm.append(makeField({ label: fieldLabel(key), name: key, value, maxLength: key === "description" || key === "bio" || key === "summary" || key === "announcement" || key === "message" ? 2000 : 160, rows: ["description", "bio", "summary", "announcement", "message"].includes(key) ? 3 : undefined, fullWidth: ["description", "bio", "summary", "announcement", "message"].includes(key) }));
      }
    }
    editorForm.append(makeField({ label: "Visibility", name: "status", value: draft.status, options: statusesByKind[draft.kind].map((status) => [status, status.replaceAll("_", " ")]) }));
    const moveRow = document.createElement("div");
    moveRow.className = "admin-record-actions";
    const earlier = makeButton("Move earlier", "secondary", { "data-admin-order-step": "-1" });
    const later = makeButton("Move later", "secondary", { "data-admin-order-step": "1" });
    moveRow.append(earlier, later);
    editorForm.append(moveRow);
    const hint = document.createElement("p");
    hint.className = "admin-editor-hint";
    hint.textContent = draft.kind === "content" ? "Homepage title and summary render on the real homepage. Other homepage fields are stored but not currently displayed there." : "Changes stay in this browser as a draft until Publish. Text is rendered as text, never as HTML.";
    editorForm.append(hint);
    editorError = document.createElement("p");
    editorError.className = "admin-editor-error";
    editorError.setAttribute("role", "alert");
    editorForm.append(editorError);
    editorPanel.append(editorForm);
  }

  function openNewRecord(resource) {
    const kind = kindByResource[resource];
    const key = `new-${crypto.randomUUID()}`;
    const data = kind === "content" ? { slug: "home", title: "" } : {};
    const draft = { key, kind, isNew: true, internalId: null, reference: key, name: "", data, status: "published", deleted: false, imageFile: null, imagePreview: "" };
    drafts.set(key, draft);
    selectedDraftKey = key;
    createEditorForm(draft);
    frameTarget(pagesByResource[resource]);
    postToPreview({ kind, record: { id: key, name: draft.name, data: draft.data, status: draft.status } });
    refreshDraftActions();
    editorForm?.querySelector('[name="name"]')?.focus();
  }

  async function fetchRecord(resource, recordId, searchReference) {
    const apiKind = kindByResource[resource];
    const query = new URLSearchParams({ page: "1", page_size: "100", search: searchReference || "" });
    const response = await fetch(`${API}/api/admin/records/${apiKind}?${query}`, { headers: { Accept: "application/json" }, credentials: "include", cache: "no-store" });
    const page = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(page.detail || "The record could not be loaded.");
    const record = Array.isArray(page.items) ? page.items.find((item) => String(item.id) === String(recordId)) : null;
    if (!record) throw new Error("This record is no longer available on the current page.");
    return record;
  }

  async function openExistingRecord(resource, recordId, row) {
    if (!editableResources.has(resource)) return;
    try {
      const reference = row?.cells?.[0]?.textContent?.trim() || "";
      const record = await fetchRecord(resource, recordId, reference);
      const kind = kindByResource[resource];
      const data = record.data && typeof record.data === "object" ? structuredClone(record.data) : {};
      if (kind === "content" && data.slug !== "home") {
        setEditorError("This content record has no public-page template mapping; only the homepage slug can be previewed here.");
        return;
      }
      const key = `record-${record.id}`;
      const previous = drafts.get(key);
      const draft = previous || { key, kind, isNew: false, internalId: record.id, reference: record.reference, name: record.name, data, status: record.status, deleted: false, imageFile: null, imagePreview: "" };
      drafts.set(key, draft);
      selectedDraftKey = key;
      createEditorForm(draft);
      frameTarget(pagesByResource[resource]);
      if (previewReady) postToPreview({ kind, record: { id: draft.reference, name: draft.name, data: draft.data, status: draft.status, deleted: draft.deleted } });
      refreshDraftActions();
      editorPanel?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    } catch (error) {
      setEditorError(error?.message || "The record could not be loaded.");
    }
  }

  function setEditorError(message) {
    if (editorError) editorError.textContent = message;
    else setPreviewStatus(message);
  }

  function onEditorInput(event) {
    if (event.target?.matches?.("[data-content-field]")) {
      clearTimeout(editorDebounce);
      editorDebounce = window.setTimeout(() => updateSelectedDraftFromForm(), 130);
    }
    if (event.target?.matches?.("#siteSettingsForm input")) updateSiteSettingsDraft();
    if (event.target?.matches?.("#siteContentForm textarea")) updateSiteContentDraft();
  }

  function onEditorChange(event) {
    if (event.target?.matches?.("[data-content-field]")) updateSelectedDraftFromForm();
    if (event.target?.matches?.("#siteSettingsForm input")) updateSiteSettingsDraft();
    if (event.target?.matches?.("#siteContentForm textarea")) updateSiteContentDraft();
  }

  function onSettingsSubmit(event) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !["siteSettingsForm", "siteContentForm"].includes(form.id) || !principal) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (form.id === "siteSettingsForm") updateSiteSettingsDraft();
    else updateSiteContentDraft();
    const status = form.querySelector("[role='status']");
    if (status) status.textContent = "Saved as a private preview draft. Click Publish in the preview panel to make it public.";
  }

  function onEditorClick(event) {
    const step = event.target?.closest?.("[data-admin-order-step]");
    if (step && editorForm) {
      const order = editorForm.elements.namedItem("order");
      if (order) {
        order.value = String(Math.max(-10000, Math.min(10000, Number(order.value || 0) + Number(step.dataset.adminOrderStep))));
        updateSelectedDraftFromForm();
      }
      return;
    }
  }

  function updateSelectedDraftFromForm() {
    const draft = selectedDraftKey ? drafts.get(selectedDraftKey) : null;
    if (!draft || !editorForm || !draft.kind || !fieldsByKind[draft.kind]) return;
    const nameInput = editorForm.elements.namedItem("name");
    draft.name = nameInput?.value || "";
    draft.status = editorForm.elements.namedItem("status")?.value || draft.status;
    for (const key of fieldsByKind[draft.kind]) {
      const field = editorForm.elements.namedItem(key);
      if (!field) continue;
      if (key === "registration_open") draft.data[key] = field.checked;
      else if (key === "order") draft.data[key] = Number.isInteger(Number(field.value)) ? Number(field.value) : 0;
      else if (key === "image" && draft.imageFile) continue;
      else draft.data[key] = field.value;
    }
    if (draft.kind === "content") {
      draft.data.slug = "home";
      draft.data.title = draft.name;
    }
    const file = editorForm.elements.namedItem("image_file")?.files?.[0];
    if (file && file !== draft.imageFile) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 5 * 1024 * 1024) {
        setEditorError("Choose a PNG, JPEG, or WebP image smaller than 5 MB.");
        return;
      }
      draft.imageFile = file;
      draft.imagePublicPath = "";
      if (draft.imagePreview) URL.revokeObjectURL(draft.imagePreview);
      draft.imagePreview = URL.createObjectURL(file);
      objectUrls.add(draft.imagePreview);
      draft.data.image = draft.imagePreview;
    }
    drafts.set(draft.key, draft);
    editorError.textContent = "";
    frameTarget(draft.kind === "event" ? "events.html" : pagesByResource[current] || "index.html");
    if (previewReady) postToPreview({ kind: draft.kind, record: { id: draft.reference, name: draft.name, data: draft.data, status: draft.status, deleted: draft.deleted } });
    refreshDraftActions();
  }

  function syncSettingsForm(form) {
    if (!originalSettings) return;
    for (const [key, value] of Object.entries(originalSettings)) {
      const field = form.elements.namedItem(key);
      if (field && document.activeElement !== field) field.value = value || "";
    }
    updateSiteSettingsDraft();
  }

  function syncSiteContentForm(form) {
    if (!originalSiteContent) return;
    const field = form.elements.namedItem("content");
    if (field && document.activeElement !== field) field.value = JSON.stringify(originalSiteContent, null, 2);
  }

  function updateSiteSettingsDraft() {
    const form = document.getElementById("siteSettingsForm");
    if (!form || !originalSettings) return;
    const values = Object.fromEntries(new FormData(form).entries());
    const changedKeys = siteSettingKeys.filter((key) => (values[key] || "") !== (originalSettings[key] || ""));
    if (!changedKeys.length) {
      drafts.delete("site-settings");
      if (selectedDraftKey === "site-settings") selectedDraftKey = null;
      postToPreview({ kind: "site-settings", settings: originalSettings, changedKeys: [], focusSection: "footer" });
      refreshDraftActions();
      return;
    }
    const draft = { key: "site-settings", kind: "site-settings", settings: values, changedKeys, name: "Site settings" };
    drafts.set("site-settings", draft);
    selectedDraftKey = "site-settings";
    frameTarget("index.html");
    postToPreview({ kind: "site-settings", settings: values, changedKeys, focusSection: "footer" });
    refreshDraftActions();
  }

  function updateSiteContentDraft() {
    const form = document.getElementById("siteContentForm");
    const status = form?.querySelector("[role='status']");
    const field = form?.elements.namedItem("content");
    if (!form || !field || !originalSiteContent) return;
    let content;
    try { content = JSON.parse(field.value); }
    catch { if (status) status.textContent = "Content JSON is not valid yet; fix syntax before publishing."; return; }
    if (!content || Array.isArray(content) || typeof content !== "object") {
      if (status) status.textContent = "Content must be a JSON object.";
      return;
    }
    if (JSON.stringify(content) === JSON.stringify(originalSiteContent)) {
      drafts.delete("site-content");
      if (selectedDraftKey === "site-content") selectedDraftKey = null;
      postToPreview({ kind: "site-content", content: originalSiteContent });
      refreshDraftActions();
      return;
    }
    const draft = { key: "site-content", kind: "site-content", content, name: "Website content" };
    drafts.set("site-content", draft);
    selectedDraftKey = "site-content";
    frameTarget("index.html");
    postToPreview({ kind: "site-content", content });
    refreshDraftActions();
    if (status) status.textContent = "Private preview updated; visitors still see published content.";
  }

  async function stageRecordAction(action, button) {
    const resource = current;
    if (!editableResources.has(resource)) return;
    const row = button.closest("tr");
    const id = button.dataset.id || button.dataset.delete;
    if (!id) return;
    button.disabled = true;
    try {
      const record = await fetchRecord(resource, id, row?.cells?.[0]?.textContent?.trim());
      if (resource === "content" && record.data?.slug !== "home") {
        button.disabled = false;
        setPreviewStatus("This custom content slug has no public-page template mapping; its existing admin actions are unchanged.");
        return;
      }
      const key = `record-${record.id}`;
      const existing = drafts.get(key);
      const draft = existing || { key, kind: kindByResource[resource], isNew: false, internalId: record.id, reference: record.reference, name: record.name, data: structuredClone(record.data || {}), status: record.status, deleted: false, imageFile: null, imagePreview: "" };
      if (action === "delete") draft.deleted = true;
      else draft.status = button.dataset.status;
      drafts.set(key, draft);
      if (selectedDraftKey && selectedDraftKey !== key) {
        if (editorPanel) editorPanel.hidden = true;
        editorForm = null;
        editorError = null;
      }
      selectedDraftKey = key;
      const statusCell = row?.cells?.[4];
      if (statusCell) {
        statusCell.replaceChildren(document.createTextNode(draft.deleted ? "delete pending" : `${draft.status.replaceAll("_", " ")} · draft`));
        statusCell.classList.add("admin-preview-staged");
      }
      frameTarget(pagesByResource[resource]);
      if (previewReady) postToPreview({ kind: draft.kind, record: { id: draft.reference, name: draft.name, data: draft.data, status: draft.status, deleted: draft.deleted } });
      refreshDraftActions();
    } catch (error) {
      button.disabled = false;
      setPreviewStatus(error?.message || "This action could not be staged.");
    }
  }

  async function uploadPreviewImage(file) {
    const formData = new FormData();
    formData.append("file", file, file.name);
    const response = await fetch(`${API}/api/admin/media`, { method: "POST", headers: { "X-CSRF-Token": csrf() }, credentials: "include", body: formData });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || typeof result.filename !== "string" || !/^[0-9a-f]{32}\.(png|jpg|webp)$/.test(result.filename)) {
      throw new Error(result.detail || "The selected image could not be uploaded for publishing.");
    }
    return `/api/public/media/${result.filename}`;
  }

  async function publishChanges() {
    if (!principal || !drafts.size || publishButton.disabled) return;
    clearTimeout(editorDebounce);
    const publishedPreviewMessages = [];
    updateSelectedDraftFromForm();
    publishButton.disabled = true;
    discardButton.disabled = true;
    setPreviewStatus("Publishing…");
    for (const [key, draft] of [...drafts]) {
      try {
        if (draft.kind === "site-settings") {
          const savedSettings = await window.req("/api/super-admin/site-settings", { method: "PUT", headers: { "X-CSRF-Token": csrf() }, body: JSON.stringify(draft.settings) });
          originalSettings = { ...savedSettings };
          publishedPreviewMessages.push({ kind: "site-settings", settings: originalSettings, changedKeys: [], focusSection: "footer" });
        } else if (draft.kind === "site-content") {
          const result = await window.req("/api/super-admin/site-content", { method: "PUT", headers: { "X-CSRF-Token": csrf() }, body: JSON.stringify({ content: draft.content }) });
          originalSiteContent = structuredClone(result.content);
          publishedPreviewMessages.push({ kind: "site-content", content: originalSiteContent });
        } else {
          const data = { ...draft.data };
          if (draft.imageFile) {
            draft.imagePublicPath ||= await uploadPreviewImage(draft.imageFile);
            data.image = draft.imagePublicPath;
          }
          if (typeof data.image === "string" && data.image.startsWith("blob:")) delete data.image;
          let savedRecord = null;
          if (draft.deleted) {
            await window.req(`/api/admin/records/${draft.internalId}`, { method: "DELETE", headers: { "X-CSRF-Token": csrf() } });
          } else if (draft.isNew) {
            savedRecord = await window.req(`/api/admin/records/${draft.kind}`, { method: "POST", headers: { "X-CSRF-Token": csrf() }, body: JSON.stringify({ title: draft.name, data, status: draft.status }) });
          } else {
            savedRecord = await window.req(`/api/admin/records/${draft.internalId}`, { method: "PATCH", headers: { "X-CSRF-Token": csrf() }, body: JSON.stringify({ name: draft.name, data, status: draft.status }) });
          }
          const id = typeof savedRecord?.reference === "string" ? savedRecord.reference : draft.reference;
          if (id) publishedPreviewMessages.push({ kind: draft.kind, record: { id, name: savedRecord?.name || draft.name, data: savedRecord?.data || data, status: savedRecord?.status || draft.status, deleted: draft.deleted } });
        }
        drafts.delete(key);
        if (selectedDraftKey === key) selectedDraftKey = null;
      } catch (error) {
        setPreviewStatus(error?.message || "Publishing failed. Your draft is still available to retry or discard.");
        publishButton.disabled = false;
        discardButton.disabled = false;
        return;
      }
    }
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls.clear();
    if (editorPanel) editorPanel.hidden = true;
    editorForm = null;
    refreshDraftActions();
    if (typeof window.load === "function" && current) await window.load(current);
    publishedPreviewMessages.forEach((message) => postToPreview(message));
    setPreviewStatus("Published. The public page now uses the saved content.");
  }

  async function discardChanges() {
    if (!drafts.size) return;
    drafts.clear();
    selectedDraftKey = null;
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls.clear();
    const form = document.getElementById("siteSettingsForm");
    if (form && originalSettings) syncSettingsForm(form);
    const siteContentForm = document.getElementById("siteContentForm");
    if (siteContentForm && originalSiteContent) syncSiteContentForm(siteContentForm);
    if (editorPanel) editorPanel.hidden = true;
    editorForm = null;
    editorError = null;
    const status = form?.querySelector("#siteSettingsStatus");
    if (status) status.textContent = "Draft changes discarded.";
    if (typeof window.load === "function" && current) await window.load(current);
    if (previewFrame?.contentWindow && previewReady) {
      postToPreview({ action: "reset", kind: "site-settings", settings: originalSettings || {} });
    } else {
      frameTarget(pagesByResource[current] || "index.html", true);
    }
    refreshDraftActions();
  }

  function onDocumentClick(event) {
    if (!principal || !principal.is_super_admin) return;
    const deleteButton = event.target?.closest?.("#content button[data-delete]");
    if (deleteButton && editableResources.has(current)) {
      if (current === "content" && deleteButton.closest("tr")?.dataset.previewSlug !== "home") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void stageRecordAction("delete", deleteButton);
      return;
    }
    const statusButton = event.target?.closest?.("#content button[data-id][data-status]");
    if (statusButton && editableResources.has(current)) {
      if (current === "content" && statusButton.closest("tr")?.dataset.previewSlug !== "home") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void stageRecordAction("status", statusButton);
    }
  }

  function setPreviewMessage(message) {
    if (message.type === "itclub-admin-preview-ready") {
      previewReady = true;
      setPreviewStatus(drafts.size ? `${drafts.size} unpublished change${drafts.size === 1 ? "" : "s"} · private draft` : "No unpublished changes · showing the public version");
      const draft = draftForPreview();
      if (draft) showDraftInPreview(draft);
      else if ((current === "site-settings" || current === "settings") && originalSettings) {
        postToPreview({ kind: "site-settings", settings: originalSettings, changedKeys: [], focusSection: "footer" });
        if (originalSiteContent) postToPreview({ kind: "site-content", content: originalSiteContent });
      }
      resizePreview();
    } else if (message.type === "itclub-admin-preview-denied") {
      previewReady = false;
      setPreviewStatus("Preview requires an active Super Admin session.");
    }
  }

  function onFrameMessage(event) {
    if (!previewFrame?.contentWindow || event.origin !== location.origin || event.source !== previewFrame.contentWindow) return;
    if (!event.data || !["itclub-admin-preview-ready", "itclub-admin-preview-denied"].includes(event.data.type)) return;
    setPreviewMessage(event.data);
  }

  function onBeforeUnload(event) {
    if (!drafts.size) return;
    event.preventDefault();
    event.returnValue = "";
  }

  async function authenticatePreview() {
    if (mounted || typeof window.req !== "function") return;
    try {
      const response = await fetch(`${API}/api/auth/me`, { headers: { Accept: "application/json" }, credentials: "include", cache: "no-store" });
      const session = response.ok ? await response.json() : null;
      if (!session?.is_super_admin || session.acting_as) return;
      principal = session;
      mounted = true;
      installRequestObserver();
      installTableDataAnnotations();
      installStableNavigation();
      wrapLoad();
      window.addEventListener("message", onFrameMessage);
      window.addEventListener("beforeunload", onBeforeUnload);
      createWorkspace();
      if (editableResources.has(current) || current === "site-settings" || current === "settings") {
        setTargetForResource(current === "settings" ? "site-settings" : current);
        window.setTimeout(() => enhanceContent(current === "settings" ? "site-settings" : current), 0);
      }
    } catch {}
  }

  document.addEventListener("click", onDocumentClick, true);
  window.addEventListener("itclub:authenticated", () => void authenticatePreview());
})();