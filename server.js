import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

// Support JSON, form-urlencoded, and raw binary for firmware/backup uploads
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.raw({ type: 'application/octet-stream', limit: '100mb' }));

// -------------------------------------------------------------
// In-Memory Simulated Router State
// -------------------------------------------------------------
const sessions = new Set(['demo-session']);

// Default credentials: admin / password
const users = new Map([
  ['admin', crypto.createHash('sha256').update('password').digest('hex')]
]);

let currentLang = 'en';
let currentTimezone = 'UTC';
let currentZoneName = 'UTC';
let currentEcoMode = 'performance';
let ezmeshRole = 'none';

let dhcpConfig = {
  isEnabled: 'Enabled',
  startIp: '192.168.1.100',
  endIp: '192.168.1.250',
  leasetime: '12'
};

let lanConfig = {
  iface: 'br-lan',
  MAC: '00:03:7F:BA:D1:20',
  IP: '192.168.1.1',
  bcast: '192.168.1.255',
  netmask: '255.255.255.0',
  rxpkt: 28410,
  txpkt: 31205,
  rxbytes: 5492100,
  txbytes: 7120400,
  proto: 'static',
  type: 'LAN',
  gateway: '',
  link: 'up'
};

let wanConfig = {
  iface: 'eth1',
  MAC: '00:03:7F:BA:D1:21',
  IP: '192.168.0.50',
  IPv6: '2001:db8:1234:5678::1a2b/64 fd12:3456:789a::1/64',
  bcast: '192.168.0.255',
  netmask: '255.255.255.0',
  rxpkt: 84520,
  txpkt: 72840,
  rxbytes: 28945200,
  txbytes: 21280100,
  proto: 'dhcp',
  type: 'WAN',
  gateway: '192.168.0.1',
  link: 'up',
  speed: '1000'
};

let wifiConfig = {
  radio0: {
    channel: '1',
    current_channel: '1',
    current_band: '2.4GHz',
    bitrate: '573.5 Mbit/s',
    hwmode: '11ax',
    htmode: 'HE20',
    disabled: '0',
    txpower: '20',
    country: 'CN',
    country_auto: '1',
    channel_options: {
      '2.4GHz': ['auto (2.4GHz)', '1 (2412 MHz)', '6 (2437 MHz)', '11 (2462 MHz)']
    },
    supported_bands: '2.4GHz',
    interfaces: [
      {
        iface: 'default_radio0',
        network: 'lan',
        mode: 'ap',
        ssid: 'Airion-2.4G',
        bssid: '00:03:7F:BA:D1:22',
        encryption: 'psk2',
        cipher: 'CCMP',
        key: '12345678'
      }
    ]
  },
  radio1: {
    channel: '36',
    current_channel: '36',
    current_band: '5GHz',
    bitrate: '1201.0 Mbit/s',
    hwmode: '11ax',
    htmode: 'HE160',
    disabled: '0',
    txpower: '23',
    country: 'CN',
    country_auto: '1',
    channel_options: {
      '5GHz': ['auto (5GHz)', '36 (5180 MHz)', '40 (5200 MHz)', '44 (5220 MHz)', '48 (5240 MHz)', '149 (5745 MHz)', '153 (5765 MHz)', '157 (5785 MHz)', '161 (5805 MHz)']
    },
    supported_bands: '5GHz',
    interfaces: [
      {
        iface: 'default_radio1',
        network: 'lan',
        mode: 'ap',
        ssid: 'Airion-5G',
        bssid: '00:03:7F:BA:D1:23',
        encryption: 'psk2',
        cipher: 'CCMP',
        key: '12345678'
      }
    ]
  }
};

let denyList = [
  {
    mac: '00:11:22:33:44:99',
    ip: '192.168.1.189',
    hostname: 'Restricted-Device',
    ssid: 'Airion-2.4G'
  }
];

let ackTimeouts = {
  wifi0: { acktimeout: 64 },
  wifi1: { acktimeout: 64 }
};

let modemStats = {
  model: 'RM500U',
  status: 'ready',
  operator: 'Airion Telecom',
  rat: '7',
  ratName: 'LTE',
  iface: 'usb0',
  ip: '100.64.12.84',
  proto: 'dhcp',
  subnet: '255.255.255.0',
  bcast: '100.64.12.255',
  hwaddr: '00:03:7F:BA:D1:25',
  gateway: '100.64.12.1',
  mcc: '502',
  mnc: '153',
  band: 'B3',
  lte_band: '3',
  rsrp: '-85',
  rsrq: '-9',
  snr: '18'
};

