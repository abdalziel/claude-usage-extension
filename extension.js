'use strict';

const vscode = require('vscode');

const ORGS_API_URL = 'https://claude.ai/api/organizations';
const SETTINGS_PAGE_URL = 'https://claude.ai/settings/usage';
const REFRESH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const SESSION_KEY_SECRET = 'claudeSessionKey';
const CF_CLEARANCE_SECRET = 'claudeCfClearance';

// Use Electron's net module so requests go through Chrome's networking stack
// (same TLS fingerprint as the browser — avoids Cloudflare bot detection)
function getElectronNet() {
  try {
    const { net } = require('electron');
    return net;
  } catch {
    return null;
  }
}

function electronFetch(urlStr, cookies) {
  return new Promise((resolve, reject) => {
    const net = getElectronNet();
    if (!net) return reject(new Error('Electron net unavailable'));
    const req = net.request({
      url: urlStr,
      method: 'GET',
    });
    req.setHeader('Cookie', cookies);
    req.setHeader('Accept', 'application/json');
    req.setHeader('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36');
    req.setHeader('Referer', 'https://claude.ai/');
    req.setHeader('Origin', 'https://claude.ai');
    req.setHeader('anthropic-client-platform', 'web_claude_ai');
    req.setHeader('sec-fetch-dest', 'empty');
    req.setHeader('sec-fetch-mode', 'cors');
    req.setHeader('sec-fetch-site', 'same-origin');
    req.on('response', (res) => {
      let raw = '';
      res.on('data', chunk => raw += chunk);
      res.on('end', () => {
        if (res.statusCode === 200) {
          try { resolve(JSON.parse(raw)); }
          catch { reject(new Error('Bad JSON: ' + raw.slice(0, 120))); }
        } else {
          reject(new Error(`HTTP ${res.statusCode}: ${raw.slice(0, 200)}`));
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function httpsGet(urlStr, cookies) {
  return electronFetch(urlStr, cookies);
}

async function fetchUsage(cookies) {
  // First fetch org list to get the correct org ID
  const orgs = await httpsGet(ORGS_API_URL, cookies);
  if (!Array.isArray(orgs) || orgs.length === 0) throw new Error('No organizations found');
  const orgId = orgs[0].uuid || orgs[0].id;
  if (!orgId) throw new Error('Could not read org ID');
  const usageUrl = `https://claude.ai/api/organizations/${orgId}/usage`;
  return httpsGet(usageUrl, cookies);
}

function timeUntil(isoString) {
  if (!isoString) return null;
  const ms = new Date(isoString) - Date.now();
  if (ms <= 0) return 'soon';
  const totalMins = Math.floor(ms / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins  = totalMins % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function buildStatusText(data) {
  const fiveHour = Math.round(data.five_hour?.utilization ?? 0);
  const sevenDay  = Math.round(data.seven_day?.utilization  ?? 0);
  const extra     = data.extra_usage?.is_enabled
    ? Math.round(data.extra_usage.utilization)
    : null;

  const remaining5h = timeUntil(data.five_hour?.resets_at);
  const resets7d    = data.seven_day?.resets_at
    ? new Date(data.seven_day.resets_at).toLocaleDateString([], { month: 'short', day: 'numeric' })
    : null;

  let text = `$(cloud) 5h:${fiveHour}%`;
  if (remaining5h) text += ` (resets in ${remaining5h})`;
  text += ` · 7d:${sevenDay}%`;
  if (extra !== null) text += ` · +${extra}%`;

  let tooltip = [
    `5-hour window:  ${fiveHour}%${remaining5h ? `  (resets in ${remaining5h})` : ''}`,
    `7-day window:   ${sevenDay}%${resets7d ? `  (resets ${resets7d})` : ''}`,
  ];
  if (extra !== null) {
    const credits = data.extra_usage.used_credits;
    const limit   = data.extra_usage.monthly_limit;
    tooltip.push(`Extra usage:    ${extra}%  ($${credits} / $${limit})`);
  }
  tooltip.push('', 'Click to open usage page');

  return { text, tooltip: tooltip.join('\n'), fiveHour, sevenDay, extra: extra ?? 0 };
}

async function activate(context) {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  item.show();

  async function refresh() {
    const sessionKey = await context.secrets.get(SESSION_KEY_SECRET);
    const cfClearance = await context.secrets.get(CF_CLEARANCE_SECRET);

    if (!sessionKey) {
      item.text = '$(cloud) Claude: setup';
      item.tooltip = 'Run "Claude: Set Cookies" to enable usage display';
      item.command = 'claudeUsage.setCookies';
      item.backgroundColor = undefined;
      return;
    }

    const cookies = `sessionKey=${sessionKey}`;

    try {
      const data = await fetchUsage(cookies);
      const { text, tooltip, fiveHour, sevenDay, extra } = buildStatusText(data);

      item.text = text;
      item.tooltip = tooltip;
      item.command = 'claudeUsage.openUsagePage';

      const maxUtil = Math.max(fiveHour, sevenDay);
      if (maxUtil >= 100) {
        item.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
      } else if (maxUtil >= 80) {
        item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
      } else {
        item.backgroundColor = undefined;
      }
    } catch (err) {
      item.text = '$(cloud) Claude: !';
      item.tooltip = err.message;
      item.command = 'claudeUsage.setCookies';
      item.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
    }
  }

  const timer = setInterval(refresh, REFRESH_INTERVAL_MS);

  context.subscriptions.push(
    item,
    { dispose: () => clearInterval(timer) },

    vscode.commands.registerCommand('claudeUsage.openUsagePage', () => {
      vscode.env.openExternal(vscode.Uri.parse(SETTINGS_PAGE_URL));
    }),

    vscode.commands.registerCommand('claudeUsage.setCookies', async () => {
      const key = await vscode.window.showInputBox({
        title: 'Claude Session Key',
        prompt: 'DevTools → Application → Cookies → claude.ai → copy "sessionKey" value',
        placeHolder: 'sk-ant-sid01-...',
        password: true,
        ignoreFocusOut: true,
      });
      if (!key?.trim()) return;
      await context.secrets.store(SESSION_KEY_SECRET, key.trim());

      const cf = await vscode.window.showInputBox({
        title: 'Cloudflare cf_clearance Cookie (paste to fix 403 errors)',
        prompt: 'Same Cookies tab → copy "cf_clearance" value (leave blank to skip)',
        placeHolder: 'abc123...',
        password: true,
        ignoreFocusOut: true,
      });
      if (cf?.trim()) {
        await context.secrets.store(CF_CLEARANCE_SECRET, cf.trim());
      }
      refresh();
    }),

    // keep old command name as alias
    vscode.commands.registerCommand('claudeUsage.setSessionKey', () =>
      vscode.commands.executeCommand('claudeUsage.setCookies')
    ),

    vscode.commands.registerCommand('claudeUsage.refresh', () => refresh()),
  );

  refresh();
}

function deactivate() {}

module.exports = { activate, deactivate };
