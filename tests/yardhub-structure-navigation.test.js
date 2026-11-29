import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const source = await readFile(new URL("../yardhub/runtime/yard-hub-structure.js", import.meta.url), "utf8");

assert.match(source, /'staff-management':'launchStaffManagementBtn'/,
  "Staff Management must remain a native application tile");
const staffRouteStart=source.indexOf("const staffButton=event.target.closest('.yard-grid #launchStaffManagementBtn')");
const genericRouteStart=source.indexOf("const button=event.target.closest('.yard-grid .yard-tile[data-structure-id]')");
const menuGuardStart=source.indexOf("if(!button||!menu)return;",genericRouteStart);
assert.ok(staffRouteStart>=0&&staffRouteStart<genericRouteStart&&staffRouteStart<menuGuardStart,
  "Staff tile routing must run before the published-menu guard, including when menu data has not loaded");
assert.match(source,/const openStaff=window\.openYardHubStaffManagement;/,
  "The tile must invoke the dedicated authenticated YARDHUB Staff Management entry point");
assert.match(source,/event\.stopImmediatePropagation\(\)/,
  "The legacy bubble-phase Staff workspace handler must not intercept the dedicated YARDHUB launch");
assert.match(source,/STAFF MANAGEMENT UNAVAILABLE · RELOAD YARDHUB/,
  "A missing Staff Management entry point must produce an explicit launcher error");

assert.match(source, /if\(\(entry\.kind\|\|'custom'\)==='custom'\|\|\(!nativeTargets\[entry\.kind\]&&submenus\.length\)\)\{/,
  "Published submenus must not intercept other native application module launches");
console.log("YARDHUB Staff tile routing tests passed.");
