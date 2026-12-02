'use strict';

// Windows-only desktop-layer owner attachment so `desktop` window behavior
// stays visible on the desktop when the user presses Win+D ("Show Desktop"),
// while remaining below normal application windows in Z-order.
//
// Uses GWLP_HWNDPARENT (-8) to set the window's owner (not child parent) to
// the desktop icon host (Progman or the WorkerW containing SHELLDLL_DefView).
// Owned top-level windows rise with their owner on Win+D without breaking
// frameless DWM rounded corners, acrylic/mica backdrops, or WebContentsView.

const GWLP_HWNDPARENT = -8;
const HWND_TOP = 0n;
const HWND_BOTTOM = 1n;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOACTIVATE = 0x0010;
const SWP_FLAGS = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;

let user32Api = null;
const desktopPinnedWindows = new WeakSet();

function loadUser32() {
  if (user32Api !== null) return user32Api;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    let SetWindowLongPtr;
    try {
      SetWindowLongPtr = user32.func('uintptr_t __stdcall SetWindowLongPtrW(uintptr_t hwnd, int nIndex, uintptr_t dwNewLong)');
    } catch {
      SetWindowLongPtr = user32.func('uintptr_t __stdcall SetWindowLongW(uintptr_t hwnd, int nIndex, uintptr_t dwNewLong)');
    }
    user32Api = {
      FindWindowW: user32.func('uintptr_t __stdcall FindWindowW(str16 lpClassName, str16 lpWindowName)'),
      FindWindowExW: user32.func('uintptr_t __stdcall FindWindowExW(uintptr_t hWndParent, uintptr_t hWndChildAfter, str16 lpszClass, str16 lpszWindow)'),
      SetWindowLongPtr,
      SetWindowPos: user32.func('bool __stdcall SetWindowPos(uintptr_t hwnd, uintptr_t hWndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)')
    };
  } catch {
    user32Api = false;
  }
  return user32Api;
}

function hwndOf(win) {
  const buf = win.getNativeWindowHandle();
  return buf.length >= 8 ? buf.readBigUInt64LE() : BigInt(buf.readUInt32LE());
}

function findDesktopOwnerHwnd(api) {
  const progman = BigInt(api.FindWindowW('Progman', null) || 0);
  if (progman !== 0n) {
    const defView = BigInt(api.FindWindowExW(progman, 0n, 'SHELLDLL_DefView', null) || 0);
    if (defView !== 0n) return progman;
  }
  let worker = 0n;
  for (let i = 0; i < 64; i += 1) {
    worker = BigInt(api.FindWindowExW(0n, worker, 'WorkerW', null) || 0);
    if (worker === 0n) break;
    const defView = BigInt(api.FindWindowExW(worker, 0n, 'SHELLDLL_DefView', null) || 0);
    if (defView !== 0n) return worker;
  }
  return progman;
}

function syncWindowsDesktopLayer(win, enabled) {
  if (process.platform !== 'win32') return false;
  if (!win || win.isDestroyed?.() || typeof win.getNativeWindowHandle !== 'function') return false;
  const api = loadUser32();
  if (!api) return false;
  try {
    const hwnd = hwndOf(win);
    if (enabled) {
      const owner = findDesktopOwnerHwnd(api);
      if (owner !== 0n) {
        api.SetWindowLongPtr(hwnd, GWLP_HWNDPARENT, owner);
        desktopPinnedWindows.add(win);
      }
      api.SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_FLAGS);
      return owner !== 0n;
    }
    if (desktopPinnedWindows.has(win)) {
      api.SetWindowLongPtr(hwnd, GWLP_HWNDPARENT, 0n);
      api.SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_FLAGS);
      desktopPinnedWindows.delete(win);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

module.exports = {
  syncWindowsDesktopLayer
};
