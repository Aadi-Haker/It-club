(() => {
  const scriptUrl = document.currentScript?.src;
  if (scriptUrl && !document.querySelector('script[data-site-content-script]')) {
    const siteContentScript = document.createElement('script');
    siteContentScript.src = new URL('site-content.js?v=privacy-footer-v1', scriptUrl).href;
    siteContentScript.async = false;
    siteContentScript.dataset.siteContentScript = 'true';
    document.head.append(siteContentScript);
  }
  if (document.querySelector(".club-footer")) return;

  if (scriptUrl && !document.querySelector('link[data-club-footer-styles]')) {
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = new URL("footer.css?v=20261227-theme-fix", scriptUrl).href;
    stylesheet.dataset.clubFooterStyles = "true";
    document.head.append(stylesheet);
  }

  const footer = document.createElement("footer");
  footer.className = "club-footer";
  footer.setAttribute("aria-label", "Site footer");
  footer.innerHTML = `
    <div class="club-footer-grid">
      <section class="club-footer-brand" aria-label="IT Club">
        <a class="club-footer-logo" href="index.html" aria-label="IT Club home">
          <img src="assets/logo.png" alt="IT Club logo" width="112" height="88">
        </a>
        <p class="club-footer-est">EST. 2011</p>
        <p class="club-footer-description">Fostering a culture of innovation and excellence in computer science at CCRC. Join us to transform ideas into reality.</p>
        <div class="club-footer-socials" aria-label="Social media">
          <a class="club-footer-social" data-footer-destination="facebook_url" aria-label="Facebook" title="Facebook" target="_blank" rel="noopener noreferrer" hidden>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 8h3V4h-3c-3.3 0-5 2-5 5v2H6v4h3v5h4v-5h3l1-4h-4V9c0-.7.3-1 1-1Z"/></svg>
          </a>
          <a class="club-footer-social" data-footer-destination="instagram_url" aria-label="Instagram" title="Instagram" target="_blank" rel="noopener noreferrer" hidden>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="18" cy="6" r="1" class="club-footer-icon-fill"/></svg>
          </a>
          <a class="club-footer-social" data-footer-destination="discord_url" aria-label="Discord" title="Discord" target="_blank" rel="noopener noreferrer" hidden>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 5.5a17 17 0 0 0-4.2-1.3l-.5 1a15 15 0 0 0-5.6 0l-.5-1a17 17 0 0 0-4.2 1.3C1.8 9.4 1 13.2 1.4 17a17 17 0 0 0 5.1 2.6l1.1-1.8-1.7-.8.4-.3a12 12 0 0 0 11.4 0l.4.3-1.7.8 1.1 1.8a17 17 0 0 0 5.1-2.6c.5-4.4-.8-8.1-3.1-11.5ZM8.8 14.7c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Zm6.4 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Z"/></svg>
          </a>
        </div>
      </section>

      <nav class="club-footer-column" aria-label="Footer navigation">
        <h2 class="club-footer-heading">Navigation</h2>
        <ul class="club-footer-links">
          <li><a href="index.html">Home</a></li>
          <li><a href="index.html#about">About Us</a></li>
          <li><a href="events.html">Events</a></li>
          <li><a href="team.html">Our Team</a></li>
          <li><a href="join.html">Join Club</a></li>
          <li><a href="gallery.html">Gallery</a></li>
          <li><a href="privacy.html">Privacy</a></li>
        </ul>
      </nav>

      <section class="club-footer-column" aria-labelledby="club-footer-contact-heading">
        <h2 class="club-footer-heading" id="club-footer-contact-heading">Get in touch</h2>
        <div class="club-footer-contact-list">
          <div class="club-footer-contact-row">
            <span class="club-footer-contact-icon club-footer-mail" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></svg></span>
            <div><span class="club-footer-label">Email address</span><a class="club-footer-contact-value" href="mailto:itclub@ccrc.edu.np">itclub@ccrc.edu.np</a></div>
          </div>
          <div class="club-footer-contact-row" data-footer-discord-row hidden>
            <span class="club-footer-contact-icon club-footer-discord" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M19.5 5.5a17 17 0 0 0-4.2-1.3l-.5 1a15 15 0 0 0-5.6 0l-.5-1a17 17 0 0 0-4.2 1.3C1.8 9.4 1 13.2 1.4 17a17 17 0 0 0 5.1 2.6l1.1-1.8-1.7-.8.4-.3a12 12 0 0 0 11.4 0l.4.3-1.7.8 1.1 1.8a17 17 0 0 0 5.1-2.6c.5-4.4-.8-8.1-3.1-11.5ZM8.8 14.7c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Zm6.4 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Z"/></svg></span>
            <div><span class="club-footer-label">Discord community</span><a class="club-footer-contact-value" data-footer-destination="discord_url">Join our Discord</a></div>
          </div>
          <div class="club-footer-contact-row">
            <span class="club-footer-contact-icon club-footer-location" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg></span>
            <div><span class="club-footer-label">Our location</span><span class="club-footer-contact-value">CCRC, Balkumari, Kathmandu, Nepal</span></div>
          </div>
        </div>
      </section>

      <section class="club-footer-column" aria-labelledby="club-footer-updates-heading">
        <h2 class="club-footer-heading" id="club-footer-updates-heading">Stay updated</h2>
        <p class="club-footer-description club-footer-updates-copy">Get notified about upcoming events, workshops, and tech news from CCRC IT Club.</p>
        <a class="club-footer-submit" data-footer-destination="newsletter_url" target="_blank" rel="noopener noreferrer" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13"/></svg><span>Subscribe to Updates</span></a>
      </section>
    </div>
    <p class="club-footer-copyright">© ${new Date().getFullYear()} IT Club. All rights reserved. | Built by <a href="https://www.instagram.com/aadi_32121/" target="_blank" rel="noopener noreferrer">Aditya Kumar Pandey</a></p>
  `;

  const previousFooter = document.querySelector("footer.footer");
  if (previousFooter) previousFooter.replaceWith(footer);
  else document.body.append(footer);
  window.dispatchEvent(new CustomEvent("itclub:footer-ready"));

  const localApiPort = ["3000", "8080"].includes(location.port) ? "18001" : (location.port || "18001");
  const localApiBase = ["localhost", "127.0.0.1"].includes(location.hostname) ? `${location.protocol}//${location.hostname}:${localApiPort}` : "";
  const configuredApiBase = typeof window.ITCLUB_API_BASE === "string" ? window.ITCLUB_API_BASE : localApiBase;
  const apiBase = configuredApiBase.replace(/\/+$/, "");
  function safeDestination(value) {
    if (typeof value !== "string" || !value.trim()) return "";
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
    } catch {
      return "";
    }
  }
  function applyFooterSettings(targetFooter, settings) {
    targetFooter.querySelectorAll("[data-footer-destination]").forEach((link) => {
      const destination = safeDestination(settings[link.dataset.footerDestination]);
      if (!destination) return;
      link.href = destination;
      link.hidden = false;
      const discordRow = link.closest("[data-footer-discord-row]");
      if (discordRow) discordRow.hidden = false;
    });
    const socials = targetFooter.querySelector(".club-footer-socials");
    if (socials) socials.hidden = !socials.querySelector("[data-footer-destination]:not([hidden])");
  }
  fetch(`${apiBase}/api/public/site-settings`, { headers: { Accept: "application/json" }, credentials: "omit" })
    .then((response) => response.ok ? response.json() : {})
    .then((settings) => {
      applyFooterSettings(footer, settings);
      window.dispatchEvent(new CustomEvent("itclub:footer-settings-loaded"));
    })
    .catch(() => {});
})();