'use strict';
'require dom';
'require form';
'require fs';
'require poll';
'require rpc';
'require session';
'require uci';
'require ui';
'require view';

var LOG_PATH = '/var/log/vlmcsd.log';
var STYLE_ID = 'vlmcsd-app-style';
var TOAST_ID = 'vlmcsd-toast';
var POLL_INTERVAL = 5;
var TRANSIENT_MS = 4500;
var MENU_RESET_BOUND_KEY = '__vlmcsdMenuResetBound';
var NAV_PATH = '/cgi-bin/luci/admin/services/vlmcsd';

var callServiceList = rpc.declare({
	object: 'service',
	method: 'list',
	params: ['name'],
	expect: { '': {} }
});

function createRequestGate() {
	var seq = 0;
	return {
		next: function () {
			seq += 1;
			return seq;
		},
		isLatest: function (ticket) {
			return ticket === seq;
		},
		invalidate: function () {
			seq += 1;
		}
	};
}

function stripAnsi(text) {
	return String(text || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
}

function isFileNotFound(err) {
	if (!err)
		return false;
	var msg = String(err.message || err);
	return err.code === 4 || /not found|no such file|ENOENT/i.test(msg);
}

function isReloadNavigation() {
	try {
		if (typeof performance !== 'undefined' && performance.getEntriesByType) {
			var entries = performance.getEntriesByType('navigation');
			if (entries && entries.length > 0)
				return entries[0].type === 'reload';
		}
	} catch (e) {
		return false;
	}
	return false;
}

function shouldResetTabOnLoad() {
	if (isReloadNavigation())
		return false;
	try {
		if (!document.referrer)
			return true;
		var refUrl = new URL(document.referrer, window.location.origin);
		return refUrl.pathname !== window.location.pathname;
	} catch (e) {
		return true;
	}
}

function bindTopMenuTabReset() {
	if (window[MENU_RESET_BOUND_KEY])
		return;
	window[MENU_RESET_BOUND_KEY] = true;
	document.addEventListener('click', function (ev) {
		var anchor = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
		if (!anchor)
			return;
		var inHeaderNav = anchor.closest('#maincontent ul.tabs, header, nav, .main-left');
		if (!inHeaderNav)
			return;
		try {
			var targetUrl = new URL(anchor.getAttribute('href'), window.location.origin);
			if (targetUrl.pathname === window.location.pathname || targetUrl.pathname.indexOf(NAV_PATH) !== -1)
				session.setLocalData('tab', null);
		} catch (e) {
			/* ignore malformed href */
		}
	}, true);
}

function buildStyles() {
	return [
		'/* Scoped LuCI theme for luci-app-vlmcsd */',
		'#cbi-vlmcsd { background: transparent; border: none; box-shadow: none; padding: 0; }',
		'#cbi-vlmcsd > h2, #cbi-vlmcsd > .cbi-map-descr { margin: 0; }',
		'#cbi-vlmcsd .kms-title-box {',
		'  background: var(--background-color-high);',
		'  border: 1px solid var(--border-color-low);',
		'  border-radius: 10px;',
		'  padding: 14px 18px;',
		'  margin: 0 0 14px 0;',
		'  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.04);',
		'}',
		'#cbi-vlmcsd .kms-title-row {',
		'  display: flex;',
		'  align-items: center;',
		'  flex-wrap: wrap;',
		'  gap: 10px;',
		'  margin: 0;',
		'}',
		'#cbi-vlmcsd .kms-title-row > h2 {',
		'  margin: 0 !important;',
		'  padding: 0 !important;',
		'  border: none !important;',
		'  font-size: 18px;',
		'  font-weight: 600;',
		'  line-height: 1.35;',
		'  color: var(--text-color-high);',
		'}',
		'#cbi-vlmcsd .kms-title-box > .cbi-map-descr {',
		'  margin: 4px 0 0 0 !important;',
		'  padding: 0 !important;',
		'  font-size: 12.5px;',
		'  line-height: 1.45;',
		'  color: var(--text-color-medium);',
		'}',

		'/* Segmented control tab bar */',
		'#cbi-vlmcsd ul.cbi-tabmenu {',
		'  display: flex;',
		'  flex-wrap: wrap;',
		'  gap: 4px;',
		'  padding: 4px;',
		'  margin: 0 0 16px 0;',
		'  border-radius: 8px;',
		'  background: var(--background-color-medium);',
		'  background: color-mix(in srgb, var(--background-color-low) 60%, var(--background-color-high));',
		'  border: 1px solid var(--border-color-low);',
		'  background-image: none;',
		'  background-size: auto;',
		'  list-style: none;',
		'}',
		'#cbi-vlmcsd ul.cbi-tabmenu > li {',
		'  height: auto !important;',
		'  max-width: none;',
		'  margin: 0 !important;',
		'  border-radius: 6px;',
		'  border: 1px solid transparent;',
		'  background: transparent;',
		'  background-image: none;',
		'  color: var(--text-color-medium);',
		'  transition: background 0.15s ease, color 0.15s ease;',
		'}',
		'#cbi-vlmcsd ul.cbi-tabmenu > li > a {',
		'  display: block;',
		'  padding: 6px 14px;',
		'  line-height: 1.4;',
		'  font-size: 13.5px;',
		'  font-weight: 500;',
		'  border: none;',
		'  border-radius: 6px;',
		'  background: transparent;',
		'  background-image: none;',
		'  box-shadow: none;',
		'  color: inherit;',
		'  text-decoration: none;',
		'}',
		'#cbi-vlmcsd ul.cbi-tabmenu > li > a:focus-visible {',
		'  outline: 2px solid color-mix(in srgb, var(--primary-color-high) 65%, transparent);',
		'  outline-offset: -2px;',
		'}',
		'#cbi-vlmcsd ul.cbi-tabmenu > li:not(.active):not(.cbi-tab):hover {',
		'  background: var(--background-color-high);',
		'  background-image: none;',
		'  color: var(--primary-color-high);',
		'}',
		'#cbi-vlmcsd ul.cbi-tabmenu > li.active,',
		'#cbi-vlmcsd ul.cbi-tabmenu > li.cbi-tab {',
		'  background: var(--background-color-high);',
		'  background-image: none;',
		'  border-color: var(--border-color-low);',
		'  color: var(--primary-color-high);',
		'  font-weight: 600;',
		'  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);',
		'}',
		'#cbi-vlmcsd ul.cbi-tabmenu > li.active > a,',
		'#cbi-vlmcsd ul.cbi-tabmenu > li.cbi-tab > a {',
		'  background: transparent;',
		'  color: inherit;',
		'  font-weight: 600;',
		'}',
		'#cbi-vlmcsd ul.cbi-tabmenu > li.cbi-tab-disabled {',
		'  background: transparent;',
		'  background-image: none;',
		'  border-color: transparent;',
		'  color: var(--text-color-medium);',
		'  font-weight: 500;',
		'  box-shadow: none;',
		'}',
		'#cbi-vlmcsd ul.cbi-tabmenu > li.cbi-tab-disabled > a {',
		'  background: transparent;',
		'  color: inherit;',
		'  font-weight: 500;',
		'}',

		'/* Inactive tab collapse */',
		'#cbi-vlmcsd [data-tab-title]:not([data-tab-active="true"]) {',
		'  height: 0 !important;',
		'  padding: 0 !important;',
		'  margin: 0 !important;',
		'  border: none !important;',
		'  overflow: hidden !important;',
		'}',

		'/* Overview two-panel stack */',
		'#cbi-vlmcsd .kms-overview-stack {',
		'  display: flex;',
		'  flex-direction: column;',
		'  gap: 16px;',
		'}',

		'/* Outer section panel */',
		'#cbi-vlmcsd .kms-outer-box {',
		'  background: var(--background-color-medium);',
		'  background: color-mix(in srgb, var(--background-color-low) 60%, var(--background-color-high));',
		'  border: 1px solid var(--border-color-low);',
		'  border-radius: 10px;',
		'  padding: 16px;',
		'  margin: 0;',
		'}',
		'#cbi-vlmcsd .kms-panel {',
		'  background: var(--background-color-high);',
		'  border: 1px solid var(--border-color-medium);',
		'  border-radius: 8px;',
		'  padding: 16px 18px;',
		'  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.05);',
		'}',

		'/* Status header bar & toolbar */',
		'#cbi-vlmcsd .kms-header-bar {',
		'  display: flex;',
		'  align-items: center;',
		'  justify-content: space-between;',
		'  flex-wrap: wrap;',
		'  gap: 10px;',
		'  margin: 0 0 12px 0;',
		'}',
		'#cbi-vlmcsd .kms-header-left {',
		'  display: flex;',
		'  align-items: center;',
		'  flex-wrap: wrap;',
		'  gap: 8px;',
		'  min-width: 0;',
		'}',
		'#cbi-vlmcsd .kms-header-left > h3 {',
		'  margin: 0 !important;',
		'  padding: 0 !important;',
		'  border: none !important;',
		'  font-size: 15px;',
		'  font-weight: 600;',
		'  line-height: 1.4;',
		'  color: var(--text-color-high);',
		'}',
		'#cbi-vlmcsd .kms-toolbar {',
		'  display: flex;',
		'  align-items: center;',
		'  flex-wrap: wrap;',
		'  gap: 6px;',
		'}',
		'#cbi-vlmcsd .kms-toolbar > .btn {',
		'  margin: 0;',
		'  white-space: nowrap;',
		'}',
		'#cbi-vlmcsd .kms-filter-input {',
		'  min-width: 180px;',
		'  max-width: 240px;',
		'  height: 30px;',
		'  padding: 4px 10px;',
		'  font-size: 12.5px;',
		'  box-sizing: border-box;',
		'}',

		'/* Pills & dots */',
		'#cbi-vlmcsd .kms-pill {',
		'  display: inline-flex;',
		'  align-items: center;',
		'  gap: 6px;',
		'  padding: 2px 9px;',
		'  border-radius: 999px;',
		'  font-size: 11.5px;',
		'  font-weight: 600;',
		'  line-height: 1.4;',
		'  white-space: nowrap;',
		'  border: 1px solid var(--border-color-low);',
		'  background: var(--background-color-low);',
		'  color: var(--text-color-medium);',
		'}',
		'#cbi-vlmcsd .kms-badge-main {',
		'  font-size: 12px;',
		'  padding: 3px 10px;',
		'}',
		'#cbi-vlmcsd .kms-dot::before {',
		'  content: "";',
		'  display: inline-block;',
		'  width: 6px;',
		'  height: 6px;',
		'  border-radius: 50%;',
		'  background: currentColor;',
		'  flex: 0 0 auto;',
		'}',
		'#cbi-vlmcsd .kms-tone-ok {',
		'  color: var(--success-color-low);',
		'  background: rgba(var(--success-color-high-rgb), 0.12);',
		'  border-color: rgba(var(--success-color-high-rgb), 0.28);',
		'}',
		'#cbi-vlmcsd .kms-tone-info {',
		'  color: var(--primary-color-low);',
		'  background: color-mix(in srgb, var(--primary-color-high) 12%, transparent);',
		'  border-color: color-mix(in srgb, var(--primary-color-high) 26%, transparent);',
		'}',
		'#cbi-vlmcsd .kms-tone-warn {',
		'  color: var(--text-color-high);',
		'  background: rgba(var(--warn-color-high-rgb, 245, 158, 11), 0.16);',
		'  background: color-mix(in srgb, var(--warn-color-high) 20%, transparent);',
		'  border-color: color-mix(in srgb, var(--warn-color-high) 36%, transparent);',
		'}',
		'#cbi-vlmcsd .kms-tone-err {',
		'  color: var(--error-color-low);',
		'  background: rgba(var(--error-color-high-rgb), 0.12);',
		'  border-color: rgba(var(--error-color-high-rgb), 0.28);',
		'}',
		':root[data-darkmode="true"] #cbi-vlmcsd .kms-tone-ok { color: var(--success-color-high); }',
		':root[data-darkmode="true"] #cbi-vlmcsd .kms-tone-info { color: var(--primary-color-high); }',
		':root[data-darkmode="true"] #cbi-vlmcsd .kms-tone-warn { color: var(--warn-color-low); }',
		':root[data-darkmode="true"] #cbi-vlmcsd .kms-tone-err { color: var(--error-color-high); }',

		'/* Summary grid (3 columns) */',
		'#cbi-vlmcsd .kms-summary-grid {',
		'  display: grid;',
		'  grid-template-columns: repeat(3, minmax(0, 1fr));',
		'  gap: 12px;',
		'  margin: 0 0 12px 0;',
		'}',
		'#cbi-vlmcsd .kms-card {',
		'  min-height: 90px;',
		'  padding: 14px 16px;',
		'  border-radius: 8px;',
		'  border: 1px solid var(--border-color-medium);',
		'  background: var(--background-color-high);',
		'  display: flex;',
		'  flex-direction: column;',
		'  justify-content: space-between;',
		'  gap: 8px;',
		'  box-sizing: border-box;',
		'}',
		'#cbi-vlmcsd .kms-card.is-ok {',
		'  background: color-mix(in srgb, var(--success-color-high) 5%, var(--background-color-high));',
		'  border-color: color-mix(in srgb, var(--success-color-high) 24%, var(--border-color-medium));',
		'}',
		'#cbi-vlmcsd .kms-card.is-info {',
		'  background: color-mix(in srgb, var(--primary-color-high) 5%, var(--background-color-high));',
		'  border-color: color-mix(in srgb, var(--primary-color-high) 24%, var(--border-color-medium));',
		'}',
		'#cbi-vlmcsd .kms-card.is-warn {',
		'  background: color-mix(in srgb, var(--warn-color-high) 7%, var(--background-color-high));',
		'  border-color: color-mix(in srgb, var(--warn-color-high) 28%, var(--border-color-medium));',
		'}',
		'#cbi-vlmcsd .kms-card.is-err {',
		'  background: color-mix(in srgb, var(--error-color-high) 5.5%, var(--background-color-high));',
		'  border-color: color-mix(in srgb, var(--error-color-high) 24%, var(--border-color-medium));',
		'}',
		'#cbi-vlmcsd .kms-card-head {',
		'  display: flex;',
		'  align-items: center;',
		'  justify-content: space-between;',
		'  gap: 8px;',
		'}',
		'#cbi-vlmcsd .kms-card-label {',
		'  font-size: 12px;',
		'  font-weight: 600;',
		'  color: var(--text-color-medium);',
		'  min-width: 0;',
		'}',
		'#cbi-vlmcsd .kms-card-body {',
		'  display: flex;',
		'  flex-direction: column;',
		'  gap: 4px;',
		'}',
		'#cbi-vlmcsd .kms-card-foot {',
		'  display: flex;',
		'  align-items: center;',
		'  justify-content: space-between;',
		'  gap: 8px;',
		'}',
		'#cbi-vlmcsd .kms-card-foot > .kms-card-sub {',
		'  min-width: 0;',
		'  overflow: hidden;',
		'  text-overflow: ellipsis;',
		'  white-space: nowrap;',
		'}',
		'#cbi-vlmcsd .kms-card-foot > .btn {',
		'  flex: 0 0 auto;',
		'  margin: 0;',
		'  padding: 2px 10px;',
		'  font-size: 12px;',
		'  line-height: 1.5;',
		'  min-height: 26px;',
		'}',
		'#cbi-vlmcsd .kms-card-main {',
		'  font-size: 15px;',
		'  font-weight: 600;',
		'  line-height: 1.35;',
		'  color: var(--text-color-high);',
		'  text-align: left;',
		'}',
		'#cbi-vlmcsd .kms-card-sub {',
		'  font-size: 12px;',
		'  line-height: 1.4;',
		'  color: var(--text-color-medium);',
		'  text-align: left;',
		'}',

		'/* 3-state status banner (uniform 1px border, no thick left bar) */',
		'#cbi-vlmcsd .kms-status-banner {',
		'  display: flex;',
		'  align-items: center;',
		'  gap: 8px;',
		'  padding: 10px 14px;',
		'  border-radius: 6px;',
		'  border: 1px solid var(--border-color-low);',
		'  background: var(--background-color-low);',
		'  font-size: 12.5px;',
		'  line-height: 1.45;',
		'  color: var(--text-color-high);',
		'  box-sizing: border-box;',
		'}',
		'#cbi-vlmcsd .kms-status-banner.kms-tone-ok,',
		'#cbi-vlmcsd .kms-status-banner.kms-tone-info,',
		'#cbi-vlmcsd .kms-status-banner.kms-tone-warn,',
		'#cbi-vlmcsd .kms-status-banner.kms-tone-err {',
		'  border-width: 1px;',
		'  border-style: solid;',
		'}',

		'/* Detached pill header & client setup guide cards */',
		'#cbi-vlmcsd .kms-guide-section {',
		'  display: flex;',
		'  flex-direction: column;',
		'  align-items: flex-start;',
		'  gap: 0;',
		'}',
		'#cbi-vlmcsd .kms-panel-head {',
		'  display: inline-flex;',
		'  min-width: 176px;',
		'  height: 36px;',
		'  box-sizing: border-box;',
		'  align-items: center;',
		'  justify-content: space-between;',
		'  gap: 10px;',
		'  margin: 0 0 8px 0 !important;',
		'  padding: 0 14px;',
		'  border: 1px solid color-mix(in srgb, var(--primary-color-high) 24%, var(--border-color-medium));',
		'  border-radius: 8px;',
		'  background: color-mix(in srgb, var(--primary-color-high) 7%, var(--background-color-high));',
		'  font-size: 13.5px;',
		'  font-weight: 600;',
		'  color: var(--primary-color-low);',
		'  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);',
		'}',
		':root[data-darkmode="true"] #cbi-vlmcsd .kms-panel-head { color: var(--primary-color-high); }',
		'#cbi-vlmcsd .kms-guide-grid {',
		'  width: 100%;',
		'  display: grid;',
		'  grid-template-columns: repeat(2, minmax(0, 1fr));',
		'  align-items: stretch;',
		'  gap: 12px;',
		'}',
		'#cbi-vlmcsd .kms-guide-card {',
		'  background: var(--background-color-high);',
		'  border: 1px solid var(--border-color-medium);',
		'  border-radius: 8px;',
		'  overflow: hidden;',
		'  display: flex;',
		'  flex-direction: column;',
		'  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.05);',
		'}',
		'#cbi-vlmcsd .kms-guide-card-head {',
		'  display: flex;',
		'  align-items: center;',
		'  justify-content: space-between;',
		'  gap: 8px;',
		'  padding: 10px 14px;',
		'  background: color-mix(in srgb, var(--primary-color-high) 3%, var(--background-color-high));',
		'  border-bottom: 1px solid var(--border-color-low);',
		'}',
		'#cbi-vlmcsd .kms-guide-card-title {',
		'  display: flex;',
		'  align-items: center;',
		'  gap: 8px;',
		'  font-size: 13px;',
		'  font-weight: 600;',
		'  color: var(--text-color-high);',
		'}',
		'#cbi-vlmcsd .kms-guide-rows {',
		'  display: flex;',
		'  flex-direction: column;',
		'  padding: 2px 14px;',
		'}',
		'#cbi-vlmcsd .kms-cmd-row {',
		'  display: flex;',
		'  align-items: center;',
		'  justify-content: space-between;',
		'  gap: 12px;',
		'  padding: 10px 0;',
		'}',
		'#cbi-vlmcsd .kms-cmd-row + .kms-cmd-row {',
		'  border-top: 1px solid var(--border-color-low);',
		'}',
		'#cbi-vlmcsd .kms-cmd-meta {',
		'  display: flex;',
		'  flex-direction: column;',
		'  gap: 2px;',
		'  min-width: 0;',
		'}',
		'#cbi-vlmcsd .kms-cmd-title {',
		'  font-size: 13px;',
		'  font-weight: 600;',
		'  line-height: 1.35;',
		'  color: var(--text-color-high);',
		'}',
		'#cbi-vlmcsd .kms-cmd-desc {',
		'  font-size: 12px;',
		'  line-height: 1.4;',
		'  color: var(--text-color-medium);',
		'}',
		'#cbi-vlmcsd .kms-cmd-row > .btn {',
		'  flex: 0 0 auto;',
		'  margin: 0;',
		'  padding: 3px 12px;',
		'  font-size: 12px;',
		'  line-height: 1.5;',
		'  min-height: 28px;',
		'  white-space: nowrap;',
		'}',

		'/* Grouped form cards */',
		'#cbi-vlmcsd .kms-tab-grouped {',
		'  display: flex;',
		'  flex-direction: column;',
		'  gap: 14px;',
		'}',
		'#cbi-vlmcsd .kms-form-card {',
		'  background: var(--background-color-high);',
		'  border: 1px solid var(--border-color-medium);',
		'  border-radius: 8px;',
		'  padding: 0;',
		'  overflow: hidden;',
		'  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.05);',
		'}',
		'#cbi-vlmcsd .kms-form-card-head {',
		'  padding: 12px 18px;',
		'  background: color-mix(in srgb, var(--primary-color-high) 3%, var(--background-color-high));',
		'  border-bottom: 1px solid var(--border-color-low);',
		'}',
		'#cbi-vlmcsd .kms-form-card-title {',
		'  font-size: 13.5px;',
		'  font-weight: 600;',
		'  color: var(--text-color-high);',
		'  line-height: 1.4;',
		'}',
		'#cbi-vlmcsd .kms-form-card-desc {',
		'  font-size: 12px;',
		'  color: var(--text-color-medium);',
		'  margin-top: 2px;',
		'  line-height: 1.45;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body {',
		'  padding: 2px 18px;',
		'}',

		'/* Hide native tooltip icons in cards and modals */',
		'#cbi-vlmcsd .cbi-value-description::before,',
		'#cbi-vlmcsd .cbi-value-description::after,',
		'#cbi-vlmcsd .cbi-value-description > img,',
		'#cbi-vlmcsd .cbi-value-description > svg,',
		'#cbi-vlmcsd .cbi-tooltip-icon,',
		'#modal_overlay > .modal .cbi-value-description::before,',
		'#modal_overlay > .modal .cbi-value-description::after,',
		'#modal_overlay > .modal .cbi-value-description > img,',
		'#modal_overlay > .modal .cbi-value-description > svg,',
		'#modal_overlay > .modal .cbi-tooltip-icon,',
		'#modal_overlay > .modal.cbi-modal .cbi-value-description::before,',
		'#modal_overlay > .modal.cbi-modal .cbi-value-description::after,',
		'#modal_overlay > .modal.cbi-modal .cbi-value-description > img,',
		'#modal_overlay > .modal.cbi-modal .cbi-value-description > svg,',
		'#modal_overlay > .modal.cbi-modal .cbi-tooltip-icon {',
		'  display: none !important;',
		'  content: none !important;',
		'}',

		'/* Form rows: double-track alignment (260px control + 1fr description) */',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value {',
		'  display: flex !important;',
		'  flex-wrap: nowrap !important;',
		'  align-items: flex-start !important;',
		'  gap: 14px !important;',
		'  padding: 11px 0 !important;',
		'  margin: 0 !important;',
		'  border-bottom: none !important;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value:has(~ .cbi-value:not([hidden]):not(.hidden):not([style*="display: none"])) {',
		'  border-bottom: 1px solid var(--border-color-low) !important;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > label.cbi-value-title {',
		'  float: none !important;',
		'  flex: 0 0 180px !important;',
		'  width: 180px !important;',
		'  text-align: left !important;',
		'  padding: 6px 0 0 0 !important;',
		'  margin: 0 !important;',
		'  font-weight: 600 !important;',
		'  font-size: 13px !important;',
		'  line-height: 1.4 !important;',
		'  color: var(--text-color-high) !important;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value:has(> .cbi-value-field > .cbi-checkbox) > label.cbi-value-title {',
		'  padding-top: 2px !important;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field {',
		'  float: none !important;',
		'  flex: 1 1 auto !important;',
		'  min-width: 0 !important;',
		'  width: auto !important;',
		'  margin: 0 !important;',
		'  padding: 0 !important;',
		'  text-align: left !important;',
		'  display: grid !important;',
		'  grid-template-columns: 260px minmax(0, 1fr) !important;',
		'  align-items: center !important;',
		'  justify-items: start !important;',
		'  column-gap: 14px !important;',
		'  row-gap: 6px !important;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > input.cbi-input-text,',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > input.cbi-input-password,',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > select.cbi-input-select,',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > .cbi-dropdown,',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > div[id]:not(.cbi-checkbox):not(.cbi-dynlist),',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > div[id]:not(.cbi-checkbox):not(.cbi-dynlist) > input.cbi-input-text,',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > div[id]:not(.cbi-checkbox):not(.cbi-dynlist) > input.cbi-input-password,',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > div[id]:not(.cbi-checkbox):not(.cbi-dynlist) > select.cbi-input-select,',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > div[id]:not(.cbi-checkbox):not(.cbi-dynlist) > .cbi-select,',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > div[id]:not(.cbi-checkbox):not(.cbi-dynlist) > .cbi-dropdown,',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field .control-group:not(.add-item),',
		'#cbi-vlmcsd .kms-form-card-body .cbi-dynlist {',
		'  width: 260px !important;',
		'  min-width: 0 !important;',
		'  max-width: 260px !important;',
		'  box-sizing: border-box !important;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field .control-group:not(.add-item),',
		'#cbi-vlmcsd .kms-form-card-body .cbi-dynlist > .add-item {',
		'  display: flex !important;',
		'  align-items: stretch !important;',
		'  gap: 4px !important;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field .control-group:not(.add-item) > input,',
		'#cbi-vlmcsd .kms-form-card-body .cbi-dynlist > .add-item > input.cbi-input-text,',
		'#cbi-vlmcsd .kms-form-card-body .cbi-dynlist > .add-item > .cbi-dropdown {',
		'  flex: 1 1 0% !important;',
		'  width: 0 !important;',
		'  min-width: 0 !important;',
		'  max-width: none !important;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field .control-group:not(.add-item) > button,',
		'#cbi-vlmcsd .kms-form-card-body .cbi-dynlist > .add-item > .btn,',
		'#cbi-vlmcsd .kms-form-card-body .cbi-dynlist > .add-item > button {',
		'  flex: 0 0 auto !important;',
		'  margin: 0 !important;',
		'  min-height: 34px !important;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body .cbi-value-description {',
		'  grid-column: 2;',
		'  justify-self: stretch;',
		'  min-width: 0 !important;',
		'  margin: 0 !important;',
		'  padding: 0 !important;',
		'  font-size: 12px !important;',
		'  line-height: 1.5 !important;',
		'  color: var(--text-color-medium) !important;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > .cbi-checkbox {',
		'  display: inline-flex;',
		'  align-items: center;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field:has(textarea) {',
		'  display: block !important;',
		'}',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field:has(textarea) > div[id],',
		'#cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field textarea {',
		'  width: 100% !important;',
		'  max-width: 680px !important;',
		'  display: block;',
		'}',

		'/* Log viewer card */',
		'#cbi-vlmcsd .kms-log-card {',
		'  background: var(--background-color-high);',
		'  border: 1px solid var(--border-color-medium);',
		'  border-radius: 8px;',
		'  overflow: hidden;',
		'  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.05);',
		'}',
		'#cbi-vlmcsd .kms-log-head {',
		'  display: flex;',
		'  align-items: center;',
		'  justify-content: space-between;',
		'  flex-wrap: wrap;',
		'  gap: 10px;',
		'  padding: 12px 16px;',
		'  background: color-mix(in srgb, var(--primary-color-high) 3%, var(--background-color-high));',
		'  border-bottom: 1px solid var(--border-color-low);',
		'}',
		'#cbi-vlmcsd .kms-log-body {',
		'  padding: 14px 16px;',
		'}',
		'#cbi-vlmcsd .kms-log-textarea {',
		'  width: 100%;',
		'  height: 500px;',
		'  box-sizing: border-box;',
		'  margin: 0;',
		'  padding: 12px;',
		'  border-radius: 6px;',
		'  border: 1px solid var(--border-color-low);',
		'  background: color-mix(in srgb, var(--background-color-low) 40%, var(--background-color-high));',
		'  color: var(--text-color-high);',
		'  font-family: var(--font-mono, monospace);',
		'  font-size: 12px;',
		'  line-height: 1.5;',
		'  white-space: pre;',
		'  overflow: auto;',
		'  resize: vertical;',
		'}',

		'/* Page actions spacing & visibility (hide on overview & log tabs) */',
		'#maincontent .cbi-page-actions {',
		'  margin-top: 16px !important;',
		'  border-radius: 10px;',
		'  border: 1px solid var(--border-color-low);',
		'  padding: 12px 16px !important;',
		'}',
		'.cbi-page-actions.kms-hidden { display: none !important; }',
		'#cbi-vlmcsd:has([data-tab="overview"][data-tab-active="true"]) ~ .cbi-page-actions,',
		'#cbi-vlmcsd:has([data-tab="log"][data-tab-active="true"]) ~ .cbi-page-actions {',
		'  display: none !important;',
		'}',

		'/* Floating single-slot toast */',
		'#' + TOAST_ID + ' {',
		'  position: fixed;',
		'  top: 18px;',
		'  right: 18px;',
		'  z-index: 2000;',
		'  max-width: min(380px, calc(100vw - 36px));',
		'  padding: 10px 14px;',
		'  border-radius: 8px;',
		'  border: 1px solid var(--border-color-medium);',
		'  background: var(--background-color-high);',
		'  color: var(--text-color-high);',
		'  font-size: 12.5px;',
		'  line-height: 1.45;',
		'  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.16);',
		'  opacity: 0;',
		'  transform: translateY(-8px);',
		'  pointer-events: none;',
		'  transition: opacity 0.18s ease, transform 0.18s ease;',
		'}',
		'#' + TOAST_ID + '.is-visible { opacity: 1; transform: translateY(0); pointer-events: auto; }',
		'#' + TOAST_ID + '.kms-tone-ok { color: var(--success-color-low); background: var(--background-color-high); border-color: rgba(var(--success-color-high-rgb), 0.45); }',
		'#' + TOAST_ID + '.kms-tone-info { color: var(--primary-color-low); background: var(--background-color-high); border-color: color-mix(in srgb, var(--primary-color-high) 45%, var(--border-color-medium)); }',
		'#' + TOAST_ID + '.kms-tone-warn { color: var(--text-color-high); background: var(--background-color-high); border-color: color-mix(in srgb, var(--warn-color-high) 50%, var(--border-color-medium)); }',
		'#' + TOAST_ID + '.kms-tone-err { color: var(--error-color-low); background: var(--background-color-high); border-color: rgba(var(--error-color-high-rgb), 0.45); }',
		':root[data-darkmode="true"] #' + TOAST_ID + '.kms-tone-ok { color: var(--success-color-high); }',
		':root[data-darkmode="true"] #' + TOAST_ID + '.kms-tone-info { color: var(--primary-color-high); }',
		':root[data-darkmode="true"] #' + TOAST_ID + '.kms-tone-warn { color: var(--warn-color-low); }',
		':root[data-darkmode="true"] #' + TOAST_ID + '.kms-tone-err { color: var(--error-color-high); }',

		'/* Modal parity */',
		'#modal_overlay > .modal,',
		'#modal_overlay > .modal.cbi-modal {',
		'  border-radius: 10px;',
		'  padding: 18px 22px 14px 22px;',
		'  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);',
		'  overflow: hidden;',
		'}',
		'#modal_overlay > .modal > h4,',
		'#modal_overlay > .modal.cbi-modal > h4 {',
		'  margin: -18px -22px 16px -22px;',
		'  padding: 14px 22px;',
		'  width: auto !important;',
		'  max-width: none !important;',
		'  box-sizing: border-box;',
		'  border-radius: 0;',
		'  background: var(--background-color-medium);',
		'  border-bottom: 1px solid var(--border-color-low);',
		'}',
		'#modal_overlay > .modal > .button-row,',
		'#modal_overlay > .modal > .right,',
		'#modal_overlay > .modal.cbi-modal > .button-row,',
		'#modal_overlay > .modal.cbi-modal > .right {',
		'  margin: 14px -22px -14px -22px;',
		'  padding: 12px 22px;',
		'  width: auto !important;',
		'  max-width: none !important;',
		'  box-sizing: border-box;',
		'  border-radius: 0;',
		'  background: var(--background-color-medium);',
		'  border-top: 1px solid var(--border-color-low);',
		'}',

		'/* Tablet breakpoint (<= 860px) */',
		'@media screen and (max-width: 860px) {',
		'  #cbi-vlmcsd .kms-summary-grid {',
		'    grid-template-columns: repeat(2, minmax(0, 1fr));',
		'    gap: 10px;',
		'  }',
		'  #cbi-vlmcsd .kms-summary-grid > .kms-card:last-child:nth-child(odd) {',
		'    grid-column: 1 / -1;',
		'  }',
		'}',

		'/* Mobile breakpoint (<= 768px) */',
		'@media screen and (max-width: 768px), screen and (max-device-width: 600px) {',
		'  #cbi-vlmcsd input:not([type="checkbox"]):not([type="radio"]),',
		'  #cbi-vlmcsd select,',
		'  #cbi-vlmcsd textarea:not(.kms-log-textarea) {',
		'    font-size: 16px !important;',
		'    min-height: 36px;',
		'    box-sizing: border-box;',
		'  }',
		'  #cbi-vlmcsd input[type="checkbox"],',
		'  #cbi-vlmcsd input[type="radio"] {',
		'    width: 18px !important;',
		'    height: 18px !important;',
		'    min-height: 18px !important;',
		'  }',
		'  #cbi-vlmcsd .btn { min-height: 36px; }',
		'  #cbi-vlmcsd ul.cbi-tabmenu {',
		'    display: grid;',
		'    grid-template-columns: repeat(3, minmax(0, 1fr));',
		'  }',
		'  #cbi-vlmcsd ul.cbi-tabmenu > li > a {',
		'    width: 100%;',
		'    box-sizing: border-box;',
		'    text-align: center;',
		'    padding: 6px 8px;',
		'    font-size: 13px;',
		'  }',
		'  #cbi-vlmcsd .kms-outer-box { padding: 12px; }',
		'  #cbi-vlmcsd .kms-panel { padding: 12px 14px; }',
		'  #cbi-vlmcsd .kms-summary-grid {',
		'    grid-template-columns: repeat(2, minmax(0, 1fr));',
		'    gap: 8px;',
		'  }',
		'  #cbi-vlmcsd .kms-guide-grid {',
		'    grid-template-columns: 1fr;',
		'    gap: 10px;',
		'  }',
		'  #cbi-vlmcsd .kms-panel-head { font-size: 13px; }',
		'  #cbi-vlmcsd .kms-card { min-height: 76px; padding: 10px 12px; }',
		'  #cbi-vlmcsd .kms-card-main { font-size: 14px; }',
		'  #cbi-vlmcsd .kms-toolbar {',
		'    width: 100%;',
		'    display: flex;',
		'    flex-wrap: wrap;',
		'    gap: 6px;',
		'  }',
		'  #cbi-vlmcsd .kms-toolbar > .kms-filter-input {',
		'    width: 100%;',
		'    max-width: none;',
		'    min-width: 0;',
		'  }',
		'  #cbi-vlmcsd .kms-toolbar > .btn {',
		'    flex: 1 1 0%;',
		'    min-width: 84px;',
		'  }',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value {',
		'    flex-direction: column !important;',
		'    align-items: stretch !important;',
		'    gap: 6px !important;',
		'  }',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > label.cbi-value-title {',
		'    flex: 0 0 auto !important;',
		'    width: 100% !important;',
		'    padding: 0 !important;',
		'  }',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field {',
		'    display: flex !important;',
		'    flex-direction: column !important;',
		'    align-items: stretch !important;',
		'    gap: 6px !important;',
		'  }',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value:has(> .cbi-value-field > .cbi-checkbox) {',
		'    display: grid !important;',
		'    grid-template-columns: minmax(0, 1fr) auto !important;',
		'    align-items: center !important;',
		'    row-gap: 4px !important;',
		'  }',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value:has(> .cbi-value-field > .cbi-checkbox) > .cbi-value-field {',
		'    display: contents !important;',
		'  }',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value:has(> .cbi-value-field > .cbi-checkbox) > .cbi-value-field > .cbi-checkbox {',
		'    justify-self: end;',
		'  }',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value:has(> .cbi-value-field > .cbi-checkbox) > .cbi-value-field > .cbi-value-description {',
		'    grid-column: 1 / -1;',
		'  }',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > input.cbi-input-text,',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > input.cbi-input-password,',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > select.cbi-input-select,',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > .cbi-dropdown,',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > div[id]:not(.cbi-checkbox):not(.cbi-dynlist),',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > div[id]:not(.cbi-checkbox):not(.cbi-dynlist) > input.cbi-input-text,',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > div[id]:not(.cbi-checkbox):not(.cbi-dynlist) > input.cbi-input-password,',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > div[id]:not(.cbi-checkbox):not(.cbi-dynlist) > select.cbi-input-select,',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > div[id]:not(.cbi-checkbox):not(.cbi-dynlist) > .cbi-select,',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field > div[id]:not(.cbi-checkbox):not(.cbi-dynlist) > .cbi-dropdown,',
		'  #cbi-vlmcsd .kms-form-card-body > .cbi-value > .cbi-value-field .control-group:not(.add-item),',
		'  #cbi-vlmcsd .kms-form-card-body .cbi-dynlist {',
		'    width: 100% !important;',
		'    max-width: 100% !important;',
		'  }',
		'  #cbi-vlmcsd .kms-form-card-body .cbi-value-description {',
		'    grid-column: auto !important;',
		'    flex: 0 0 auto !important;',
		'    width: 100% !important;',
		'  }',
		'  #cbi-vlmcsd .kms-log-textarea {',
		'    height: 400px;',
		'    font-size: 11.5px !important;',
		'    line-height: 1.45;',
		'    white-space: pre-wrap;',
		'    word-break: break-all;',
		'  }',
		'  #modal_overlay > .modal,',
		'  #modal_overlay > .modal.cbi-modal {',
		'    width: calc(100vw - 20px) !important;',
		'    margin: 10px auto;',
		'    padding: 14px 14px 12px 14px;',
		'  }',
		'  #modal_overlay > .modal > h4,',
		'  #modal_overlay > .modal.cbi-modal > h4 {',
		'    margin: -14px -14px 12px -14px;',
		'    padding: 12px 14px;',
		'  }',
		'  #modal_overlay > .modal > .button-row,',
		'  #modal_overlay > .modal > .right,',
		'  #modal_overlay > .modal.cbi-modal > .button-row,',
		'  #modal_overlay > .modal.cbi-modal > .right {',
		'    margin: 12px -14px -12px -14px;',
		'    padding: 10px 14px;',
		'  }',
		'}',

		'/* Narrow phone breakpoint (<= 520px) */',
		'@media screen and (max-width: 520px) {',
		'  #modal_overlay > .modal > .button-row > .btn,',
		'  #modal_overlay > .modal > .right > .btn,',
		'  #modal_overlay > .modal.cbi-modal > .button-row > .btn,',
		'  #modal_overlay > .modal.cbi-modal > .right > .btn {',
		'    flex: 1 1 auto;',
		'  }',
		'}',

		'/* Ultra-narrow phone breakpoint (<= 340px) */',
		'@media screen and (max-width: 340px) {',
		'  #cbi-vlmcsd .kms-summary-grid {',
		'    grid-template-columns: 1fr;',
		'  }',
		'}'
	].join('\n');
}

function ensureStyles() {
	if (document.getElementById(STYLE_ID))
		return;
	document.head.appendChild(E('style', { id: STYLE_ID }, buildStyles()));
}

function readConfigSnapshot() {
	return {
		enabled: uci.get('vlmcsd', 'config', 'enabled') === '1',
		autoActivate: uci.get('vlmcsd', 'config', 'auto_activate') !== '0',
		internetAccess: uci.get('vlmcsd', 'config', 'internet_access') === '1',
		port: uci.get('vlmcsd', 'config', 'port') || '1688'
	};
}

function getServiceState() {
	return callServiceList('vlmcsd').then(function (res) {
		var running = !!(res && res.vlmcsd && res.vlmcsd.instances && res.vlmcsd.instances.vlmcsd && res.vlmcsd.instances.vlmcsd.running);
		return {
			running: running,
			config: readConfigSnapshot(),
			error: false
		};
	});
}

function readLogFile() {
	return fs.read(LOG_PATH).then(function (res) {
		return stripAnsi(res || '');
	}).catch(function (err) {
		if (isFileNotFound(err))
			return '';
		throw err;
	});
}

return view.extend({
	_toastTimer: null,
	_transientBanner: null,
	_transientTimer: null,
	_actionBusy: false,
	_statusInFlight: false,
	_logInFlight: false,
	_rawLogText: '',
	_logFilter: '',
	_logLoaded: false,
	_pollBound: false,
	_statusGate: null,
	_logGate: null,
	_state: null,

	load: function () {
		if (shouldResetTabOnLoad())
			session.setLocalData('tab', null);
		bindTopMenuTabReset();

		this._statusGate = createRequestGate();
		this._logGate = createRequestGate();

		return Promise.all([
			uci.load('vlmcsd'),
			getServiceState().catch(function () {
				return { running: false, config: null, error: true };
			}),
			readLogFile().catch(function () {
				return null;
			})
		]);
	},

	showToast: function (message, tone, delayMs) {
		var toast = document.getElementById(TOAST_ID);
		if (!toast) {
			toast = E('div', { id: TOAST_ID, role: 'status', 'aria-live': 'polite' });
			document.body.appendChild(toast);
		}
		if (this._toastTimer) {
			clearTimeout(this._toastTimer);
			this._toastTimer = null;
		}
		toast.className = 'kms-tone-' + (tone || 'info') + ' is-visible';
		toast.textContent = message;

		var timeout = (typeof delayMs === 'number') ? delayMs : 3200;
		if (timeout > 0) {
			var self = this;
			this._toastTimer = setTimeout(function () {
				toast.classList.remove('is-visible');
				self._toastTimer = null;
			}, timeout);
		}
	},

	setTransientBanner: function (tone, text) {
		var self = this;
		if (this._transientTimer) {
			clearTimeout(this._transientTimer);
			this._transientTimer = null;
		}
		this._transientBanner = { tone: tone, text: text };
		this.applyState(this._state, true);
		this._transientTimer = setTimeout(function () {
			self._transientBanner = null;
			self._transientTimer = null;
			self.applyState(self._state, false);
		}, TRANSIENT_MS);
	},

	getActiveTabName: function (mapNode) {
		var root = mapNode || document.getElementById('cbi-vlmcsd');
		if (!root)
			return 'overview';
		var active = root.querySelector('[data-tab-title][data-tab-active="true"]');
		return active ? active.getAttribute('data-tab') : 'overview';
	},

	syncPageActionsVisibility: function (mapNode) {
		var actions = document.querySelector('.cbi-page-actions');
		if (!actions)
			return;
		var tab = this.getActiveTabName(mapNode);
		actions.classList.toggle('kms-hidden', tab !== 'settings');
	},

	applyState: function (state, force) {
		if (!state)
			return;
		this._state = state;
		var root = this._mapNode || document.getElementById('cbi-vlmcsd');
		if (!root)
			return;
		var badge = root.querySelector('#vlmcsd_service_badge');
		if (!force && badge && !badge.isConnected)
			return;

		var cfg = state.config || readConfigSnapshot();
		var running = !!state.running;

		if (badge) {
			if (state.error) {
				badge.className = 'kms-pill kms-badge-main kms-dot kms-tone-warn';
				badge.textContent = _('Status unavailable');
			} else if (running) {
				badge.className = 'kms-pill kms-badge-main kms-dot kms-tone-ok';
				badge.textContent = _('Running');
			} else {
				badge.className = 'kms-pill kms-badge-main kms-dot kms-tone-err';
				badge.textContent = _('Stopped');
			}
		}

		var portPill = root.querySelector('#vlmcsd_port_pill');
		if (portPill) {
			portPill.textContent = _('Port: %s').format(cfg.port);
		}

		var btnStart = root.querySelector('#vlmcsd_btn_start');
		var btnStop = root.querySelector('#vlmcsd_btn_stop');
		var btnRestart = root.querySelector('#vlmcsd_btn_restart');
		var btnWanToggle = root.querySelector('#vlmcsd_btn_wan_toggle');
		var busy = this._actionBusy;

		if (btnStart) {
			btnStart.style.display = running ? 'none' : '';
			btnStart.disabled = busy;
		}
		if (btnStop) {
			btnStop.style.display = running ? '' : 'none';
			btnStop.disabled = busy;
		}
		if (btnRestart) {
			btnRestart.style.display = running ? '' : 'none';
			btnRestart.disabled = busy;
		}
		if (btnWanToggle) {
			btnWanToggle.disabled = busy;
			btnWanToggle.className = cfg.internetAccess
				? 'btn cbi-button cbi-button-negative'
				: 'btn cbi-button cbi-button-action';
			btnWanToggle.textContent = cfg.internetAccess ? _('Disable') : _('Enable');
		}

		this.updateCard(
			root,
			'port',
			running ? 'ok' : 'neutral',
			running ? _('Active') : _('Inactive'),
			cfg.port,
			_('TCP IPv4 / IPv6')
		);
		this.updateCard(
			root,
			'srv',
			cfg.autoActivate ? (running ? 'ok' : 'info') : 'neutral',
			cfg.autoActivate ? _('Enabled') : _('Disabled'),
			cfg.autoActivate ? _('DNS SRV published') : _('Manual client setup'),
			_('_vlmcs._tcp.lan')
		);
		this.updateCard(
			root,
			'wan',
			cfg.internetAccess ? (running ? 'warn' : 'info') : 'neutral',
			cfg.internetAccess ? _('Exposed') : _('LAN only'),
			cfg.internetAccess ? _('WAN access allowed') : _('WAN access blocked'),
			_('Firewall rule')
		);

		this.updateGuideCommands(root, cfg.port);

		var banner = root.querySelector('#vlmcsd_status_banner');
		if (banner) {
			var tone;
			var text;
			if (this._transientBanner) {
				tone = this._transientBanner.tone;
				text = this._transientBanner.text;
			} else if (state.error) {
				tone = 'warn';
				text = _('Unable to query service status. Retrying automatically.');
			} else if (running && cfg.internetAccess) {
				tone = 'warn';
				text = _('KMS Server is running on port %s with WAN access enabled.').format(cfg.port);
			} else if (running) {
				tone = 'ok';
				text = _('KMS Server is running on port %s.').format(cfg.port);
			} else if (cfg.enabled) {
				tone = 'err';
				text = _('KMS Server is enabled but not running.');
			} else {
				tone = 'err';
				text = _('KMS Server is stopped.');
			}
			banner.className = 'kms-status-banner kms-tone-' + tone;
			banner.textContent = text;
		}
	},

	updateCard: function (root, key, tone, pillText, mainText, subText) {
		var card = root.querySelector('#vlmcsd_card_' + key);
		if (!card)
			return;
		card.className = 'kms-card' + (tone !== 'neutral' ? (' is-' + tone) : '');
		var pill = card.querySelector('.kms-pill');
		if (pill) {
			var pillTone = tone === 'neutral' ? '' : (' kms-tone-' + tone);
			pill.className = 'kms-pill kms-dot' + pillTone;
			pill.textContent = pillText;
		}
		var main = card.querySelector('.kms-card-main');
		if (main)
			main.textContent = mainText;
		var sub = card.querySelector('.kms-card-sub');
		if (sub)
			sub.textContent = subText;
	},

	applyUciChanges: function () {
		return uci.save().then(function () {
			return uci.callApply(0, false);
		}).then(function () {
			return uci.load('vlmcsd');
		}).then(function () {
			if (ui.changes && typeof ui.changes.init === 'function')
				return ui.changes.init();
		});
	},

	performServiceAction: function (action) {
		if (this._actionBusy)
			return;
		var self = this;
		this._actionBusy = true;
		this._statusGate.invalidate();
		this.applyState(this._state, true);

		var infoMsg = action === 'start' ? _('Starting KMS Server...')
			: action === 'stop' ? _('Stopping KMS Server...')
			: _('Restarting KMS Server...');
		this.setTransientBanner('info', infoMsg);

		var nextEnabled = (action === 'stop') ? '0' : '1';
		if (action === 'start' || action === 'stop')
			uci.set('vlmcsd', 'config', 'enabled', nextEnabled);

		this.applyUciChanges().then(function () {
			return getServiceState();
		}).then(function (state) {
			self._actionBusy = false;
			var okMsg = action === 'start' ? _('KMS Server started.')
				: action === 'stop' ? _('KMS Server stopped.')
				: _('KMS Server restarted.');
			self.setTransientBanner('ok', okMsg);
			self.applyState(state, true);
		}).catch(function (err) {
			self._actionBusy = false;
			var msg = err && err.message ? err.message : String(err);
			self.setTransientBanner('err', _('Action failed: %s').format(msg));
			self.applyState(self._state, true);
		});
	},

	toggleWanAccess: function () {
		if (this._actionBusy)
			return;
		var self = this;
		var cfg = (this._state && this._state.config) ? this._state.config : readConfigSnapshot();
		var enable = !cfg.internetAccess;
		this._actionBusy = true;
		this._statusGate.invalidate();
		this.applyState(this._state, true);

		this.setTransientBanner('info', enable ? _('Enabling WAN access...') : _('Disabling WAN access...'));

		uci.set('vlmcsd', 'config', 'internet_access', enable ? '1' : '0');
		this.applyUciChanges().then(function () {
			return getServiceState();
		}).then(function (state) {
			self._actionBusy = false;
			self.setTransientBanner('ok', enable ? _('WAN access enabled.') : _('WAN access disabled.'));
			self.applyState(state, true);
		}).catch(function (err) {
			self._actionBusy = false;
			var msg = err && err.message ? err.message : String(err);
			self.setTransientBanner('err', _('Action failed: %s').format(msg));
			self.applyState(self._state, true);
		});
	},

	refreshStatus: function () {
		if (this._actionBusy || this._statusInFlight)
			return Promise.resolve();
		var root = this._mapNode || document.getElementById('cbi-vlmcsd');
		var badge = root ? root.querySelector('#vlmcsd_service_badge') : null;
		if (!badge || !badge.isConnected)
			return Promise.resolve();

		var self = this;
		var ticket = this._statusGate.next();
		this._statusInFlight = true;

		return getServiceState().then(function (state) {
			if (!self._statusGate.isLatest(ticket))
				return;
			self.applyState(state, false);
		}).catch(function () {
			if (!self._statusGate.isLatest(ticket))
				return;
			self.applyState({
				running: self._state ? self._state.running : false,
				config: self._state ? self._state.config : readConfigSnapshot(),
				error: true
			}, false);
		}).then(function () {
			self._statusInFlight = false;
		});
	},

	renderLogView: function (force) {
		var root = this._mapNode || document.getElementById('cbi-vlmcsd');
		if (!root)
			return;
		var textarea = root.querySelector('#vlmcsd_log_textarea');
		var countPill = root.querySelector('#vlmcsd_log_count');
		if (!textarea)
			return;
		if (!force && !textarea.isConnected)
			return;

		var raw = this._rawLogText || '';
		var lines = raw ? raw.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n') : [];
		var filter = (this._logFilter || '').trim().toLowerCase();
		var matched = filter ? lines.filter(function (line) {
			return line.toLowerCase().indexOf(filter) !== -1;
		}) : lines;

		var wasNearBottom = (textarea.scrollHeight - textarea.scrollTop - textarea.clientHeight) < 24;
		var prevTop = textarea.scrollTop;

		if (!this._logLoaded) {
			textarea.value = _('Unable to read activation log.');
		} else if (matched.length === 0) {
			textarea.value = filter ? _('No matching log entries.') : _('No log data available.');
		} else {
			textarea.value = matched.join('\n');
		}

		if (countPill) {
			countPill.textContent = _('%d lines').format(matched.length);
		}

		if (wasNearBottom)
			textarea.scrollTop = textarea.scrollHeight;
		else
			textarea.scrollTop = prevTop;
	},

	refreshLog: function (manual) {
		if (this._logInFlight)
			return Promise.resolve();
		var root = this._mapNode || document.getElementById('cbi-vlmcsd');
		if (!root)
			return Promise.resolve();
		var textarea = root.querySelector('#vlmcsd_log_textarea');
		if (!manual && (!textarea || !textarea.isConnected || this.getActiveTabName(root) !== 'log'))
			return Promise.resolve();

		var self = this;
		var ticket = this._logGate.next();
		this._logInFlight = true;

		return readLogFile().then(function (text) {
			if (!self._logGate.isLatest(ticket))
				return;
			self._rawLogText = text;
			self._logLoaded = true;
			self.renderLogView(false);
		}).catch(function (err) {
			if (!self._logGate.isLatest(ticket))
				return;
			if (manual) {
				var msg = err && err.message ? err.message : String(err);
				self.showToast(_('Failed to read log: %s').format(msg), 'warn', 3500);
			}
		}).then(function () {
			self._logInFlight = false;
		});
	},

	clearLog: function (btn) {
		if (this._logInFlight)
			return;
		var self = this;
		this._logInFlight = true;
		this._logGate.invalidate();
		if (btn)
			btn.disabled = true;

		fs.write(LOG_PATH, '').then(function () {
			self._rawLogText = '';
			self._logLoaded = true;
			self.renderLogView(true);
			self.showToast(_('Activation log cleared.'), 'ok', 2800);
		}).catch(function (err) {
			var msg = err && err.message ? err.message : String(err);
			self.showToast(_('Failed to clear log: %s').format(msg), 'err', 4000);
		}).then(function () {
			self._logInFlight = false;
			if (btn)
				btn.disabled = false;
		});
	},

	getClientHost: function () {
		return window.location.hostname || '192.168.1.1';
	},

	buildClientCommands: function (host, port) {
		var slmgr = 'cscript //nologo %SystemRoot%\\System32\\slmgr.vbs';
		var officeDirs = '"%ProgramFiles%\\Microsoft Office\\Office16" "%ProgramFiles(x86)%\\Microsoft Office\\Office16" "%ProgramFiles%\\Microsoft Office\\Office15"';
		return {
			winActivate: slmgr + ' /skms ' + host + ':' + port + ' && ' + slmgr + ' /ato',
			winStatus: slmgr + ' /dlv',
			offActivate: 'for %d in (' + officeDirs + ') do @if exist "%~d\\ospp.vbs" (cscript //nologo "%~d\\ospp.vbs" /sethst:' + host + ' && cscript //nologo "%~d\\ospp.vbs" /setprt:' + port + ' && cscript //nologo "%~d\\ospp.vbs" /act)',
			offStatus: 'for %d in (' + officeDirs + ') do @if exist "%~d\\ospp.vbs" cscript //nologo "%~d\\ospp.vbs" /dstatus'
		};
	},

	updateGuideCommands: function (root, port) {
		var endpoint = this.getClientHost() + ':' + (port || '1688');
		var pills = root.querySelectorAll('.kms-guide-endpoint');
		pills.forEach(function (el) {
			el.textContent = endpoint;
		});
	},

	buildCommandRow: function (title, desc, cmdKey, isPrimary) {
		var self = this;
		return E('div', { class: 'kms-cmd-row' }, [
			E('div', { class: 'kms-cmd-meta' }, [
				E('span', { class: 'kms-cmd-title' }, title),
				E('span', { class: 'kms-cmd-desc' }, desc)
			]),
			E('button', {
				type: 'button',
				class: 'btn cbi-button ' + (isPrimary ? 'cbi-button-action' : 'cbi-button-neutral'),
				click: function () {
					var port = (self._state && self._state.config && self._state.config.port) ? self._state.config.port : '1688';
					var cmds = self.buildClientCommands(self.getClientHost(), port);
					self.copyText(cmds[cmdKey]);
				}
			}, _('Copy Command'))
		]);
	},

	copyText: function (text) {
		var self = this;
		var onOk = function () {
			self.showToast(_('Copied to clipboard.'), 'ok', 2200);
		};
		var onErr = function () {
			self.showToast(_('Copy failed. Please copy manually.'), 'warn', 3000);
		};
		var fallback = function () {
			try {
				var ta = document.createElement('textarea');
				ta.value = text;
				ta.setAttribute('readonly', 'readonly');
				ta.style.position = 'fixed';
				ta.style.opacity = '0';
				document.body.appendChild(ta);
				ta.select();
				var ok = document.execCommand('copy');
				document.body.removeChild(ta);
				if (ok) onOk();
				else onErr();
			} catch (e) {
				onErr();
			}
		};
		if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
			navigator.clipboard.writeText(text).then(onOk, fallback);
		} else {
			fallback();
		}
	},

	buildOverviewBox: function () {
		var self = this;
		var port = (this._state && this._state.config && this._state.config.port) ? this._state.config.port : '1688';
		var endpoint = this.getClientHost() + ':' + port;
		return E('div', { class: 'kms-overview-stack' }, [
			E('div', { class: 'kms-outer-box' }, [
				E('div', { class: 'kms-panel' }, [
					E('div', { class: 'kms-header-bar' }, [
						E('div', { class: 'kms-header-left' }, [
							E('h3', {}, _('Service Status')),
							E('span', { class: 'kms-pill', id: 'vlmcsd_port_pill' }, _('Port: %s').format(port))
						]),
						E('div', { class: 'kms-toolbar' }, [
							E('button', {
								type: 'button',
								class: 'btn cbi-button cbi-button-apply',
								id: 'vlmcsd_btn_start',
								click: function () { self.performServiceAction('start'); }
							}, _('Start Service')),
							E('button', {
								type: 'button',
								class: 'btn cbi-button cbi-button-negative',
								id: 'vlmcsd_btn_stop',
								click: function () { self.performServiceAction('stop'); }
							}, _('Stop Service')),
							E('button', {
								type: 'button',
								class: 'btn cbi-button cbi-button-neutral',
								id: 'vlmcsd_btn_restart',
								click: function () { self.performServiceAction('restart'); }
							}, _('Restart'))
						])
					]),
					E('div', { class: 'kms-summary-grid' }, [
						E('div', { class: 'kms-card', id: 'vlmcsd_card_port' }, [
							E('div', { class: 'kms-card-head' }, [
								E('span', { class: 'kms-card-label' }, _('Listen Port')),
								E('span', { class: 'kms-pill kms-dot' }, '-')
							]),
							E('div', { class: 'kms-card-body' }, [
								E('div', { class: 'kms-card-main' }, '-'),
								E('div', { class: 'kms-card-sub' }, '-')
							])
						]),
						E('div', { class: 'kms-card', id: 'vlmcsd_card_srv' }, [
							E('div', { class: 'kms-card-head' }, [
								E('span', { class: 'kms-card-label' }, _('Auto-Activation')),
								E('span', { class: 'kms-pill kms-dot' }, '-')
							]),
							E('div', { class: 'kms-card-body' }, [
								E('div', { class: 'kms-card-main' }, '-'),
								E('div', { class: 'kms-card-sub' }, '-')
							])
						]),
						E('div', { class: 'kms-card', id: 'vlmcsd_card_wan' }, [
							E('div', { class: 'kms-card-head' }, [
								E('span', { class: 'kms-card-label' }, _('WAN Access')),
								E('span', { class: 'kms-pill kms-dot' }, '-')
							]),
							E('div', { class: 'kms-card-body' }, [
								E('div', { class: 'kms-card-main' }, '-'),
								E('div', { class: 'kms-card-foot' }, [
									E('div', { class: 'kms-card-sub' }, '-'),
									E('button', {
										type: 'button',
										class: 'btn cbi-button cbi-button-action',
										id: 'vlmcsd_btn_wan_toggle',
										click: function () { self.toggleWanAccess(); }
									}, _('Enable'))
								])
							])
						])
					]),
					E('div', { class: 'kms-status-banner', id: 'vlmcsd_status_banner', role: 'status' }, '')
				])
			]),
			E('div', { class: 'kms-outer-box' }, [
				E('div', { class: 'kms-guide-section' }, [
					E('div', { class: 'kms-panel-head' }, [
						E('span', {}, _('Activation Commands')),
						E('span', { class: 'kms-pill' }, _('Run in Admin CMD'))
					]),
					E('div', { class: 'kms-guide-grid' }, [
						E('div', { class: 'kms-guide-card' }, [
							E('div', { class: 'kms-guide-card-head' }, [
								E('div', { class: 'kms-guide-card-title' }, _('Windows')),
								E('span', { class: 'kms-pill kms-guide-endpoint' }, endpoint)
							]),
							E('div', { class: 'kms-guide-rows' }, [
								this.buildCommandRow(_('Activate'), _('Set KMS host and activate immediately.'), 'winActivate', true),
								this.buildCommandRow(_('Status'), _('Check license status and expiration.'), 'winStatus', false)
							])
						]),
						E('div', { class: 'kms-guide-card' }, [
							E('div', { class: 'kms-guide-card-head' }, [
								E('div', { class: 'kms-guide-card-title' }, _('Office')),
								E('span', { class: 'kms-pill kms-guide-endpoint' }, endpoint)
							]),
							E('div', { class: 'kms-guide-rows' }, [
								this.buildCommandRow(_('Activate'), _('Locate Office path and activate automatically.'), 'offActivate', true),
								this.buildCommandRow(_('Status'), _('Check Office activation status.'), 'offStatus', false)
							])
						])
					])
				])
			])
		]);
	},

	buildLogBox: function () {
		var self = this;
		var filterInput = E('input', {
			type: 'search',
			class: 'kms-filter-input cbi-input-text',
			placeholder: _('Filter log...'),
			value: this._logFilter || ''
		});
		var filterTimer = null;
		filterInput.addEventListener('input', function () {
			if (filterTimer)
				clearTimeout(filterTimer);
			filterTimer = setTimeout(function () {
				self._logFilter = filterInput.value;
				self.renderLogView(true);
			}, 220);
		});

		var textarea = E('textarea', {
			id: 'vlmcsd_log_textarea',
			class: 'kms-log-textarea',
			readonly: 'readonly',
			spellcheck: 'false'
		});

		var clearBtn = E('button', {
			type: 'button',
			class: 'btn cbi-button cbi-button-negative',
			click: function () { self.clearLog(clearBtn); }
		}, _('Clear Log'));

		return E('div', { class: 'kms-outer-box' }, [
			E('div', { class: 'kms-log-card' }, [
				E('div', { class: 'kms-log-head' }, [
					E('div', { class: 'kms-header-left' }, [
						E('h3', {}, _('Activation Log')),
						E('span', { class: 'kms-pill', id: 'vlmcsd_log_count' }, _('%d lines').format(0))
					]),
					E('div', { class: 'kms-toolbar' }, [
						filterInput,
						E('button', {
							type: 'button',
							class: 'btn cbi-button',
							click: function () { self.refreshLog(true); }
						}, _('Refresh')),
						E('button', {
							type: 'button',
							class: 'btn cbi-button',
							click: function () {
								textarea.scrollTop = textarea.scrollHeight;
							}
						}, _('Bottom')),
						clearBtn
					])
				]),
				E('div', { class: 'kms-log-body' }, [ textarea ])
			])
		]);
	},

	buildFormCard: function (title, desc, rows) {
		var body = E('div', { class: 'kms-form-card-body' });
		rows.forEach(function (row) {
			if (row)
				body.appendChild(row);
		});
		return E('div', { class: 'kms-form-card' }, [
			E('div', { class: 'kms-form-card-head' }, [
				E('div', { class: 'kms-form-card-title' }, title),
				desc ? E('div', { class: 'kms-form-card-desc' }, desc) : null
			]),
			body
		]);
	},

	enhanceMap: function (mapNode) {
		if (!mapNode)
			return mapNode;
		this._mapNode = mapNode;
		ensureStyles();

		/* Title card */
		if (!mapNode.querySelector('.kms-title-box')) {
			var h2 = mapNode.querySelector(':scope > h2');
			var descr = mapNode.querySelector(':scope > .cbi-map-descr');
			if (h2) {
				var badge = E('span', { class: 'kms-pill kms-badge-main kms-dot', id: 'vlmcsd_service_badge' }, '');
				var titleBox = E('div', { class: 'kms-title-box' }, [
					E('div', { class: 'kms-title-row' }, [ h2, badge ])
				]);
				if (descr)
					titleBox.appendChild(descr);
				mapNode.insertBefore(titleBox, mapNode.firstChild);
			}
		}

		/* Overview tab content */
		var overviewTab = mapNode.querySelector('div[data-tab="overview"]');
		if (overviewTab && !overviewTab.querySelector('.kms-outer-box')) {
			dom.content(overviewTab, this.buildOverviewBox());
		}

		/* Settings tab grouped cards */
		var settingsTab = mapNode.querySelector('div[data-tab="settings"]');
		if (settingsTab && !settingsTab.querySelector('.kms-outer-box')) {
			var byOption = function (name) {
				return settingsTab.querySelector('[data-field="cbid.vlmcsd.config.' + name + '"]')
					|| settingsTab.querySelector('#cbi-vlmcsd-config-' + name);
			};
			var grouped = E('div', { class: 'kms-tab-grouped' }, [
				this.buildFormCard(
					_('Network & Access'),
					_('Listener port, LAN auto-activation, and firewall exposure.'),
					[ byOption('auto_activate'), byOption('internet_access'), byOption('port') ]
				),
				this.buildFormCard(
					_('Service Parameters'),
					_('Protocol locale, concurrency, and client retry intervals.'),
					[ byOption('lcid'), byOption('max_workers'), byOption('activation_interval'), byOption('renewal_interval') ]
				)
			]);
			settingsTab.appendChild(E('div', { class: 'kms-outer-box' }, [ grouped ]));
		}

		/* Log tab content */
		var logTab = mapNode.querySelector('div[data-tab="log"]');
		if (logTab && !logTab.querySelector('.kms-outer-box')) {
			dom.content(logTab, this.buildLogBox());
		}

		/* Sync page actions visibility when switching tabs */
		var self = this;
		var tabMenu = mapNode.querySelector('ul.cbi-tabmenu');
		if (tabMenu && !tabMenu.dataset.kmsBound) {
			tabMenu.dataset.kmsBound = '1';
			tabMenu.addEventListener('click', function () {
				setTimeout(function () {
					self.syncPageActionsVisibility(mapNode);
					if (self.getActiveTabName(mapNode) === 'log')
						self.refreshLog(false);
				}, 0);
			});
		}

		this.syncPageActionsVisibility(mapNode);
		setTimeout(function () {
			self.syncPageActionsVisibility(mapNode);
		}, 0);
		this.applyState(this._state, true);
		this.renderLogView(true);

		return mapNode;
	},

	render: function (data) {
		var self = this;
		var initialState = data && data[1] ? data[1] : { running: false, config: readConfigSnapshot(), error: false };
		var initialLog = data ? data[2] : null;

		this._state = initialState;
		if (initialLog !== null && typeof initialLog === 'string') {
			this._rawLogText = initialLog;
			this._logLoaded = true;
		} else {
			this._rawLogText = '';
			this._logLoaded = false;
		}

		var m = new form.Map('vlmcsd', _('KMS Server'), _('Key Management Service activation server.'));

		var s = m.section(form.NamedSection, 'config', 'vlmcsd');
		s.tab('overview', _('Overview'));
		s.tab('settings', _('Settings'));
		s.tab('log', _('Activation Log'));

		/* Overview placeholder (replaced with custom panel inside enhanceMap) */
		var o = s.taboption('overview', form.DummyValue, '_overview_anchor');
		o.cfgvalue = function () { return ''; };

		/* Settings options */
		o = s.taboption('settings', form.Flag, 'auto_activate', _('Auto-Activation'), _('Publish _vlmcs._tcp.lan SRV record via dnsmasq.'));
		o.default = o.enabled;
		o.rmempty = false;

		o = s.taboption('settings', form.Flag, 'internet_access', _('WAN Access'), _('Allow TCP connections from the WAN interface.'));
		o.default = o.disabled;
		o.rmempty = false;

		o = s.taboption('settings', form.Value, 'port', _('Listen Port'), _('Range: 1-65535. Default: 1688.'));
		o.default = '1688';
		o.placeholder = '1688';
		o.datatype = 'port';
		o.rmempty = false;

		o = s.taboption('settings', form.ListValue, 'lcid', _('Locale (LCID)'), _('Locale identifier for generated ePID values.'));
		o.value('1033', _('English - US (1033)'));
		o.value('2052', _('Chinese - Simplified (2052)'));
		o.value('1028', _('Chinese - Traditional (1028)'));
		o.default = '1033';

		o = s.taboption('settings', form.Value, 'max_workers', _('Max Workers'), _('Maximum concurrent worker processes.'));
		o.default = '4';
		o.placeholder = '4';
		o.datatype = 'and(uinteger,min(1))';

		o = s.taboption('settings', form.Value, 'activation_interval', _('Activation Interval'), _('Retry interval for unactivated clients, e.g. 2h.'));
		o.default = '2h';
		o.placeholder = '2h';
		o.validate = function (sectionId, value) {
			if (!value || /^\d+[smhdwSMHDW]?$/.test(value.trim()))
				return true;
			return _('Expected a positive duration such as 2h or 120m.');
		};

		o = s.taboption('settings', form.Value, 'renewal_interval', _('Renewal Interval'), _('Renewal interval for activated clients, e.g. 7d.'));
		o.default = '7d';
		o.placeholder = '7d';
		o.validate = function (sectionId, value) {
			if (!value || /^\d+[smhdwSMHDW]?$/.test(value.trim()))
				return true;
			return _('Expected a positive duration such as 7d or 168h.');
		};

		/* Log tab placeholder (replaced with custom log card inside enhanceMap) */
		o = s.taboption('log', form.DummyValue, '_log_anchor');
		o.cfgvalue = function () { return ''; };

		var origRenderContents = m.renderContents.bind(m);
		m.renderContents = function () {
			return origRenderContents().then(function (node) {
				return self.enhanceMap(node);
			});
		};

		if (!this._pollBound) {
			this._pollBound = true;
			poll.add(function () {
				return Promise.all([
					self.refreshStatus(),
					self.refreshLog(false)
				]);
			}, POLL_INTERVAL);
		}

		return m.render();
	}
});
