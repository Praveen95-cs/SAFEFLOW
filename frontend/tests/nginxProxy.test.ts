import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const nginxConfPath = path.resolve(here, "../nginx.conf");

test("frontend/nginx.conf proxies exact /health/detailed while preserving /api/, /health, and SPA fallback", () => {
  const conf = fs.readFileSync(nginxConfPath, "utf8");

  assert.match(conf, /location\s+\/api\/\s*\{[\s\S]*?proxy_pass\s+http:\/\/backend:8000\/api\/;/);
  assert.match(conf, /location\s+=\s+\/health\s*\{[\s\S]*?proxy_pass\s+http:\/\/backend:8000\/health;/);

  const detailedMatch = conf.match(/location\s+=\s+\/health\/detailed\s*\{([\s\S]*?)\}/);
  assert.ok(detailedMatch, "Expected exact Nginx location = /health/detailed block");
  const detailedBlock = detailedMatch[1];

  assert.match(detailedBlock, /proxy_pass\s+http:\/\/backend:8000\/health\/detailed;/);
  assert.match(detailedBlock, /proxy_http_version\s+1\.1;/);
  assert.match(detailedBlock, /proxy_set_header\s+Host\s+\$host;/);
  assert.match(detailedBlock, /proxy_set_header\s+X-Real-IP\s+\$remote_addr;/);
  assert.match(detailedBlock, /proxy_set_header\s+X-Forwarded-For\s+\$proxy_add_x_forwarded_for;/);

  assert.match(conf, /location\s+\/\s*\{[\s\S]*?try_files\s+\$uri\s+\$uri\/\s+\/index\.html;/);
});
