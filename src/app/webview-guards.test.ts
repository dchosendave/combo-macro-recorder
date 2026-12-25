import { describe, it, expect } from "vitest"
import { installWebviewGuards, isBrowserShortcut } from "./webview-guards"

const key = (k: string, mods: Partial<Record<"ctrlKey" | "shiftKey" | "altKey" | "metaKey", boolean>> = {}) =>
  ({ key: k, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods })

describe("isBrowserShortcut", () => {
  it("blocks reload, print, find, history, and devtools shortcuts", () => {
    expect(isBrowserShortcut(key("F5"))).toBe(true)
    expect(isBrowserShortcut(key("r", { ctrlKey: true }))).toBe(true)
    expect(isBrowserShortcut(key("R", { ctrlKey: true, shiftKey: true }))).toBe(true)
    expect(isBrowserShortcut(key("p", { ctrlKey: true }))).toBe(true)
    expect(isBrowserShortcut(key("f", { ctrlKey: true }))).toBe(true)
    expect(isBrowserShortcut(key("I", { ctrlKey: true, shiftKey: true }))).toBe(true)
    expect(isBrowserShortcut(key("ArrowLeft", { altKey: true }))).toBe(true)
  })

  it("keeps app and editing shortcuts", () => {
    for (const k of ["s", "o", "n", "z", "y", "c", "v", "x", "a"]) {
      expect(isBrowserShortcut(key(k, { ctrlKey: true }))).toBe(false)
    }
    expect(isBrowserShortcut(key("S", { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isBrowserShortcut(key("Tab", { ctrlKey: true }))).toBe(false)
    expect(isBrowserShortcut(key("F6"))).toBe(false)
    expect(isBrowserShortcut(key("r"))).toBe(false)
  })
})

describe("installWebviewGuards", () => {
  it("prevents reload and the page context menu but not text-field menus", () => {
    const dispose = installWebviewGuards(window)
    const reload = new KeyboardEvent("keydown", { key: "F5", cancelable: true })
    window.dispatchEvent(reload)
    expect(reload.defaultPrevented).toBe(true)

    const div = document.createElement("div")
    const input = document.createElement("input")
    document.body.append(div, input)
    const pageMenu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    div.dispatchEvent(pageMenu)
    expect(pageMenu.defaultPrevented).toBe(true)
    const inputMenu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
    input.dispatchEvent(inputMenu)
    expect(inputMenu.defaultPrevented).toBe(false)

    dispose()
    const after = new KeyboardEvent("keydown", { key: "F5", cancelable: true })
    window.dispatchEvent(after)
    expect(after.defaultPrevented).toBe(false)
    div.remove()
    input.remove()
  })
})
