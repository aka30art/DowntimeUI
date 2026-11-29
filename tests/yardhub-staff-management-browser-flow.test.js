import fs from "node:fs";
import assert from "node:assert/strict";

const structure=fs.readFileSync(new URL("../yardhub/runtime/yard-hub-structure.js",import.meta.url),"utf8");
const settings=fs.readFileSync(new URL("../yardhub/runtime/yard-hub-settings.js",import.meta.url),"utf8");
const api=fs.readFileSync(new URL("../yardhub/reference/supabase/functions/yard-hub-settings-api/index.ts",import.meta.url),"utf8");

assert.match(structure,/async function refreshStaffTileAccess\([\s\S]*?action:'my-access'[\s\S]*?canViewStaffUsers===true\|\|result\.canManageStaffUsers===true/,
  "The Staff tile must be enabled from the authenticated canonical YARD ROLE VIEW/MANAGE response");
assert.match(structure,/window\.addEventListener\('yard-hub:shown',\(\)=>\{[\s\S]*?Promise\.all\(\[loadPublishedMenu\(\),refreshStaffTileAccess\(\)\]\)/,
  "The Staff access check must run independently when the authenticated YARDHUB launcher is shown");
assert.match(structure,/document\.addEventListener\('visibilitychange',\(\)=>\{[\s\S]*?Promise\.all\(\[loadPublishedMenu\(\),refreshStaffTileAccess\(\)\]\)/,
  "The Staff access check must also run independently when the launcher regains browser focus");
assert.match(structure,/const staffButton=event\.target\.closest\('\.yard-grid #launchStaffManagementBtn'\)[\s\S]*?window\.openYardHubStaffManagement/,
  "The real Staff tile click must route to the dedicated YARDHUB module");
assert.match(settings,/await configureButton\(\);\s*await loadState\(\);[\s\S]*?state\?\.canViewStaffUsers===true/,
  "Staff launch must authenticate, load authoritative settings-state and accept VIEW permission");
assert.match(settings,/setHomeVisible\(true\);showSettingsHome\(\);\s*setStatus\(error\.message\|\|'Unable to open Staff & Management\.'\s*,\s*'error'\)/,
  "Authentication/API failures must be visible in the opened Staff workspace");
assert.match(api,/if \(action === "settings-state"\)[\s\S]*?if \(!canViewStaffDirectory\) return json\(\{ error: "Management VIEW permission is required/,
  "The server must enforce Management VIEW before returning the Staff directory");
assert.match(api,/canViewStaffUsers: canViewStaffDirectory/,
  "The authoritative API response must expose the verified Staff VIEW capability");

console.log("YARDHUB Staff Management authenticated browser-flow contract tests passed.");