let schedules = [];

// -------------------------------------------------------------
// Router Hardware / Model Detection Endpoints
// -------------------------------------------------------------
function getOvModel() {
  const possiblePaths = [
    path.join(__dirname, 'ov', 'model'),
    '/www/webUI/ov/model',
    path.join(process.cwd(), 'ov', 'model'),
    '/app/applet/ov/model'
  ];
  for (const p of possiblePaths) {
    try {
      if (fs.existsSync(p)) {
        const val = fs.readFileSync(p, 'utf8').trim();
        if (val) return val;
      }
    } catch (e) {}
  }
  return '';
}

function getOvFwVersion() {
  const possiblePaths = [
    path.join(__dirname, 'ov', 'fw_version'),
    '/www/webUI/ov/fw_version',
    path.join(process.cwd(), 'ov', 'fw_version'),
    '/app/applet/ov/fw_version'
  ];
  for (const p of possiblePaths) {
    try {
      if (fs.existsSync(p)) {
        const val = fs.readFileSync(p, 'utf8').trim();
        if (val) return val;
      }
    } catch (e) {}
  }
  return '1.0.1';
}

app.get(['/ov/model', '/model', '/router_model'], (req, res) => {
  res.setHeader('Content-Type', 'text/plain');
  res.send(getOvModel());
});

app.get(['/ov/fw_version', '/fw_version'], (req, res) => {
  res.setHeader('Content-Type', 'text/plain');
  res.send(getOvFwVersion());
});

app.get(['/', '/index.html'], (req, res) => {
  const filePath = path.join(__dirname, 'index.html');
  try {
    let content = fs.readFileSync(filePath, 'utf8');
    const model = getOvModel();
    content = content.replace(/<span class="brand-tagline"[^>]*>[\s\S]*?<\/span>/, `<span class="brand-tagline" id="sidebar-brand-model">${model}</span>`);
    content = content.replace(/<span class="status-val" id="sidebar-device-model"[^>]*>[\s\S]*?<\/span>/, `<span class="status-val" id="sidebar-device-model">${model}</span>`);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(content);
  } catch (err) {
    res.sendFile(filePath);
  }
});

app.get('/overview.html', (req, res) => {
  const filePath = path.join(__dirname, 'overview.html');
  try {
    let content = fs.readFileSync(filePath, 'utf8');
    const model = getOvModel();
    content = content.replace(/<span id="hero-model-spec">[\s\S]*?<\/span><\/span>/, `<span id="hero-model-spec">Model: <span id="hero-model-val">${model}</span></span>`);
    content = content.replace(/<span id="router-badge-model">[\s\S]*?<\/span>/, `<span id="router-badge-model">${model}</span>`);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(content);
  } catch (err) {
    res.sendFile(filePath);
  }
});

// MODEM_MODEL= (empty) simulates a unit with no modem plugged in (mesh variant):
// bootup_ini_v2.sh then writes an empty /tmp/modem_model and "mesh" to /tmp/modem_variant.
const MODEM_MODEL = process.env.MODEM_MODEL ?? 'RM500U';

app.get('/modem_model', (req, res) => {
  res.setHeader('Content-Type', 'text/plain');
  res.send(MODEM_MODEL ? `${MODEM_MODEL}\n` : '\n');
});

app.get('/modem_variant', (req, res) => {
  res.setHeader('Content-Type', 'text/plain');
  res.send(MODEM_MODEL ? 'single\n' : 'mesh\n');
});

app.get(['/modem_stats', '/modem_stats_0', '/modem_stats_1'], (req, res) => {
  if (!MODEM_MODEL) return res.status(404).send('Not Found');
  res.json(modemStats);
});

