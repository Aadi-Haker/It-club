# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: code-lab.spec.ts >> keeps the normal page CSP strict and scopes runner worker/WASM policy to its isolated route
- Location: e2e/code-lab.spec.ts:129:1

# Error details

```
Error: expect(locator).toHaveText(expected) failed

Locator:  locator('.runner-connection')
Expected: "Runner ready"
Received: "Preparing runner…"
Timeout:  10000ms

Call log:
  - Expect "toHaveText" locator('.runner-connection') with timeout 10000ms
  - waiting for locator('.runner-connection')
    6 × locator resolved to <span class="runner-connection">Preparing runner…</span>
      - unexpected value "Preparing runner…"

```

```yaml
- text: Preparing runner…
```

```
Tearing down "context" exceeded the test timeout of 30000ms.
```