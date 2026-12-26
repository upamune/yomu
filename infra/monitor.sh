#!/bin/sh
# Exit non-zero for cron or a VPN-local supervisor. Never send user data.
set -eu
docker compose exec -T host node --input-type=module <<'JS'
import {openStore} from "./services/host/store.ts";
import {monitor} from "./services/host/retention.ts";
import {readFileSync} from "node:fs";
const db=openStore();
const status=monitor(db);
const rss=Number(/VmRSS:\s+(\d+)/.exec(readFileSync("/proc/1/status","utf8"))?.[1])*1024;
const alerts=[];
if (!(await fetch("http://127.0.0.1:4318/health",{signal:AbortSignal.timeout(5000)})).ok) alerts.push("health");
if (status.delayed) alerts.push("polls");
if (status.held) alerts.push("outbox");
if (status.availableBytes < status.totalBytes / 10) alerts.push("disk");
if (!rss || rss > 1024**3) alerts.push("memory");
console.log(JSON.stringify({...status,memory:rss,alerts}));
process.exitCode=alerts.length ? 1 : 0;
JS