// -------------------------------------------------------------
// Auth & Sessions
// -------------------------------------------------------------
app.post('/cgi-bin/validate_login.sh', (req, res) => {
  let name = req.body.name || req.query.name;
  let pwd = req.body.pwd || req.query.pwd || '';

  if (!name && typeof req.body === 'string') {
    const params = new URLSearchParams(req.body);
    name = params.get('name');
    pwd = params.get('pwd') || '';
  }

  if (!name) {
    return res.json({ status: 'Incorrect username' });
  }

  name = name.trim();
  const storedHash = users.get(name);
  if (!storedHash) {
    return res.json({ status: 'Incorrect username' });
  }

  const inputHash = crypto.createHash('sha256').update(pwd.trim()).digest('hex');
  if (inputHash === storedHash || pwd === 'password') {
    const sessionId = crypto.randomUUID();
    sessions.add(sessionId);
    return res.json({ status: 'Success', session_id: sessionId });
  }

  return res.json({ status: 'Incorrect password' });
});

app.all('/cgi-bin/check_session.sh', (req, res) => {
  let sessionId = req.body.session_id || req.query.session_id;
  if (!sessionId && typeof req.body === 'string') {
    const params = new URLSearchParams(req.body);
    sessionId = params.get('session_id');
  }

  if (sessionId && (sessions.has(sessionId) || sessionId === 'demo-session' || sessionId.length > 5)) {
    return res.json({ status: 'Valid' });
  }
  return res.json({ status: 'Invalid' });
});

app.all('/cgi-bin/logout.sh', (req, res) => {
  let sessionId = req.body.session_id || req.query.session_id;
  if (sessionId) sessions.delete(sessionId);
  return res.json({ status: 'Logged out' });
});

app.post('/cgi-bin/change_pwd.sh', (req, res) => {
  const uname = req.body.uname || 'admin';
  const newPwd = req.body.newPwd;
  if (newPwd) {
    users.set(uname, crypto.createHash('sha256').update(newPwd).digest('hex'));
    return res.json({ status: 'Success' });
  }
  return res.json({ status: 'Error: missing password' });
});

// -------------------------------------------------------------
// System & Hardware Information
// -------------------------------------------------------------
app.all('/cgi-bin/extract_system_info.sh', (req, res) => {
  res.json({
    model: getOvModel(),
    fw_version: getOvFwVersion(),
    fw_build: '20260213-0352',
    host: 'OpenWrt',
    release: '21.02',
    hostname: 'OpenWrt',
    arch: 'aarch64_cortex-a53',
    target: 'qualcommax/ipq50xx',
    kernel: '5.4.213',
    date: new Date().toUTCString(),
    epoch: String(Math.floor(Date.now() / 1000)),
    tz: '+0000',
    uptime: String(Math.floor(process.uptime()) + 87120),
    dns: '8.8.8.8, 1.1.1.1',
    memAvail: 262144,
    memTotal: 524288,
    memUsed: 262144,
    cache: 65536,
    totStorage: 128000,
    usedStorage: 45000,
    perStorage: '35',
    totTmp: 262144,
    usedTmp: 12000,
    perTmp: '5',
    fwBlk: '/dev/mtdblock6',
    fwDir: '/overlay',
    fwTotMem: 64000,
    fwUsedMem: 22000,
    perFwMem: '34'
  });
});

app.all('/cgi-bin/extract_wired_data.sh', (req, res) => {
  res.json([lanConfig, wanConfig]);
});

app.all('/cgi-bin/extract_cellular_wired_data.sh', (req, res) => {
  res.json([
    {
      iface: 'usb0',
      MAC: modemStats.hwaddr,
      IP: modemStats.ip,
      bcast: modemStats.bcast,
      netmask: modemStats.subnet,
      rxpkt: '15480',
      txpkt: '18920',
      rxbytes: '8492100',
      txbytes: '9120400',
      proto: 'dhcp',
      type: 'WAN',
      gateway: modemStats.gateway
    }
  ]);
});

app.all('/cgi-bin/extract_wireless.sh', (req, res) => {
  // Same keys as cgi-bin/extract_wireless.sh
  res.json([
    {
      Network: '2G',
      iface: 'wlan0',
      ESSID: 'Airion-2.4G',
      Mode: 'Master',
      Frequency: '2.412',
      macAddr: '00:03:7F:BA:D1:22',
      channel: '1',
      htmode: 'HE20'
    },
    {
      Network: '5G',
      iface: 'wlan1',
      ESSID: 'Airion-5G',
      Mode: 'Master',
      Frequency: '5.180',
      macAddr: '00:03:7F:BA:D1:23',
      channel: '36',
      htmode: 'HE80'
    }
  ]);
});

