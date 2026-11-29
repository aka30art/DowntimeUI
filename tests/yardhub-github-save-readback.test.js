import fs from "node:fs";
import assert from "node:assert/strict";

const read = path => fs.readFileSync(new URL("../"+path, import.meta.url), "utf8");
const rm = read("yardhub/runtime/repair-maintenance-app.js");
const rmApi = read("yardhub/reference/supabase/functions/repair-maintenance-api/index.ts");
const gate = read("yardhub/runtime/gatelog-settings.js");
const staff = read("yardhub/runtime/yard-hub-settings.js");
const cdb = read("yardhub/runtime/central-bank-admin.html");

assert.match(rm,/async function saveAndConfirmMachineSettings\(changes\)[\s\S]*?await api\('settings-update'[\s\S]*?await api\('settings-get'[\s\S]*?private repository read-back/i,
  "R&M setting saves must wait for a fresh private-repository read and compare the saved values");
assert.match(rm,/machinePresets\.some\(preset=>preset\.id===saved\.preset\.id&&preset\.name===name\)/,
  "R&M preset creation must be verified from a fresh list read");
assert.match(rm,/machinePresets\.some\(item=>item\.id===preset\.id\)/,
  "R&M preset deletion must be verified absent from a fresh list read");
assert.match(gate,/await reload\(\);if\(!saved\?\.wasteType\?\.id\|\|!state\(\)\.wasteTypes\.some/,
  "GATELOG waste type creation must be verified from the repository-backed bootstrap");
assert.match(gate,/state\(\)\.wasteTypes\.some\(item=>item\.id===saved\.wasteType\.id\)/,
  "GATELOG waste type updates must be verified after reload");
assert.match(gate,/await reload\(\);const id=saved\?\.customer\?\.id\|\|c\?\.id/,
  "GATELOG customer changes must be verified after reload");
assert.match(staff,/YARD ROLE AND FIVE-DEPARTMENT PERMISSIONS VERIFIED FROM THE PRIVATE GITHUB REPOSITORY/,
  "YARD ROLE definitions must not report saved until the canonical role and permission matrix are read back");
assert.match(staff,/fresh private-repository read did not confirm the USER details/,
  "USER changes must not report saved until account details are read back");
assert.match(staff,/fresh private-repository read did not confirm the saved tier permissions/,
  "Permission changes must be read back before reporting success");
assert.match(cdb,/stable\(model\.draft\)!==stable\(config\)/,
  "Central Data Bank draft saves must compare the repository-reloaded draft payload");
assert.match(cdb,/stable\(model\.published\)!==expectedPublished/,
  "Central Data Bank publish must compare the repository-reloaded published payload");
assert.match(cdb,/const restored=versions\.some\(/,
  "Central Data Bank restores must confirm the new draft version from a fresh repository read");

assert.match(rmApi,/return json\(\{ settings: data \|\| \{[\s\S]*?model_dropdown_enabled: true[\s\S]*?registration_enabled: true/,
  "R&M settings without an existing row must load documented defaults without pretending they were saved");
assert.match(rmApi,/\.upsert\(row, \{ onConflict: "machine_type" \}\)/,
  "The first R&M settings save must commit a row for a category with no prior settings record");

console.log("YARDHUB GitHub save read-back tests passed.");
