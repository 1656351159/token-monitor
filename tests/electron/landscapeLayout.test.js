'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.join(__dirname, '..', '..');

function read(...parts) {
  return fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');
}

test('main window defaults to landscape bounds and supports wide max limits', () => {
  const main = read('src', 'electron', 'main.js');
  const slice = main.slice(main.indexOf('const DEFAULT_WINDOW ='), main.indexOf('const ZOOM_LIMITS ='));
  const context = vm.createContext({});
  const result = vm.runInContext(`${slice}\n({ DEFAULT_WINDOW, WINDOW_LIMITS })`, context);
  assert.ok(result.DEFAULT_WINDOW.width >= 1200, 'DEFAULT_WINDOW should be landscape wide for embedded dashboard');
  assert.ok(result.DEFAULT_WINDOW.height >= 760, 'DEFAULT_WINDOW height should fit desktop workspace');
  assert.ok(result.WINDOW_LIMITS.maxWidth >= 2000, 'WINDOW_LIMITS.maxWidth should allow ultrawide resizing');
  assert.doesNotMatch(main, /ipcMain\.handle\('window:toggleLayoutMode'/);
  assert.match(main, /ipcMain\.on\('dashboard:setEmbeddedBounds'/);
  assert.match(main, /ipcMain\.on\('dashboard:setEmbeddedControl'/);
  assert.match(main, /syncWindowsDesktopLayer/);
  assert.match(main, /function isDashboardWebContents\(/);
});

test('preload exposes setEmbeddedDashboardBounds and setEmbeddedDashboardControl without toggleLayoutMode', () => {
  const preload = read('src', 'electron', 'preload.js');
  assert.doesNotMatch(preload, /toggleLayoutMode:/);
  assert.match(preload, /setEmbeddedDashboardBounds:\s*\(payload\)\s*=>\s*ipcRenderer\.send\('dashboard:setEmbeddedBounds',\s*payload\)/);
  assert.match(preload, /setEmbeddedDashboardControl:\s*\(payload\)\s*=>\s*ipcRenderer\.send\('dashboard:setEmbeddedControl',\s*payload\)/);
  assert.match(preload, /onControl:\s*\(callback\)\s*=>/);
});

test('renderer index.html includes left sidebar, workspace container, dashboard view tabs, home dashboard slot, and settings modal chrome without layoutModeButton', () => {
  const html = read('src', 'electron', 'renderer', 'index.html');
  assert.doesNotMatch(html, /id="layoutModeButton"/);
  for (const id of [
    'dashboardViewTabs',
    'settingsBackdrop',
    'settingsModalHeader',
    'settingsCloseButton',
    'settingsModalNav',
    'sideNav',
    'sideNavItems',
    'sideNavFooter',
    'homeDashboardSlot'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `missing #${id} in index.html`);
  }
  assert.match(html, /<nav id="dashboardViewTabs"[\s\S]*<nav id="periodTabs"/);
  assert.match(html, /<div class="workspace-main">[\s\S]*<section class="total-panel">[\s\S]*<div id="homeDashboardSlot"[\s\S]*<div id="sessionPagerHost"/);
});

test('renderer app.js opens dashboard in-page via embeddedDashboardActive and unifies period labels', () => {
  const app = read('src', 'electron', 'renderer', 'app.js');
  assert.match(app, /let embeddedDashboardActive = true;/);
  assert.match(app, /function setEmbeddedDashboardActive\(/);
  assert.match(app, /if \(!isWideLayout\(\) \|\| !embeddedDashboardActive \|\| customMonitorPage\) return false;/);
  assert.match(app, /const LANDSCAPE_SIDEBAR_VIEWS = \['session', 'model', 'project', 'limits'\];/);
  assert.match(app, /function periodTabText\(/);
  assert.doesNotMatch(app, /layoutModeButton/);
});

test('styles.css and dashboard.css define landscape, enlarged period tabs, modal, and embedded dashboard rules', () => {
  const css = read('src', 'electron', 'renderer', 'styles.css');
  assert.match(css, /\.workspace-main\s*\{\s*display:\s*contents;\s*\}/);
  const wideStart = css.indexOf('@media (min-width: 720px)');
  assert.ok(wideStart >= 0, 'expected @media (min-width: 720px) landscape block');
  const wideCss = css.slice(wideStart);
  for (const selector of [
    '.side-nav',
    '.side-nav-dashboard-icon',
    '.workspace-main',
    '.settings-backdrop',
    '.settings-modal-header',
    '.settings-modal-nav',
    '.home-dashboard-slot',
    '.workspace-main > :not(#homeDashboardSlot)',
    '.title-controls .custom-period-tabs > .tab'
  ]) {
    assert.ok(wideCss.includes(selector), `expected ${selector} inside @media (min-width: 720px)`);
  }
  const dashCss = read('src', 'electron', 'renderer', 'dashboard', 'dashboard.css');
  assert.ok(dashCss.includes('html.dash-embedded'), 'expected html.dash-embedded styles in dashboard.css');
  assert.ok(dashCss.includes('html.dash-embedded .dash-header-actions'), 'expected duplicate dashboard header actions hidden when embedded');
});