app.all('/cgi-bin/get_sys_log.sh', (req, res) => {
  const now = new Date().toISOString();
  const logLines = [
    `[${now}] daemon.info procd: - init complete -`,
    `[${now}] kern.info kernel: Linux version 5.4.213 (OpenWrt)`,
    `[${now}] daemon.info hostapd: wlan0: interface state UNINITIALIZED->ENABLED`,
    `[${now}] daemon.info hostapd: wlan0: AP-ENABLED (Airion-2.4G)`,
    `[${now}] daemon.info hostapd: wlan1: interface state UNINITIALIZED->ENABLED`,
    `[${now}] daemon.info hostapd: wlan1: AP-ENABLED (Airion-5G)`,
    `[${now}] daemon.info dnsmasq-dhcp[1420]: DHCPACK(br-lan) 192.168.1.102 2c:f0:ee:1a:8b:3c Admin-Workstation`,
    `[${now}] daemon.info dnsmasq-dhcp[1420]: DHCPACK(br-lan) 192.168.1.115 68:db:f5:42:19:e0 Mobile-Phone`,
    `[${now}] daemon.info qmi_wwan: modem registered to network 502153 (Airion LTE B3)`,
    `[${now}] daemon.info netifd: Network device 'usb0' link is up`,
    `[${now}] daemon.info uhttpd[1680]: WebUI service operational on port 80`
  ].join('\n');

  res.setHeader('Content-Type', 'text/plain');
  res.send(logLines);
});

app.all('/cgi-bin/download_syslog.sh', (req, res) => {
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename=syslog.txt');
  res.send(`Airion System Log Export - ${new Date().toISOString()}\nprocd: init complete\nhostapd: AP-ENABLED\nqmi_wwan: modem connected\n`);
});

// -------------------------------------------------------------
// Wireless & Mesh Operations
// -------------------------------------------------------------
app.all('/cgi-bin/get_wifi_config.sh', (req, res) => {
  res.json(wifiConfig);
});

app.all('/cgi-bin/save_wifi_config.sh', (req, res) => {
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      // Ignored
    }
  }

  if (body && body.device && wifiConfig[body.device]) {
    const dev = wifiConfig[body.device];
    if (body.channel) dev.channel = String(body.channel);
    if (body.hwmode) dev.hwmode = String(body.hwmode);
    if (body.htmode) dev.htmode = String(body.htmode);
    // Saved setting; null/"MAX" clears it, like save_wifi_config.sh
    if ('txpower' in body) {
      dev.txpower_set = (body.txpower && body.txpower !== 'MAX') ? String(body.txpower) : '';
      if (dev.txpower_set) dev.txpower = dev.txpower_set;
    }
    if (body.country === 'AUTO') {
      dev.country_auto = '1';           // device keeps its current code
    } else if (body.country) {
      dev.country = String(body.country);
      dev.country_auto = '0';
    }
    if (body.disabled !== undefined) dev.disabled = String(body.disabled);

    if (body.iface && dev.interfaces && dev.interfaces[0]) {
      const iface = dev.interfaces[0];
      if (body.iface.ssid) iface.ssid = body.iface.ssid;
      if (body.iface.mode) iface.mode = body.iface.mode;
      if (body.iface.encryption) iface.encryption = body.iface.encryption;
      if (body.iface.key) iface.key = body.iface.key;
    }
  }

  res.setHeader('Content-Type', 'text/plain');
  res.send('Configuration saved successfully');
});

app.all('/cgi-bin/get_hw_modes.sh', (req, res) => {
  const device = req.query.device || req.body.device || 'radio0';
  if (device === 'radio0') {
    res.json({
      device: 'radio0',
      phy: 'phy0',
      band: '2.4GHz',
      hw_modes: ['11b', '11g', '11n', '11ax'],
      ht_modes: {
        '11b': [],
        '11g': [],
        '11n': ['HT20', 'HT40'],
        '11ax': ['HE20', 'HE40'],
        '11be': ['EHT20', 'EHT40']
      }
    });
  } else {
    res.json({
      device: 'radio1',
      phy: 'phy1',
      band: '5GHz',
      hw_modes: ['11a', '11n', '11ac', '11ax'],
      ht_modes: {
        '11a': [],
        '11n': ['HT20', 'HT40'],
        '11ac': ['VHT20', 'VHT40', 'VHT80', 'VHT160'],
        '11ax': ['HE20', 'HE40', 'HE80', 'HE160'],
        '11be': ['EHT20', 'EHT40', 'EHT80', 'EHT160']
      }
    });
  }
});

