(() => {
  if (window.parent === window || new URLSearchParams(location.search).get("admin-preview") !== "1") return;

  const localApiPort = ["3000", "8080"].includes(location.port) ? "18001" : (location.port || "18001");
  const localApiBase = ["localhost", "127.0.0.1"].includes(location.hostname) ? `${location.protocol}//${location.hostname}:${localApiPort}` : "";
  const configuredApiBase = typeof window.ITCLUB_API_BASE === "string" ? window.ITCLUB_API_BASE : localApiBase;
  const apiBase = configuredApiBase.replace(/\/+$/, "");
  let authorized = false;
  let lastPreviewMessage = null;

  function safeText(value, limit = 2000) {
    return typeof value === "string" && value.length <= limit && !value.includes("\0") ? value : "";
  }

  function safeImage(value) {
    if (typeof value !== "string" || !value || value.length > 2048 || /[\\\u0000-\u001f]/.test(value)) return "";
    try {
      const url = new URL(value, location.href);
      if (url.origin === location.origin && (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/api/public/media/"))) return url.href;
      if (url.protocol === "blob:" && url.origin === location.origin) return url.href;
    } catch {}
    return "";
  }

  function safeLink(value) {
    if (typeof value !== "string" || !value || value.length > 2048 || /[\\\u0000-\u001f]/.test(value)) return "";
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
    } catch { return ""; }
  }

  function setText(selector, value) {
    const element = document.querySelector(selector);
    if (element && typeof value === "string") element.replaceChildren(document.createTextNode(value));
    return element;
  }

  function makeMeta(label, past = false) {
    const meta = document.createElement("div");
    meta.className = "event-meta";
    const tag = document.createElement("span");
    tag.className = `pill-tag${past ? " muted" : ""}`;
    tag.textContent = label;
    meta.append(tag);
    return meta;
  }

  function makeImage(value, alt = "", className = "") {
    const src = safeImage(value);
    if (!src) return null;
    const image = document.createElement("img");
    image.src = src;
    image.alt = alt;
    image.loading = "lazy";
    image.decoding = "async";
    if (className) image.className = className;
    return image;
  }

  function makeEvent(record) {
    const data = record.data;
    const past = record.status === "completed";
    const article = document.createElement("article");
    article.className = "event-card admin-preview-highlight";
    article.dataset.adminPreviewRecord = record.id;
    article.dataset.category = past ? "past" : "upcoming";
    article.dataset.order = String(Number.isInteger(data.order) ? data.order : 0);
    article.append(makeMeta(past ? "Completed" : "Draft preview", past));
    const dateText = safeText(data.date, 80);
    if (dateText) {
      const date = document.createElement("span");
      date.className = "mono";
      date.textContent = dateText;
      article.querySelector(".event-meta").append(date);
    }
    const image = makeImage(data.image, "", "event-card-image");
    if (image) article.append(image);
    const title = document.createElement("h3");
    title.textContent = safeText(record.name, 160);
    article.append(title);
    const description = safeText(data.description || data.summary, 2000);
    if (description) {
      const paragraph = document.createElement("p");
      paragraph.textContent = description;
      article.append(paragraph);
    }
    const footer = document.createElement("div");
    footer.className = "event-footer";
    const locationText = safeText(data.location, 120);
    if (locationText) {
      const location = document.createElement("span");
      location.className = "mono";
      location.textContent = locationText;
      footer.append(location);
    }
    if (past || data.registration_open === false) {
      const status = document.createElement("span");
      status.className = "status-text";
      status.textContent = past ? "Archived" : "Registration closed";
      footer.append(status);
    } else {
      const register = document.createElement("button");
      register.type = "button";
      register.className = "btn btn-gradient btn-sm";
      register.disabled = true;
      register.textContent = "Register Now";
      footer.append(register);
    }
    const previewNote = document.createElement("span");
    previewNote.className = "status-text";
    previewNote.textContent = "Draft preview · not public";
    footer.append(previewNote);
    article.append(footer);
    return article;
  }

  function makeProject(record) {
    const data = record.data;
    const card = document.createElement("article");
    card.className = "project-card admin-preview-highlight";
    card.dataset.adminPreviewRecord = record.id;
    card.dataset.order = String(Number.isInteger(data.order) ? data.order : 0);
    const image = makeImage(data.image, "", "published-project-image");
    if (image) card.append(image);
    const meta = makeMeta("Draft preview");
    const category = safeText(data.category, 80);
    if (category) meta.firstElementChild.textContent = category;
    card.append(meta);
    const title = document.createElement("h3");
    title.textContent = safeText(record.name, 160);
    card.append(title);
    const summary = safeText(data.summary, 2000);
    if (summary) {
      const paragraph = document.createElement("p");
      paragraph.className = "project-summary";
      paragraph.textContent = summary;
      card.append(paragraph);
    }
    const description = safeText(data.description, 2000);
    if (description && description !== summary) {
      const paragraph = document.createElement("p");
      paragraph.className = "project-description";
      paragraph.textContent = description;
      card.append(paragraph);
    }
    const linkValue = safeLink(data.url || data.link);
    if (linkValue) {
      const link = document.createElement("a");
      link.className = "btn btn-dark btn-sm";
      link.href = linkValue;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "View project";
      card.append(link);
    }
    return card;
  }

  function makeTeamMember(record) {
    const data = record.data;
    const card = document.createElement("article");
    card.className = "team-card admin-preview-highlight";
    card.dataset.adminPreviewRecord = record.id;
    card.dataset.group = safeText(data.group, 80) || "Other";
    card.dataset.order = String(Number.isInteger(data.order) ? data.order : 0);
    const wrap = document.createElement("div");
    wrap.className = "team-photo-wrap";
    const image = makeImage(data.image, record.name, "team-photo");
    if (image) {
      image.width = 1080;
      image.height = 1350;
      image.addEventListener("error", () => {
        image.hidden = true;
        wrap.querySelector(".team-avatar")?.classList.add("fallback-visible");
      }, { once: true });
      wrap.append(image);
    }
    const avatar = document.createElement("div");
    avatar.className = `team-avatar${image ? "" : " fallback-visible"}`;
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = "IT";
    wrap.append(avatar);
    const name = document.createElement("h3");
    name.textContent = safeText(record.name, 160);
    const role = document.createElement("span");
    role.className = "team-role";
    role.textContent = safeText(data.role, 120) || "IT Club member";
    const bio = document.createElement("p");
    bio.textContent = safeText(data.bio, 2000);
    card.append(wrap, name, role, bio);
    return card;
  }

  function ensurePublishedProjectsGrid() {
    let section = document.getElementById("publishedProjectsSection");
    if (section) return section.querySelector("#publishedProjectsGrid");
    const main = document.querySelector("main");
    if (!main) return null;
    section = document.createElement("section");
    section.className = "section container";
    section.id = "publishedProjectsSection";
    const header = document.createElement("div");
    header.className = "section-header";
    const heading = document.createElement("h2");
    heading.textContent = "Published Club Projects";
    header.append(heading);
    const grid = document.createElement("div");
    grid.className = "cards-grid";
    grid.id = "publishedProjectsGrid";
    section.append(header, grid);
    main.append(section);
    return grid;
  }

  function insertOrdered(grid, card) {
    const order = Number(card.dataset.order || 0);
    const next = [...grid.children].find((item) => Number(item.dataset.order || 0) > order);
    if (next) grid.insertBefore(card, next);
    else grid.append(card);
  }

  function highlight(elements) {
    document.querySelectorAll(".admin-preview-highlight").forEach((item) => item.classList.remove("admin-preview-highlight"));
    elements.filter(Boolean).forEach((item) => item.classList.add("admin-preview-highlight"));
  }

  function applyFooter(settings, changedKeys = []) {
    const footer = document.querySelector(".club-footer");
    if (!footer) return false;
    const allowed = new Set(["facebook_url", "instagram_url", "discord_url", "newsletter_url"]);
    footer.querySelectorAll("[data-footer-destination]").forEach((link) => {
      const key = link.dataset.footerDestination;
      if (!allowed.has(key)) return;
      const value = typeof settings[key] === "string" ? settings[key].trim() : "";
      let destination = "";
      try {
        const url = new URL(value);
        if (url.protocol === "https:" && !url.username && !url.password && value.length <= 2048) destination = url.href;
      } catch {}
      link.hidden = !destination;
      if (destination) link.href = destination;
      link.classList.toggle("admin-preview-highlight", changedKeys.includes(key));
      link.closest("[data-footer-discord-row]")?.toggleAttribute("hidden", !destination);
    });
    const socials = footer.querySelector(".club-footer-socials");
    if (socials) socials.hidden = !socials.querySelector("[data-footer-destination]:not([hidden])");
    return true;
  }

  function applyPreview(message) {
    if (message.theme === "light") document.documentElement.setAttribute("data-theme", "light");
    else if (message.theme === "dark") document.documentElement.removeAttribute("data-theme");
    if (message.action === "reset") {
      lastPreviewMessage = null;
      window.location.reload();
      return;
    }
    lastPreviewMessage = message;
    if (message.kind === "theme") return;
    if (message.kind === "site-settings") {
      const settings = message.settings && typeof message.settings === "object" ? message.settings : {};
      if (!applyFooter(settings, Array.isArray(message.changedKeys) ? message.changedKeys : [])) {
        const observer = new MutationObserver(() => {
          if (applyFooter(settings, Array.isArray(message.changedKeys) ? message.changedKeys : [])) observer.disconnect();
        });
        observer.observe(document.body, { childList: true, subtree: true });
      }
      document.querySelector(".club-footer")?.scrollIntoView({ block: "start", behavior: "auto" });
      return;
    }
    if (message.kind === "site-content") {
      const content = message.content && typeof message.content === "object" && !Array.isArray(message.content) ? message.content : null;
      if (!content) return;
      if (typeof window.applyITClubSiteContent === "function") window.applyITClubSiteContent(content);
      else {
        const observer = new MutationObserver(() => {
          if (typeof window.applyITClubSiteContent === "function") {
            window.applyITClubSiteContent(content);
            observer.disconnect();
          }
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
      }
      return;
    }
    const record = message.record;
    if (!record || typeof record !== "object" || !record.data || typeof record.data !== "object") return;
    const id = safeText(record.id, 80);
    if (!id) return;
    if (record.deleted || record.status === "archived" || record.status === "cancelled" || record.status === "canceled") {
      document.querySelectorAll(`[data-event-id="${CSS.escape(id)}"],[data-site-record-id="${CSS.escape(id)}"],[data-admin-preview-record="${CSS.escape(id)}"]`).forEach((item) => item.remove());
      return;
    }
    if (message.kind === "event") {
      const grid = document.getElementById("eventsGrid");
      if (!grid) return;
      const card = makeEvent(record);
      document.querySelector(`[data-event-id="${CSS.escape(id)}"]`)?.remove();
      document.querySelector(`[data-admin-preview-record="${CSS.escape(id)}"]`)?.remove();
      insertOrdered(grid, card);
      highlight([card]);
      card.scrollIntoView({ block: "center", behavior: "auto" });
      return;
    }
    if (message.kind === "project") {
      const grid = ensurePublishedProjectsGrid();
      if (!grid) return;
      grid.closest("#publishedProjectsSection")?.removeAttribute("hidden");
      const card = makeProject(record);
      document.querySelector(`[data-site-record-id="${CSS.escape(id)}"]`)?.remove();
      document.querySelector(`[data-admin-preview-record="${CSS.escape(id)}"]`)?.remove();
      insertOrdered(grid, card);
      highlight([card]);
      card.scrollIntoView({ block: "center", behavior: "auto" });
      return;
    }
    if (message.kind === "team") {
      const grid = document.getElementById("fullTeamGrid");
      if (!grid) return;
      const card = makeTeamMember(record);
      document.querySelector(`[data-site-record-id="${CSS.escape(id)}"]`)?.remove();
      document.querySelector(`[data-admin-preview-record="${CSS.escape(id)}"]`)?.remove();
      insertOrdered(grid, card);
      document.dispatchEvent(new CustomEvent("itclub:team-content-updated"));
      highlight([card]);
      card.scrollIntoView({ block: "center", behavior: "auto" });
      return;
    }
    if (message.kind === "content" && record.data.slug === "home") {
      const title = safeText(record.data.title || record.name, 160);
      const summary = safeText(record.data.summary, 2000);
      const image = document.querySelector("[data-home-content-image]");
      const imageUrl = safeImage(record.data.image);
      if (image) { image.hidden = !imageUrl; if (imageUrl) image.src = imageUrl; else image.removeAttribute("src"); }
      const changed = [setText("[data-home-content-title]", title), setText("[data-home-content-summary]", summary), image];
      for (const key of ["description", "announcement", "message"]) {
        const element = document.querySelector(`[data-home-content-${key}]`);
        const value = safeText(record.data[key], 2000);
        if (element) { element.hidden = !value; if (value) element.textContent = value; }
        changed.push(element);
      }
      highlight(changed);
      document.querySelector(".hero")?.scrollIntoView({ block: "center", behavior: "auto" });
    }
  }

  function validPreviewMessage(data) {
    if (!data || typeof data !== "object" || data.type !== "itclub-admin-preview") return false;
    try { if (JSON.stringify(data).length > 100000) return false; } catch { return false; }
    if (data.kind === "theme") return data.action === "theme";
    if (data.kind === "site-settings") return data.settings && typeof data.settings === "object";
    if (data.kind === "site-content") return data.content && typeof data.content === "object" && !Array.isArray(data.content);
    if (!data.record || typeof data.record !== "object" || !["event", "project", "team", "content"].includes(data.kind)) return false;
    if (typeof data.record.id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(data.record.id)) return false;
    if (typeof data.record.status !== "string" || !data.record.data || typeof data.record.data !== "object" || Array.isArray(data.record.data)) return false;
    return typeof data.record.name === "string" && data.record.name.length <= 160;
  }

  window.addEventListener("message", (event) => {
    const valid = validPreviewMessage(event.data);
    if (!authorized || event.origin !== location.origin || event.source !== window.parent || !valid) return;
    applyPreview(event.data);
  });
  window.addEventListener("itclub:published-content-loaded", () => {
    if (authorized && lastPreviewMessage && lastPreviewMessage.kind !== "site-settings") applyPreview(lastPreviewMessage);
  });
  window.addEventListener("itclub:site-content-loaded", () => {
    if (authorized && lastPreviewMessage?.kind === "site-content") applyPreview(lastPreviewMessage);
  });
  window.addEventListener("itclub:footer-settings-loaded", () => {
    if (authorized && lastPreviewMessage?.kind === "site-settings") applyPreview(lastPreviewMessage);
  });

  document.addEventListener("submit", (event) => {
    if (!(event.target instanceof HTMLFormElement)) return;
    if (["registerForm", "joinPageForm", "contactPageForm", "selectionCheckForm"].includes(event.target.id)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  fetch(`${apiBase}/api/auth/me`, { headers: { Accept: "application/json" }, credentials: "include", cache: "no-store" })
    .then((response) => response.ok ? response.json() : null)
    .then((user) => {
      authorized = Boolean(user?.authenticated && user?.is_super_admin && !user?.acting_as);
      window.parent.postMessage({ type: authorized ? "itclub-admin-preview-ready" : "itclub-admin-preview-denied" }, location.origin);
    })
    .catch(() => window.parent.postMessage({ type: "itclub-admin-preview-denied" }, location.origin));
})();