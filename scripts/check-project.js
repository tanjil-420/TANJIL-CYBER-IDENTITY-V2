#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const root = path.resolve(__dirname, '..');
const publicRoot = path.join(root, 'public');
const jsFiles = [];
const htmlFiles = [];
const cssFiles = [];
const missing = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', '.git'].includes(entry.name)) continue;
      walk(full);
    } else if (entry.name.endsWith('.js')) jsFiles.push(full);
  }
}
function walkPublic(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkPublic(full);
    else if (entry.name.endsWith('.html')) htmlFiles.push(full);
    else if (entry.name.endsWith('.css')) cssFiles.push(full);
  }
}
walk(root);
walkPublic(publicRoot);
for (const file of jsFiles) {
  const result = cp.spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    console.error(`SYNTAX ERROR: ${path.relative(root, file)}\n${result.stderr}`);
    process.exitCode = 1;
  }
}
function checkReference(fromFile, reference) {
  const clean = reference.split(/[?#]/)[0];
  if (!clean || clean === '/' || clean.startsWith('//') || clean.startsWith('/api/') || clean.startsWith('/user/') || clean.startsWith('/u/') || clean.startsWith('/socket.io/')) return;
  const target = path.join(publicRoot, clean.replace(/^\//, ''));
  if (!fs.existsSync(target)) missing.push(`${path.relative(root, fromFile)} -> ${reference}`);
}
for (const html of htmlFiles) {
  const content = fs.readFileSync(html, 'utf8');
  const refs = [...content.matchAll(/(?:src|href)=["'](\/[^"']+)["']/gu)].map(match => match[1]);
  for (const ref of refs) checkReference(html, ref);
}
for (const css of cssFiles) {
  const content = fs.readFileSync(css, 'utf8');
  const refs = [...content.matchAll(/url\(\s*["']?(\/[^"')]+)["']?\s*\)/gu)].map(match => match[1]);
  for (const ref of refs) checkReference(css, ref);
}
if (missing.length) {
  console.error('MISSING LOCAL REFERENCES:\n' + missing.join('\n'));
  process.exitCode = 1;
}
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (pkg.version !== '2.6.0') { console.error('package.json version mismatch'); process.exitCode = 1; }
const index = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
for (const route of ['auth', 'profile', 'chat', 'admin', 'skill-test', 'challenges', 'notifications', 'leaderboard']) {
  if (!index.includes(`app.use("/api/${route}`) && !index.includes(`app.use('/api/${route}`)) {
    console.error(`API route is not mounted: ${route}`);
    process.exitCode = 1;
  }
}
const schema = fs.readFileSync(path.join(root, 'database/schema.sql'), 'utf8');
for (const required of ['totp_recovery_codes', 'account_security_events', 'attachment_data', 'show_online_status', 'allow_messages_from', 'deleted_at']) {
  if (!schema.includes(required)) { console.error(`Schema missing ${required}`); process.exitCode = 1; }
}
const guides = fs.readFileSync(path.join(publicRoot, 'js/guides.js'), 'utf8');
for (const topic of ['video-editing', 'graphic-design', 'web-development', 'digital-art', 'gaming', 'music', 'digital-marketing', 'automation', 'photography', 'content-creation', 'ui-ux', '3d-animation']) {
  if (!guides.includes(`"${topic}"`)) { console.error(`Learning guide missing: ${topic}`); process.exitCode = 1; }
}
if (process.exitCode !== 1) console.log(`V2.6 CHECK PASSED: ${jsFiles.length} JavaScript files, ${htmlFiles.length} HTML pages, ${cssFiles.length} CSS files, routes and local assets checked.`);