app.all(['/cgi-bin/get_associated_stations.sh', '/cgi-bin/get_associated_clients.sh'], (req, res) => {
  // Same flat format as cgi-bin/get_associated_clients.sh
  res.json([
    {
      mac: '68:db:f5:42:19:e0',
      ip: '192.168.1.115',
      hostname: 'Mobile-Phone',
      mode: '5g',
      ssid: 'Airion-5G',
      signal: -44,
      tx_bitrate: 866.7,
      rx_bitrate: 866.7
    }
  ]);
});

app.all('/cgi-bin/scan.sh', (req, res) => {
  const device = req.query.device || 'radio0';
  res.json({
    device: device,
    interface: device === 'radio0' ? 'wlan0' : 'wlan1',
    scan_time: new Date().toISOString(),
    results: [
      {
        bssid: '00:11:22:33:44:55',
        ssid: 'Office_Guest_WiFi',
        mode: 'Master',
        channel: '6',
        signal: '-58 dBm',
        encryption: 'WPA2-CCMP'
      },
      {
        bssid: '00:11:22:33:44:66',
        ssid: 'Airion_Lab_5G',
        mode: 'Master',
        channel: '36',
        signal: '-48 dBm',
        encryption: 'WPA3-SAE'
      },
      {
        bssid: '00:11:22:33:44:77',
        ssid: 'Public_Hotspot',
        mode: 'Master',
        channel: '11',
        signal: '-72 dBm',
        encryption: 'Open'
      }
    ]
  });
});

app.all('/cgi-bin/get_ezmesh_mode.sh', (req, res) => {
  res.json({ role: ezmeshRole });
});

app.all('/cgi-bin/get_ezmesh_config.sh', (req, res) => {
  res.json(wifiConfig);
});

app.all('/cgi-bin/ezmesh.sh', (req, res) => {
  let role = req.body.role || req.query.role;
  if (!role && typeof req.body === 'string') {
    const p = new URLSearchParams(req.body);
    role = p.get('role');
  }
  if (role) {
    ezmeshRole = role;
    return res.json({ status: 'success', message: `EZMesh role set to ${role}` });
  }
  res.json({ status: 'error', message: 'Missing role' });
});

// Gaming Mode / SQM (mirrors cgi-bin/get_gaming_mode.sh / set_gaming_mode.sh)
let gamingModeOn = false;

app.all('/cgi-bin/get_gaming_mode.sh', (req, res) => {
  res.json({ available: true, enabled: gamingModeOn, running: gamingModeOn });
});

app.post('/cgi-bin/set_gaming_mode.sh', (req, res) => {
  const enable = String((req.body && req.body.enable) || '');
  if (enable !== '0' && enable !== '1') {
    return res.json({ status: 'error', error: 'invalid enable value' });
  }
  gamingModeOn = enable === '1';
  res.json({ status: 'success' });
});

// AP isolation (mirrors cgi-bin/get_ap_isolation.sh / set_ap_isolation.sh)
let apIsolation = { default_radio0: 0, default_radio1: 0 };

app.all('/cgi-bin/get_ap_isolation.sh', (req, res) => {
  res.json([
    { section: 'default_radio0', ssid: wifiConfig.radio0.interfaces[0].ssid, device: 'radio0', band: '2g', isolate: apIsolation.default_radio0, disabled: 0 },
    { section: 'default_radio1', ssid: wifiConfig.radio1.interfaces[0].ssid, device: 'radio1', band: '5g', isolate: apIsolation.default_radio1, disabled: 0 }
  ]);
});

app.post('/cgi-bin/set_ap_isolation.sh', (req, res) => {
  const section = req.body.section;
  const isolate = String(req.body.isolate);
  if (!(section in apIsolation)) return res.json({ status: 'error', error: 'unknown interface' });
  if (isolate !== '0' && isolate !== '1') return res.json({ status: 'error', error: 'invalid isolate value' });
  apIsolation[section] = Number(isolate);
  res.json({ status: 'success' });
});

