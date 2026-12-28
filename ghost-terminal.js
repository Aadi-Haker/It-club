(() => {
  "use strict";

  const GREEN = "#00ff66";
  const DIM = "#00803a";
  const DARK = "#003b1c";
  const RED = "#ff3344";
  const STEPS = [
    "SCANNING PORTS", "BYPASSING FIREWALL", "CRACKING PASSWORD",
    "INJECTING PAYLOAD", "DECRYPTING DATABASE", "DOWNLOADING SECRET FILES",
    "ERASING TRACES",
  ];
  const trigger = document.querySelector(".terminal-trigger");
  const root = document.getElementById("ghostTerminal");
  if (!trigger || !root) return;

  const closeButton = root.querySelector("[data-gt-close]");
  const consoleText = root.querySelector(".gt-console-text");
  const consolePanel = root.querySelector(".gt-console");
  const matrixCanvas = root.querySelector(".gt-matrix");
  const radarCanvas = root.querySelector(".gt-radar");
  const progressCanvas = root.querySelector(".gt-progress");
  const statusLabel = root.querySelector(".gt-status");
  const popup = root.querySelector(".gt-popup");
  const screenHost = root.querySelector(".gt-screen");
  let session = null;

  const randomInt = (minimum, maximum) => Math.floor(Math.random() * (maximum - minimum + 1)) + minimum;
  const randomFloat = (minimum, maximum) => Math.random() * (maximum - minimum) + minimum;
  const choose = (items) => items[randomInt(0, items.length - 1)];

  function fakeLine() {
    const ip = `10.${randomInt(0, 255)}.${randomInt(0, 255)}.${randomInt(0, 255)}`;
    const code = Array.from({ length: 16 }, () => choose("0123456789ABCDEF")).join("");
    return choose([
      `[+] connecting to ${ip}:${choose([22, 80, 443, 8080])} ... OK`,
      `[*] hash 0x${code} matched`,
      `root@ghost:~# ./exploit --target ${ip} --stealth`,
      `[!] firewall node ${randomInt(1, 99)} disabled`,
      `>> packet ${code.slice(0, 8)} intercepted (${randomInt(40, 1500)} bytes)`,
      `[+] decrypting block ${randomInt(1000, 9999)} :: ${code}`,
      `[*] proxy chain rerouted via NODE-${code.slice(0, 4)}`,
    ]);
  }

  function createSound() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return { muted: false, play() {}, close() {} };

    let context;
    try {
      context = new AudioContext();
    } catch {
      return { muted: false, play() {}, close() {} };
    }

    const activeNodes = new Set();
    let muted = false;
    let activeUntil = 0;
    const sounds = {
      boot: [[220, 90], [330, 90], [440, 90], [660, 90], [880, 90]],
      key: [[1800, 18, 0.12, true]],
      beep: [[1200, 70], [1600, 70]],
      alarm: [
        [880, 180, 0.2, true], [440, 180, 0.2, true],
        [880, 180, 0.2, true], [440, 180, 0.2, true],
        [880, 180, 0.2, true], [440, 180, 0.2, true],
      ],
      granted: [[523, 110], [659, 110], [784, 110], [1046, 110], [1046, 300]],
      denied: [[160, 220, 0.25, true], [120, 280, 0.25, true]],
    };

    function stopAll() {
      for (const oscillator of activeNodes) {
        try { oscillator.stop(); } catch { /* An oscillator may have ended naturally. */ }
      }
      activeNodes.clear();
      activeUntil = 0;
    }

    return {
      get muted() { return muted; },
      set muted(value) { muted = Boolean(value); },
      play(name, important = false) {
        if (muted || !sounds[name]) return;
        const now = context.currentTime;
        if (!important && now < activeUntil) return;
        if (important) stopAll();
        void context.resume().catch(() => {});

        let startAt = context.currentTime + 0.005;
        for (const [frequency, milliseconds, volume = 0.25, square = false] of sounds[name]) {
          const duration = milliseconds / 1000;
          const fade = Math.min(80 / 22050, duration / 2);
          const oscillator = context.createOscillator();
          const gain = context.createGain();
          oscillator.type = square ? "square" : "sine";
          oscillator.frequency.setValueAtTime(frequency, startAt);
          gain.gain.setValueAtTime(0, startAt);
          gain.gain.linearRampToValueAtTime(volume, startAt + fade);
          gain.gain.setValueAtTime(volume, startAt + duration - fade);
          gain.gain.linearRampToValueAtTime(0, startAt + duration);
          oscillator.connect(gain);
          gain.connect(context.destination);
          oscillator.onended = () => {
            activeNodes.delete(oscillator);
            oscillator.disconnect();
            gain.disconnect();
          };
          activeNodes.add(oscillator);
          oscillator.start(startAt);
          oscillator.stop(startAt + duration);
          startAt += duration;
        }
        activeUntil = startAt;
      },
      close() {
        stopAll();
        void context.close().catch(() => {});
      },
    };
  }

  function speak(text, slow = false) {
    if (!session || session.sound.muted || !window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== "function") return;
    try {
      const utterance = new window.SpeechSynthesisUtterance(text);
      utterance.lang = "en-US";
      utterance.rate = slow ? 0.68 : 0.9;
      window.speechSynthesis.speak(utterance);
    } catch {
      // Speech synthesis is optional and varies by browser.
    }
  }

  function fitCanvas(canvas) {
    const context = canvas.getContext("2d");
    if (!context) return null;
    const width = Math.max(1, canvas.clientWidth || canvas.getBoundingClientRect().width);
    const height = Math.max(1, canvas.clientHeight || canvas.getBoundingClientRect().height);
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    const pixelWidth = Math.max(1, Math.round(width * ratio));
    const pixelHeight = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    return { context, width, height };
  }

  function write(text) {
    session.lines.push(...String(text).split("\n"));
    if (session.lines.length > 200) session.lines.splice(0, session.lines.length - 200);
    consoleText.textContent = `${session.lines.join("\n")}\n`;
    consolePanel.scrollTop = consolePanel.scrollHeight;
  }

  function drawMainProgress() {
    const canvas = fitCanvas(progressCanvas);
    if (!canvas) return;
    canvas.context.fillStyle = GREEN;
    canvas.context.fillRect(0, 0, canvas.width * session.progress / 100, canvas.height);
  }

  function drawMatrix() {
    const canvas = fitCanvas(matrixCanvas);
    if (!canvas) return;
    const { context: ctx, width, height } = canvas;
    const size = 16;
    const columns = Math.max(1, Math.floor(width / size));
    if (session.drops.length !== columns) {
      session.drops = Array.from({ length: columns }, () => randomInt(-height, 0));
    }
    const colors = ["#ccffdd", GREEN, GREEN, DIM, DIM, DARK, DARK];
    ctx.font = '11px Consolas, "Courier New", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let column = 0; column < session.drops.length; column += 1) {
      const y = session.drops[column];
      for (let trail = 0; trail < colors.length; trail += 1) {
        ctx.fillStyle = colors[trail];
        ctx.fillText(choose("01ABCDEF#$%&@<>*+="), column * size + 8, y - trail * size);
      }
      session.drops[column] = y - 7 * size < height ? y + size : randomInt(-Math.floor(height / 2), 0);
    }
  }

  function drawRadar() {
    const canvas = fitCanvas(radarCanvas);
    if (!canvas) return;
    const { context: ctx, width, height } = canvas;
    const centerX = width / 2;
    const centerY = height / 2;
    const radius = Math.max(10, Math.min(width, height) / 2 - 12);
    ctx.strokeStyle = DIM;
    ctx.lineWidth = 1;
    for (const scale of [1, 0.66, 0.33]) {
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius * scale, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = DARK;
    ctx.beginPath();
    ctx.moveTo(centerX - radius, centerY);
    ctx.lineTo(centerX + radius, centerY);
    ctx.moveTo(centerX, centerY - radius);
    ctx.lineTo(centerX, centerY + radius);
    ctx.stroke();

    session.angle = (session.angle + 6) % 360;
    const radians = session.angle * Math.PI / 180;
    ctx.strokeStyle = GREEN;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(centerX, centerY);
    ctx.lineTo(centerX + radius * Math.cos(radians), centerY + radius * Math.sin(radians));
    ctx.stroke();

    if (Math.random() < 0.08) session.blips.push([randomFloat(0, Math.PI * 2), randomFloat(0.2, 0.95), 25]);
    for (const blip of session.blips) {
      const x = centerX + radius * blip[1] * Math.cos(blip[0]);
      const y = centerY + radius * blip[1] * Math.sin(blip[0]);
      ctx.fillStyle = RED;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
      blip[2] -= 1;
    }
    session.blips = session.blips.filter((blip) => blip[2] > 0);
    ctx.fillStyle = GREEN;
    ctx.font = '10px Consolas, "Courier New", monospace';
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("TARGET TRACKER", 8, 8);
  }

  function drawPopup(text, color) {
    popup.textContent = `\n  ${text}  \n`;
    popup.classList.toggle("is-red", color === RED);
    popup.hidden = false;
  }

  function closePopup() {
    if (!session) return;
    if (session.popupTimer) window.clearTimeout(session.popupTimer);
    session.popupTimer = 0;
    popup.hidden = true;
    session.paused = false;
  }

  function showPopup(text, color, soundName, milliseconds) {
    if (session.screen) {
      session.paused = false;
      return;
    }
    drawPopup(text, color);
    session.sound.play(soundName, true);
    session.popupTimer = window.setTimeout(closePopup, milliseconds);
  }

  function closeScreen() {
    if (!session) return;
    session.screen = null;
    screenHost.replaceChildren();
    screenHost.hidden = true;
  }

  function beginScreen(title, red = false) {
    closeScreen();
    const card = document.createElement("section");
    card.className = `gt-screen-card${red ? " is-red" : ""}`;
    card.setAttribute("aria-label", title);
    const header = document.createElement("header");
    header.className = "gt-screen-header";
    const heading = document.createElement("h2");
    heading.className = "gt-screen-title";
    heading.textContent = title;
    const close = document.createElement("button");
    close.className = "gt-screen-close";
    close.type = "button";
    close.setAttribute("aria-label", "Close terminal panel");
    close.textContent = "×";
    close.addEventListener("click", () => {
      closeScreen();
      closeButton.focus({ preventScroll: true });
    });
    header.append(heading, close);
    const content = document.createElement("div");
    content.className = "gt-screen-content";
    card.append(header, content);
    screenHost.replaceChildren(card);
    screenHost.hidden = false;
    session.screen = { card, heading, content, red, nextTick: 0, tick: 0, type: "static" };
    return session.screen;
  }

  function appendLabel(parent, className, text) {
    const label = document.createElement("p");
    label.className = className;
    label.textContent = text;
    parent.append(label);
    return label;
  }

  function screenSimple(title, icon, footer, color, soundName, spokenText, red = false) {
    const screen = beginScreen(title, red);
    const iconLabel = document.createElement("div");
    iconLabel.className = "gt-screen-icon";
    iconLabel.style.color = color;
    iconLabel.textContent = icon;
    const footerLabel = document.createElement("p");
    footerLabel.className = "gt-screen-footer";
    footerLabel.style.color = color;
    footerLabel.textContent = footer;
    screen.content.append(iconLabel, footerLabel);
    session.sound.play(soundName, true);
    speak(spokenText);
    if (red) {
      screen.type = "flash";
      screen.interval = 350;
      screen.nextTick = 0;
    }
  }

  function screenTopSecret() {
    const screen = beginScreen("CLASSIFIED", true);
    const box = document.createElement("div");
    box.className = "gt-classified-box";
    box.textContent = "  TOP SECRET  ";
    const caption = appendLabel(screen.content, "gt-classified-caption", "AUTHORIZED PERSONNEL ONLY");
    screen.content.insertBefore(box, caption);
    screen.type = "flash";
    screen.interval = 350;
    screen.nextTick = 0;
    session.sound.play("alarm", true);
    speak("Top secret. Authorized personnel only.");
  }

  function addScreenCanvas(screen) {
    const canvas = document.createElement("canvas");
    canvas.className = "gt-screen-canvas";
    screen.content.append(canvas);
    screen.canvas = canvas;
    return canvas;
  }

  function screenConnect() {
    const screen = beginScreen("ESTABLISHING CONNECTION");
    addScreenCanvas(screen);
    screen.type = "connect";
    screen.interval = 40;
    screen.nextTick = 0;
    screen.t = 0;
    speak("Establishing secure satellite connection. Please stand by.");
  }

  function screenProgress(title, icon, doneText, red = false, spokenText = "") {
    const screen = beginScreen(title, red);
    const iconLabel = document.createElement("div");
    iconLabel.className = "gt-screen-icon small";
    iconLabel.style.color = red ? RED : GREEN;
    iconLabel.textContent = icon;
    const barWrap = document.createElement("div");
    barWrap.className = "gt-screen-bar-wrap";
    barWrap.style.color = red ? RED : GREEN;
    const bar = document.createElement("canvas");
    bar.className = "gt-screen-bar";
    barWrap.append(bar);
    const percent = appendLabel(screen.content, "gt-screen-percent", "0%");
    screen.content.append(iconLabel, barWrap);
    screen.content.append(percent);
    screen.type = "progress";
    screen.interval = 100;
    screen.nextTick = 0;
    screen.progress = 0;
    screen.doneText = doneText;
    screen.bar = bar;
    screen.percent = percent;
    if (red) session.sound.play("alarm", true);
    if (spokenText) speak(spokenText);
  }

  function drawScreenProgress(screen) {
    const canvas = fitCanvas(screen.bar);
    if (!canvas) return;
    canvas.context.fillStyle = screen.red ? RED : GREEN;
    canvas.context.fillRect(0, 0, canvas.width * screen.progress / 100, canvas.height);
  }

  function screenDestruct() {
    const screen = beginScreen("SELF DESTRUCT", true);
    const number = document.createElement("div");
    number.className = "gt-countdown";
    number.textContent = "599";
    const caption = appendLabel(screen.content, "gt-countdown-caption", "SEQUENCE ENGAGED");
    screen.content.append(number, caption);
    screen.type = "destruct";
    screen.interval = 1000;
    screen.nextTick = 0;
    screen.number = number;
    screen.count = 599;
    session.sound.play("alarm", true);
    speak("Warning. Self destruct sequence engaged.");
  }

  function screenNeural() {
    const screen = beginScreen("NEURAL NETWORK TRACING");
    addScreenCanvas(screen);
    screen.type = "neural";
    screen.interval = 50;
    screen.nextTick = 0;
    screen.points = Array.from({ length: 26 }, () => [
      randomFloat(20, 520), randomFloat(20, 280), randomFloat(-3, 3), randomFloat(-3, 3),
    ]);
    speak("Tracing neural network.");
  }

  function screenCompile() {
    const screen = beginScreen("COMPILING CODE");
    addScreenCanvas(screen);
    screen.type = "compile";
    screen.interval = 70;
    screen.nextTick = 0;
    screen.drops = Array.from({ length: 34 }, () => randomInt(-20, 0));
    speak("Compiling exploit code.");
  }

  function screenTraffic() {
    const screen = beginScreen("LIVE TRAFFIC");
    addScreenCanvas(screen);
    screen.type = "traffic";
    screen.interval = 140;
    screen.nextTick = 0;
    screen.values = Array.from({ length: 36 }, () => randomFloat(30, 270));
    speak("Monitoring network traffic.");
  }

  function openScreen(number) {
    session.sound.play("beep", true);
    switch (number) {
      case 0:
        screenConnect();
        break;
      case 1:
        screenSimple("PERMISSION GRANTED", "🔓", "ACCESS GRANTED", GREEN, "granted", "Permission granted. Welcome, agent.");
        break;
      case 2:
        screenSimple("ACCESS DENIED", "✖", "INTRUDER ALERT", RED, "denied", "Access denied. Intruder alert.", true);
        break;
      case 3:
        screenProgress("INSTALLING MALWARE", "☠", "MALWARE INSTALLED", true, "Warning. Installing malware.");
        break;
      case 4:
        screenDestruct();
        break;
      case 5:
        screenNeural();
        break;
      case 6:
        screenCompile();
        break;
      case 7:
        screenTraffic();
        break;
      case 8:
        screenProgress("DOWNLOADING CONFIDENTIAL DATA", "📁", "DOWNLOAD COMPLETE", false, "Opening top secret files. Downloading confidential data.");
        break;
      case 9:
        screenTopSecret();
        break;
      default:
        break;
    }
  }

  function drawConnection(screen) {
    const canvas = fitCanvas(screen.canvas);
    if (!canvas) return;
    const { context: ctx, width, height } = canvas;
    ctx.scale(width / 540, height / 300);
    const t = screen.t;
    screen.t += 1;
    const centerX = 270;
    const centerY = 140;
    const radius = 95;
    ctx.strokeStyle = DIM;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1;
    for (let index = 0; index < 6; index += 1) {
      const ellipseRadius = Math.max(2, Math.abs(Math.cos(t / 30 + index * 0.52)) * radius);
      ctx.beginPath();
      ctx.ellipse(centerX, centerY, ellipseRadius, radius, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const latitude of [-0.5, 0, 0.5]) {
      const dy = radius * Math.sin(latitude);
      const dx = radius * Math.cos(latitude);
      ctx.beginPath();
      ctx.moveTo(centerX - dx, centerY + dy);
      ctx.lineTo(centerX + dx, centerY + dy);
      ctx.stroke();
    }
    ctx.fillStyle = GREEN;
    ctx.strokeStyle = GREEN;
    ctx.setLineDash([4, 6]);
    for (let index = 0; index < 3; index += 1) {
      const angle = t / 45 + index * 2.1;
      const satelliteX = centerX + 165 * Math.cos(angle);
      const satelliteY = centerY + 105 * Math.sin(angle);
      ctx.fillRect(satelliteX - 20, satelliteY - 4, 14, 8);
      ctx.fillRect(satelliteX + 6, satelliteY - 4, 14, 8);
      ctx.fillRect(satelliteX - 6, satelliteY - 7, 12, 14);
      ctx.beginPath();
      ctx.moveTo(satelliteX, satelliteY);
      ctx.lineTo(centerX, centerY);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const message = t < 120 ? `SYNCING SATELLITES${".".repeat(Math.floor(t / 8) % 4)}` : "CONNECTION ESTABLISHED";
    ctx.fillStyle = GREEN;
    ctx.font = '700 14px Consolas, "Courier New", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(message, 270, 275);
    if (t === 120) {
      screen.heading.textContent = "CONNECTION ESTABLISHED";
      session.sound.play("granted", true);
      speak("Connection established.");
    } else if (t < 120 && t % 30 === 0) {
      session.sound.play("beep");
    }
  }

  function drawNeural(screen) {
    const canvas = fitCanvas(screen.canvas);
    if (!canvas) return;
    const { context: ctx, width, height } = canvas;
    ctx.scale(width / 540, height / 300);
    for (const point of screen.points) {
      point[0] += point[2];
      point[1] += point[3];
      if (point[0] < 10 || point[0] > 530) point[2] *= -1;
      if (point[1] < 10 || point[1] > 290) point[3] *= -1;
    }
    ctx.strokeStyle = DIM;
    for (let first = 0; first < screen.points.length; first += 1) {
      for (let second = first + 1; second < screen.points.length; second += 1) {
        const a = screen.points[first];
        const b = screen.points[second];
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 110) {
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(b[0], b[1]);
          ctx.stroke();
        }
      }
    }
    ctx.fillStyle = GREEN;
    for (const point of screen.points) {
      ctx.beginPath();
      ctx.arc(point[0], point[1], 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawCompile(screen) {
    const canvas = fitCanvas(screen.canvas);
    if (!canvas) return;
    const { context: ctx, width, height } = canvas;
    ctx.scale(width / 540, height / 300);
    const colors = ["#ccffdd", GREEN, GREEN, DIM, DARK];
    ctx.font = '11px Consolas, "Courier New", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let column = 0; column < screen.drops.length; column += 1) {
      const y = screen.drops[column];
      for (let trail = 0; trail < colors.length; trail += 1) {
        ctx.fillStyle = colors[trail];
        ctx.fillText(choose("01ABCDEF<>/{}[];="), column * 16 + 8, (y - trail) * 16);
      }
      screen.drops[column] = (y - 5) * 16 < 300 ? y + 1 : randomInt(-12, 0);
    }
  }

  function drawTraffic(screen) {
    const canvas = fitCanvas(screen.canvas);
    if (!canvas) return;
    const { context: ctx, width, height } = canvas;
    ctx.scale(width / 540, height / 300);
    screen.values.shift();
    screen.values.push(randomFloat(30, 270));
    ctx.strokeStyle = DARK;
    for (let x = 0; x <= 540; x += 45) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 300);
      ctx.stroke();
    }
    for (let y = 0; y <= 300; y += 30) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(540, y);
      ctx.stroke();
    }
    ctx.strokeStyle = GREEN;
    ctx.lineWidth = 3;
    ctx.beginPath();
    screen.values.forEach((value, index) => {
      const x = index * 540 / 35;
      if (index === 0) ctx.moveTo(x, value);
      else ctx.lineTo(x, value);
    });
    ctx.stroke();
  }

  function tickScreen(now) {
    const screen = session.screen;
    if (!screen || now < screen.nextTick) return;
    screen.nextTick = now + (screen.interval || 50);
    screen.tick += 1;
    switch (screen.type) {
      case "flash":
        screen.card.classList.toggle("is-flashing", screen.tick % 2 === 1);
        break;
      case "connect":
        drawConnection(screen);
        break;
      case "progress":
        screen.progress = Math.min(100, screen.progress + randomFloat(1, 3.5));
        drawScreenProgress(screen);
        screen.percent.textContent = `${Math.floor(screen.progress)}%`;
        if (screen.progress >= 100) {
          screen.heading.textContent = screen.doneText;
          session.sound.play(screen.red ? "alarm" : "granted", true);
          speak(screen.doneText);
          screen.type = "static";
        }
        break;
      case "destruct":
        if (screen.count > 0) {
          screen.count -= 1;
          screen.number.textContent = String(screen.count);
          session.sound.play("beep");
        }
        break;
      case "neural":
        drawNeural(screen);
        break;
      case "compile":
        drawCompile(screen);
        break;
      case "traffic":
        drawTraffic(screen);
        break;
      default:
        break;
    }
  }

  function finishStep() {
    write(`\n===== ${STEPS[session.step]}: COMPLETE =====\n`);
    session.progress = 0;
    session.step += 1;
    if (session.step === STEPS.length) {
      session.step = 0;
      session.paused = true;
      showPopup("ACCESS GRANTED", GREEN, "granted", 4000);
    } else if (session.step === 2) {
      session.paused = true;
      showPopup("⚠ INTRUSION DETECTED ⚠", RED, "alarm", 2200);
    } else {
      session.sound.play("beep", true);
    }
  }

  function frame(now) {
    if (!session) return;
    if (document.hidden) {
      session.animation = 0;
      return;
    }
    if (now >= session.nextMatrix) {
      drawMatrix();
      session.nextMatrix = now + 80;
    }
    if (now >= session.nextRadar) {
      drawRadar();
      session.nextRadar = now + 50;
    }
    if (now >= session.nextType) {
      if (!session.paused) {
        write(fakeLine());
        if (Math.random() < 0.6 && !session.screen) session.sound.play("key");
      }
      session.nextType = now + randomInt(60, 220);
    }
    if (now >= session.nextProgress) {
      if (!session.paused) {
        session.progress = Math.min(100, session.progress + randomFloat(0.5, 3.5));
        statusLabel.textContent = `> ${STEPS[session.step]} ... ${Math.floor(session.progress)}%`;
        drawMainProgress();
        if (session.progress >= 100) finishStep();
      }
      session.nextProgress = now + 120;
    }
    tickScreen(now);
    session.animation = window.requestAnimationFrame(frame);
  }

  function onVisibilityChange() {
    if (!session) return;
    if (document.hidden) {
      if (session.animation) window.cancelAnimationFrame(session.animation);
      session.animation = 0;
    } else if (!session.animation) {
      session.animation = window.requestAnimationFrame(frame);
    }
  }

  function restart() {
    closePopup();
    closeScreen();
    session.step = 0;
    session.progress = 0;
    session.sound.play("boot", true);
  }

  function toggleFullscreen() {
    try {
      const change = document.fullscreenElement
        ? document.exitFullscreen?.()
        : root.requestFullscreen?.();
      if (change && typeof change.catch === "function") change.catch(() => {});
    } catch {
      // The page remains in its full-viewport overlay when fullscreen is unavailable.
    }
  }

  function onKeydown(event) {
    if (!session) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeTerminal();
    } else if (event.key === "F11") {
      event.preventDefault();
      toggleFullscreen();
    } else if (event.key.toLowerCase() === "m") {
      event.preventDefault();
      session.sound.muted = !session.sound.muted;
    } else if (event.code === "Space" || event.key === " ") {
      event.preventDefault();
      restart();
    } else if (/^[0-9]$/.test(event.key)) {
      event.preventDefault();
      openScreen(Number(event.key));
    }
  }

  function openTerminal() {
    if (session) return;
    const html = document.documentElement;
    const body = document.body;
    const scrollStyle = { html: html.style.overflow, body: body.style.overflow };
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    root.hidden = false;
    root.setAttribute("aria-hidden", "false");
    session = {
      lines: [],
      drops: [],
      step: 0,
      progress: 0,
      paused: false,
      popupTimer: 0,
      bootTimer: 0,
      animation: 0,
      nextType: 0,
      nextMatrix: 0,
      nextRadar: 0,
      nextProgress: 0,
      angle: 0,
      blips: [],
      screen: null,
      scrollStyle,
      sound: createSound(),
    };
    consoleText.textContent = "";
    statusLabel.textContent = "";
    popup.hidden = true;
    screenHost.replaceChildren();
    screenHost.hidden = true;
    document.addEventListener("keydown", onKeydown);
    document.addEventListener("visibilitychange", onVisibilityChange);
    session.sound.play("boot", true);
    session.bootTimer = window.setTimeout(() => speak("Welcome back... hacker.", true), 500);
    session.animation = window.requestAnimationFrame(frame);
    closeButton.focus({ preventScroll: true });
    try {
      const request = root.requestFullscreen?.();
      if (request && typeof request.catch === "function") request.catch(() => {});
    } catch {
      // Fullscreen is browser-controlled; the overlay itself still covers the page.
    }
  }

  function closeTerminal() {
    if (!session) return;
    const ending = session;
    session = null;
    document.removeEventListener("keydown", onKeydown);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (ending.animation) window.cancelAnimationFrame(ending.animation);
    if (ending.bootTimer) window.clearTimeout(ending.bootTimer);
    if (ending.popupTimer) window.clearTimeout(ending.popupTimer);
    ending.sound.close();
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    popup.hidden = true;
    screenHost.replaceChildren();
    screenHost.hidden = true;
    root.hidden = true;
    root.setAttribute("aria-hidden", "true");
    document.documentElement.style.overflow = ending.scrollStyle.html;
    document.body.style.overflow = ending.scrollStyle.body;
    if (document.fullscreenElement && (document.fullscreenElement === root || root.contains(document.fullscreenElement))) {
      try {
        const exit = document.exitFullscreen?.();
        if (exit && typeof exit.catch === "function") exit.catch(() => {});
      } catch {
        // Closing the overlay still works if browser fullscreen cannot be exited programmatically.
      }
    }
    trigger.focus({ preventScroll: true });
  }

  trigger.addEventListener("click", openTerminal);
  closeButton.addEventListener("click", closeTerminal);
})();