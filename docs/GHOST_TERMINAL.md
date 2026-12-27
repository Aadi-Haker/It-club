# GHOST Terminal

## Browser simulation

The Terminal-inspired UI button is available on the homepage to all visitors. Selecting it opens a full-screen overlay above the page and requests browser fullscreen. The browser port follows the panels, copy, colors, keyboard controls, animation intervals, alerts, sounds, and ten numbered screens in [`ghost_terminal_v2.py`](../ghost_terminal_v2.py).

This is a visual simulation only. It generates fictional terminal lines and graphics locally; it does not make terminal-related network requests, execute commands, evaluate user input, or inspect visitor data. The separate finite WebSocket demo is not used by this page.

## Controls

- `0`–`9`: open the corresponding in-window panel.
- `Esc`: close the whole terminal overlay.
- `F11`: toggle browser fullscreen when supported.
- `M`: mute or unmute synthesized sound and subsequent speech.
- `Space`: restart the simulated sequence.
- The visible `×` button closes the terminal; an inner panel has its own `×` to dismiss that panel.

Closing the terminal cancels its animation frame, timers, active Web Audio oscillators, and browser speech, restores page scrolling, exits fullscreen when possible, and returns focus to the trigger. Reopening creates a fresh session.

## Browser differences

The browser and Python versions are visually and behaviorally aligned, but browsers cannot guarantee the exact desktop experience: speech voice availability and pronunciation depend on the browser and operating system; Web Audio playback depends on browser audio policy and output hardware; font/emoji rendering varies by platform; and browser fullscreen requires a user gesture and may be unavailable or behave differently on some mobile browsers. If fullscreen is denied, the overlay still covers the viewport. The layout scales down to fit narrow and short screens.

`ghost_terminal_v2.py` is retained as the source reference; the website does not start a Python/Tkinter process. Use the [local website instructions](../README.md#how-to-run-the-website-locally-windows--powershell) to open the homepage.