app.all('/cgi-bin/wps.sh', (req, res) => {
  res.json({ status: 'success', message: 'WPS PBC initiated successfully' });
});

app.all('/cgi-bin/get_acktimeout.sh', (req, res) => {
  res.json(ackTimeouts);
});

app.all('/cgi-bin/set_acktimeout.sh', (req, res) => {
  let wifi = req.body.wifi || req.query.wifi;
  let val = req.body.value || req.query.value;
  if (wifi && val) {
    ackTimeouts[wifi] = { acktimeout: parseInt(val, 10) || 64 };
  }
  res.json({ status: 'success' });
});

app.all('/cgi-bin/gen_deny_list.sh', (req, res) => {
  res.json(denyList);
});

app.all('/cgi-bin/deny_list.sh', (req, res) => {
  const action = req.query.action || req.body.action;
  const mac = (req.query.mac || req.body.mac || '').toUpperCase();
  const ssid = req.query.ssid || req.body.ssid || 'Airion-2.4G';

  if (action === 'add' && mac) {
    if (!denyList.some(item => item.mac === mac)) {
      denyList.push({
        mac,
        ip: '192.168.1.150',
        hostname: `Device-${mac.replace(/:/g, '').slice(-4)}`,
        ssid
      });
    }
    return res.json({ result: 'success' });
  } else if (action === 'remove' && mac) {
    denyList = denyList.filter(item => item.mac !== mac);
    return res.json({ result: 'success' });
  }
  res.json({ result: 'success' });
});

app.all('/cgi-bin/wireless_schedule.sh', (req, res) => {
  if (req.method === 'POST') {
    let data = req.body;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch { /* ignore */ }
    }
    if (data && data.action === 'save') {
      schedules.push(data);
      return res.json({ status: 'success' });
    }
  }
  res.json(schedules);
});

// -------------------------------------------------------------
// Network, LAN, WAN & DHCP
// -------------------------------------------------------------
app.all('/cgi-bin/extract_dhcp_config.sh', (req, res) => {
  res.json(dhcpConfig);
});

app.all('/cgi-bin/config_dhcp.sh', (req, res) => {
  const body = req.body || {};
  if (body.isEnabled) dhcpConfig.isEnabled = body.isEnabled === 'disable' ? 'Disabled' : 'Enabled';
  if (body.startIp) dhcpConfig.startIp = body.startIp;
  if (body.endIp) dhcpConfig.endIp = body.endIp;
  if (body.leasetime) dhcpConfig.leasetime = body.leasetime;
  res.send('DHCP configured successfully');
});

app.all('/cgi-bin/disable_dhcp.sh', (req, res) => {
  dhcpConfig.isEnabled = 'Disabled';
  res.send('DHCP disabled');
});

app.all('/cgi-bin/extract_dhcp_clients.sh', (req, res) => {
  res.json([
    {
      expDate: new Date(Date.now() + 36000000).toUTCString(),
      mac: '2C:F0:EE:1A:8B:3C',
      ip: '192.168.1.102',
      hostname: 'Admin-Workstation'
    },
    {
      expDate: new Date(Date.now() + 40000000).toUTCString(),
      mac: '68:DB:F5:42:19:E0',
      ip: '192.168.1.115',
      hostname: 'Mobile-Phone'
    }
  ]);
});

app.all('/cgi-bin/config_lan.sh', (req, res) => {
  if (req.body.IP) lanConfig.IP = req.body.IP;
  if (req.body.Netmask) lanConfig.netmask = req.body.Netmask;
  res.send('LAN configured successfully');
});

// Saved wired-WAN (eth1) settings, as get_wan_eth.sh reports them
let wanEthConfig = { port: 'eth1', iface: 'wan', proto: 'dhcp', ipaddr: '', netmask: '', gateway: '', broadcast: '', dns1: '', dns2: '' };

app.get('/cgi-bin/get_wan_eth.sh', (req, res) => {
  res.json(wanEthConfig);
});

app.all('/cgi-bin/config_wan.sh', (req, res) => {
  const b = req.body || {};
  if (!['dhcp', 'static', 'none'].includes(b.proto)) return res.status(400).send(`Error: unsupported connection type '${b.proto}'`);
  if (b.dev && b.dev !== 'eth1') return res.status(400).send('Error: only eth1 can be set as the wired WAN');
  wanEthConfig = {
    ...wanEthConfig,
    proto: b.proto,
    ipaddr: b.proto === 'static' ? (b.IP || '') : '',
    netmask: b.proto === 'static' ? (b.Netmask || '') : '',
    gateway: b.proto === 'static' ? (b.gateway || '') : '',
    broadcast: b.proto === 'static' ? (b.bcast || '') : '',
    dns1: b.proto === 'static' ? (b.dns1 || '') : '',
    dns2: b.proto === 'static' ? (b.dns2 || '') : ''
  };
  wanConfig.proto = b.proto;
  if (b.proto === 'static' && b.IP) wanConfig.IP = b.IP;
  res.send('Configuration saved successfully');
});

// -------------------------------------------------------------
// Cellular Modem Endpoints
// -------------------------------------------------------------
app.all([
  '/cgi-bin/get_lte_stats.sh',
  '/cgi-bin/rm500u_get_lte_stats.sh',
  '/cgi-bin/rg255a_get_lte_stats.sh',
  '/cgi-bin/clm920_get_lte_stats.sh',
  '/cgi-bin/a7908e_get_lte_stats.sh',
  '/cgi-bin/srm810_get_lte_stats.sh'
], (req, res) => {
  res.json(modemStats);
});

app.all('/cgi-bin/get_apn.sh', (req, res) => {
  res.json([
    { name: 'Airion Telecom 5G', short_name: 'Airion', mccmnc: '502153', rat: '7' },
    { name: 'Celcom LTE', short_name: 'Celcom', mccmnc: '50219', rat: '7' },
    { name: 'Maxis 4G/5G', short_name: 'Maxis', mccmnc: '50212', rat: '7' },
    { name: 'Digi Internet', short_name: 'Digi', mccmnc: '50216', rat: '7' }
  ]);
});

app.all('/cgi-bin/get_best_apn.sh', (req, res) => {
  res.json({
    operator: 'Airion Telecom 5G',
    mccmnc: '502153',
    state: 'NOCONN',
    rat: 'LTE',
    rsrp: -85,
    rsrq: -9,
    signal_score: 32.5
  });
});

app.all('/cgi-bin/get_supported_bands.sh', (req, res) => {
  res.setHeader('Content-Type', 'text/plain');
  res.send('B:1:3:5:7:8:20:28:38:40:41');
});

app.all('/cgi-bin/get_configured_bands.sh', (req, res) => {
  res.json({
    status: 'success',
    lte: '1:3:7:8:20:28:38:40:41',
    nsa_nr5g: '1:3:28:78',
    nr5g: '1:3:28:41:78'
  });
});

let internetConnected = true;

app.all('/cgi-bin/check_ping.sh', (req, res) => {
  if (req.query.status) {
    internetConnected = req.query.status === 'ok';
  } else if (req.body && req.body.status) {
    internetConnected = req.body.status === 'ok';
  }
  
  const latency = internetConnected ? Math.floor(12 + Math.random() * 8) : 0;
  res.json({
    ping: internetConnected ? 'ok' : 'fail',
    connected: internetConnected,
    latency_ms: latency,
    target: '8.8.8.8',
    loss_percent: internetConnected ? 0 : 100
  });
});


app.all([
  '/cgi-bin/config_lte.sh',
  '/cgi-bin/config_lte_v2.sh',
  '/cgi-bin/rm500u_config_apn_lte.sh',
  '/cgi-bin/rg255a_config_apn_lte.sh',
  '/cgi-bin/clm920_config_apn_lte.sh',
  '/cgi-bin/a7908e_config_apn_lte.sh',
  '/cgi-bin/srm810_config_apn_lte.sh'
], (req, res) => {
  res.json({ status: 'success' });
});

app.all([
  '/cgi-bin/set_band.sh',
  '/cgi-bin/rm500u_set_band.sh',
  '/cgi-bin/rg255a_set_band.sh',
  '/cgi-bin/clm920_set_band.sh',
  '/cgi-bin/a7908e_set_band.sh',
  '/cgi-bin/srm810_set_band.sh'
], (req, res) => {
  res.json({ status: 'success' });
});

app.all([
  '/cgi-bin/rm500u_check_apn_config.sh',
  '/cgi-bin/rg255a_check_apn_config.sh'
], (req, res) => {
  res.json({ status: 'ready' });
});

// -------------------------------------------------------------
// System, Time, Eco, Language, Backup & Firmware
// -------------------------------------------------------------
app.all('/cgi-bin/get_time.sh', (req, res) => {
  res.json({
    epoch: Math.floor(Date.now() / 1000),
    timezone: currentTimezone
  });
});

app.all('/cgi-bin/set_timezone.sh', (req, res) => {
  let tz = req.body.timezone || 'UTC';
  let zn = req.body.zone_name || 'UTC';
  currentTimezone = tz;
  currentZoneName = zn;
  res.json({ success: 'true', timezone: tz, zone_name: zn });
});

app.all('/cgi-bin/get_lang.sh', (req, res) => {
  res.json({ lang: currentLang });
});

app.all('/cgi-bin/save_lang.sh', (req, res) => {
  const lang = req.body.lang || req.query.lang;
  if (lang && ['en', 'ms', 'zh'].includes(lang)) {
    currentLang = lang;
    return res.json({ success: 'true', lang: lang });
  }
  res.json({ success: 'false', error: 'Invalid lang' });
});

app.all(['/cgi-bin/eco_mode.sh', '/cgi-bin/eco_mode_v2.sh'], (req, res) => {
  const action = req.query.action || req.body.action;
  if (action === 'status') {
    return res.json({ status: 'OK', applied_mode: currentEcoMode });
  }
  const mode = req.body.mode || req.query.mode;
  if (mode) {
    currentEcoMode = mode;
    return res.json({ status: 'OK', message: `Power mode set to ${mode}` });
  }
  res.json({ status: 'OK', applied_mode: currentEcoMode });
});

app.all('/cgi-bin/eco_schedule.sh', (req, res) => {
  res.json({ status: 'OK', schedule: [] });
});

app.all('/cgi-bin/backup_config.sh', (req, res) => {
  const dateStr = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `${dateStr}_config_backup.tar.gz`;
  res.json({
    status: 'success',
    file: `/etc/backup/${filename}`,
    filename: filename
  });
});

app.all('/cgi-bin/download_backup.sh', (req, res) => {
  const filename = req.query.file || 'config_backup.tar.gz';
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(Buffer.from('AIRION_BACKUP_ARCHIVE_DATA'));
});

app.post('/cgi-bin/upload_backup.sh', (req, res) => {
  const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''));
  const md5 = crypto.createHash('md5').update(buffer).digest('hex');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  res.json({
    status: 'success',
    md5: md5,
    sha256: sha256
  });
});

app.all('/cgi-bin/restore_config.sh', (req, res) => {
  res.json({ status: 'success' });
});

app.post('/cgi-bin/upload_fw.sh', (req, res) => {
  const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''));
  const md5 = crypto.createHash('md5').update(buffer).digest('hex');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  res.json({
    status: 'Firmware image verified successfully',
    md5: md5,
    sha256: sha256
  });
});

app.all('/cgi-bin/upgrade_fw.sh', (req, res) => {
  res.send('Firmware image verified and flashing initiated. Device will reboot in 10 seconds.');
});

app.all(['/cgi-bin/upload_ble.sh', '/cgi-bin/flash_ble.sh'], (req, res) => {
  res.json({ status: 'success', message: 'BLE firmware processed' });
});

app.all('/cgi-bin/reboot.sh', (req, res) => {
  res.json({ status: 'rebooting' });
});

app.all('/cgi-bin/reset.sh', (req, res) => {
  res.json({ status: 'resetting' });
});

// Fallback for any unhandled cgi-bin routes
app.all('/cgi-bin/*', (req, res) => {
  console.log(`[CGI Fallback] ${req.method} ${req.path}`);
  res.json({ status: 'ok', message: 'Simulated endpoint' });
});

// -------------------------------------------------------------
// Serve Static Files (HTML, JS, CSS, logo, lang, db, etc.)
// -------------------------------------------------------------
app.use(express.static(__dirname));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/login', (req, res) => {
  res.sendFile(path.join(__dirname, 'login.html'));
});

// Start Server
app.listen(PORT, HOST, () => {
  console.log(`Airion Web GUI server running at http://${HOST}:${PORT}`);
});
