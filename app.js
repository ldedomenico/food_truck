/**
 * app.js — UI orchestration, card rendering, animation loop
 * Architecture: only tiempo_total & limite_espera are global.
 * All other params are configured individually per truck.
 */

// ── Palette for FT1–FT8 ─────────────────────────────────────────────────────
const FT_COLORS = [
  { accent: '#ffc72c', glow: 'rgba(255,199,44,0.3)', emoji: '🍟', name: "McDonald's" },
  { accent: '#ff0000', glow: 'rgba(255,0,0,0.3)',    emoji: '🍔', name: "Mostaza" },
  { accent: '#e31837', glow: 'rgba(227,24,55,0.3)',  emoji: '🍗', name: "KFC" },
  { accent: '#026fc2', glow: 'rgba(2,111,194,0.3)',  emoji: '🍔', name: "Wendy's" },
  { accent: '#ff6b35', glow: 'rgba(255,107,53,0.3)', emoji: '🥙', name: "Dean & Dennys" },
  { accent: '#ed7902', glow: 'rgba(237,121,2,0.3)',  emoji: '🍔', name: "Burger King" },
  { accent: '#005a9c', glow: 'rgba(0,90,156,0.3)',   emoji: '☕', name: "YPF Full" },
  { accent: '#008938', glow: 'rgba(0,137,56,0.3)',   emoji: '🥪', name: "Subway" },
];

// ── Global state ─────────────────────────────────────────────────────────────
const NUM_FT = 8;
let trucks = [];
let animFrameId = null;
let lastTimestamp = null;
let globalRunning = false;
let simSpeedMultiplier = 1;
let globalSimTime = 0;  // unified simulated clock (minutes)

// ── Only truly global params ──────────────────────────────────────────────────
let globalParams = {
  tiempo_total: 240,
  limite_espera: 5,
};

// ── Default per-truck param values (each truck gets its own copy) ─────────────
function defaultTruckParams(i) {
  const stocks = [220, 240, 270, 220, 110, 230, 210, 200];
  const ubicaciones = ['frente', 'cerca', 'central', 'banos', 'frente', 'cerca', 'central', 'banos'];
  const empBase = [6, 5, 2, 2, 5, 6, 5, 3];
  const empExtra = [0, 1, 0, 2, 1, 3, 1, 2];
  const mus = [0.45, 0.4950, 0.45, 0.54, 0.4950, 0.6075, 0.4950, 0.54];

  return {
    lambda_base: 0.4,
    mu_base: mus[i] !== undefined ? mus[i] : 0.45,
    ubicacion_elegida: ubicaciones[i] || 'cerca',
    empleados_base: empBase[i] !== undefined ? empBase[i] : 5,
    empleados_extra: empExtra[i] !== undefined ? empExtra[i] : -2,
    stock_inicial: stocks[i] !== undefined ? stocks[i] : 220,
    combos_por_cliente: 2,
    precio_venta: 16830,
    costo_mercaderia: 7800,
    salario_empleado: 150000,
    n_replicas: 30,
  };
}

// ── Utility ──────────────────────────────────────────────────────────────────
function fmtMoney(n) {
  if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
  if (Math.abs(n) >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(n).toLocaleString('es-AR');
}

// ── Background canvas (floating particles) ───────────────────────────────────
(function initBgCanvas() {
  const canvas = document.getElementById('bgCanvas');
  const ctx = canvas.getContext('2d');

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  const particles = Array.from({ length: 120 }, () => ({
    x: Math.random() * canvas.width,
    y: Math.random() * canvas.height,
    r: Math.random() * 1.5 + 0.5,
    vx: (Math.random() - 0.5) * 0.3,
    vy: (Math.random() - 0.5) * 0.3,
    alpha: Math.random() * 0.5 + 0.1,
    color: ['#ff6b35','#4fa3e8','#39d353','#a55eea','#ffd23f'][Math.floor(Math.random() * 5)],
  }));

  function drawBg() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of particles) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = p.alpha;
      ctx.fill();
      p.x += p.vx; p.y += p.vy;
      if (p.x < 0) p.x = canvas.width;
      if (p.x > canvas.width) p.x = 0;
      if (p.y < 0) p.y = canvas.height;
      if (p.y > canvas.height) p.y = 0;
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(drawBg);
  }
  drawBg();
})();

// ── Speed slider ─────────────────────────────────────────────────────────────
document.getElementById('simSpeed').addEventListener('input', function () {
  simSpeedMultiplier = parseInt(this.value);
  document.getElementById('speedDisplay').textContent = simSpeedMultiplier + '×';
});

// ── Chrono (shows simulated time, not wall-clock) ────────────────────
function chronoStart() {
  setChronoStatus('running');
}

function chronoPause() {
  setChronoStatus('paused');
}

function chronoReset() {
  globalSimTime = 0;
  document.getElementById('chronoDisplay').textContent = '000:00';
  document.getElementById('globalProgress').style.width = '0%';
  document.getElementById('globalProgressPct').textContent = '0%';
  setChronoStatus('ready');
}

function setChronoStatus(state) {
  const el = document.getElementById('chronoStatus');
  if (!el) return;
  const MAP = {
    ready:   { text: 'Listo',     cls: '' },
    running: { text: 'Corriendo ▶', cls: 'running' },
    paused:  { text: 'Pausado',   cls: '' },
    done:    { text: 'Finalizado ✓', cls: 'done' },
  };
  const m = MAP[state] || MAP.ready;
  el.textContent = m.text;
  el.className = 'chrono-status ' + m.cls;
}

function updateChronoDisplay() {
  // Show simulated time as MM:SS (minutes and sub-minute seconds)
  const simMin = Math.floor(globalSimTime);
  const simSec = Math.floor((globalSimTime - simMin) * 60);
  const display = String(simMin).padStart(3, '0') + ':' + String(simSec).padStart(2, '0');
  document.getElementById('chronoDisplay').textContent = display;
}

function updateGlobalProgress() {
  let totalPct = 0;
  let active = 0;
  trucks.forEach(t => {
    if (t.simState) {
      totalPct += Math.min(100, (t.simState.reloj / (t.params.tiempo_total || 240)) * 100);
      active++;
    }
  });
  const avg = active > 0 ? totalPct / NUM_FT : 0;
  document.getElementById('globalProgress').style.width = avg + '%';
  document.getElementById('globalProgressPct').textContent = avg.toFixed(0) + '%';
  // Check if all finished
  if (active > 0 && trucks.every(t => t.finished || !t.simState)) {
    setChronoStatus('done');
  }
}

// ── Global params (duration + wait limit only) ───────────────────────────────
function applyGlobalParam(key, value) {
  globalParams[key] = parseFloat(value);
  // Propagate both global params to all trucks
  trucks.forEach(t => { t.params[key] = globalParams[key]; });
}

// ── Build simulation params from truck ───────────────────────────────────────
function buildTruckSimParams(t) {
  return {
    tiempoTotal:       t.params.tiempo_total,
    lambdaBase:        t.params.lambda_base,
    muBase:            t.params.mu_base,
    ubicacionElegida:  t.params.ubicacion_elegida,
    empleadosBase:     t.params.empleados_base,
    empleadosExtra:    t.params.empleados_extra,
    stockInicial:      t.params.stock_inicial,
    limiteEspera:      t.params.limite_espera,
    combosPorCliente:  t.params.combos_por_cliente,
    precioVenta:       t.params.precio_venta,
    costoMercaderia:   t.params.costo_mercaderia,
    salarioEmpleado:   t.params.salario_empleado,
    nReplicas:         t.params.n_replicas,
  };
}

// ── Local param setter (called from card inputs) ──────────────────────────────
function setLocalParam(i, key, value) {
  const numKeys = [
    'lambda_base','mu_base','empleados_base','empleados_extra',
    'stock_inicial','combos_por_cliente',
    'precio_venta','costo_mercaderia','salario_empleado','n_replicas',
  ];
  trucks[i].params[key] = numKeys.includes(key) ? parseFloat(value) : value;
}

// ── Card params panel toggle ─────────────────────────────────────────────────
function toggleLocalParams(i) {
  const panel = document.getElementById(`localParams${i}`);
  const arrow = document.getElementById(`localArrow${i}`);
  panel.classList.toggle('open');
  arrow.classList.toggle('open');
}

// ── HTML builder for per-truck params grid ────────────────────────────────────
function buildParamsGrid(i, p) {
  const ubicOpts = ['frente', 'cerca', 'central', 'banos']
    .map(v => `<option value="${v}" ${p.ubicacion_elegida === v ? 'selected' : ''}>${v.charAt(0).toUpperCase() + v.slice(1)} ×${UBICACION_MULT[v].toFixed(2)}</option>`)
    .join('');

  return `
    <div class="ft-params-grid">

      <div class="ft-param-cell">
        <label>λ llegadas/min</label>
        <input type="number" id="lp_lambda${i}" value="${p.lambda_base}" step="0.05" min="0.05" max="5"
          onchange="setLocalParam(${i}, 'lambda_base', this.value)" />
      </div>

      <div class="ft-param-cell">
        <label>μ despachos/min</label>
        <input type="number" id="lp_mu${i}" value="${p.mu_base}" step="0.05" min="0.05" max="5"
          onchange="setLocalParam(${i}, 'mu_base', this.value)" />
      </div>

      <div class="ft-param-cell">
        <label>Ubicación</label>
        <select id="lp_ubic${i}" onchange="setLocalParam(${i}, 'ubicacion_elegida', this.value)">
          ${ubicOpts}
        </select>
      </div>

      <div class="ft-param-cell">
        <label>Empleados extra</label>
        <input type="number" id="lp_empExtra${i}" value="${p.empleados_extra}" min="-4" max="4"
          onchange="setLocalParam(${i}, 'empleados_extra', this.value)" />
      </div>

      <div class="ft-param-cell">
        <label>Empleados base</label>
        <input type="number" id="lp_empBase${i}" value="${p.empleados_base}" min="1" max="20"
          onchange="setLocalParam(${i}, 'empleados_base', this.value)" />
      </div>

      <div class="ft-param-cell">
        <label>Stock inicial</label>
        <input type="number" id="lp_stock${i}" value="${p.stock_inicial}" min="50" max="2000"
          onchange="setLocalParam(${i}, 'stock_inicial', this.value)" />
      </div>

      <div class="ft-param-cell">
        <label>Combos/cliente</label>
        <input type="number" id="lp_combos${i}" value="${p.combos_por_cliente}" min="1" max="10"
          onchange="setLocalParam(${i}, 'combos_por_cliente', this.value)" />
      </div>

      <div class="ft-param-cell">
        <label>Precio venta (ARS)</label>
        <input type="number" id="lp_precio${i}" value="${p.precio_venta}" min="100" max="200000" step="10"
          onchange="setLocalParam(${i}, 'precio_venta', this.value)" />
      </div>

      <div class="ft-param-cell">
        <label>Costo mercadería (ARS)</label>
        <input type="number" id="lp_costo${i}" value="${p.costo_mercaderia}" min="100" max="100000" step="10"
          onchange="setLocalParam(${i}, 'costo_mercaderia', this.value)" />
      </div>

      <div class="ft-param-cell">
        <label>Salario empleado (ARS)</label>
        <input type="number" id="lp_salario${i}" value="${p.salario_empleado}" min="10000" max="2000000" step="1000"
          onchange="setLocalParam(${i}, 'salario_empleado', this.value)" />
      </div>

    </div>
  `;
}

// ── Render all 8 FT cards ─────────────────────────────────────────────────────
function renderCards() {
  const grid = document.getElementById('ftGrid');
  grid.innerHTML = '';
  trucks = [];

  for (let i = 0; i < NUM_FT; i++) {
    const color = FT_COLORS[i];
    const params = {
      ...globalParams,
      ...defaultTruckParams(i),
    };
    const truck = {
      id: i, name: `${color.name} FT${i + 1}`, color, params,
      simState: null, running: false, finished: false, finalStats: null,
      // Chart history
      queueHistory: [], stockHistory: [], timeHistory: [],
      lastSampleReloj: -1,
    };
    trucks.push(truck);

    const card = document.createElement('div');
    card.className = 'ft-card';
    card.id = `ftCard${i}`;
    card.style.setProperty('--card-accent', color.accent);
    card.style.setProperty('--card-accent-glow', color.glow);

    card.innerHTML = `
      <!-- Header -->
      <div class="ft-card-header">
        <div class="ft-truck-info">
          <span class="ft-truck-emoji">${color.emoji}</span>
          <div class="ft-truck-name">${truck.name}</div>
        </div>
        <span class="ft-status-badge" id="badge${i}">Listo</span>
      </div>

      <!-- Progress bar -->
      <div class="ft-progress-wrap">
        <div class="ft-progress-fill" id="progress${i}"></div>
      </div>

      <!-- ρ intensity -->
      <div class="ft-rho-wrap">
        <span class="ft-rho-label">ρ intensidad de tráfico</span>
        <span class="ft-rho-value stable" id="rho${i}">—</span>
      </div>

      <!-- Live metrics 2×2 -->
      <div class="ft-metrics">
        <div class="ft-metric">
          <span class="ft-metric-label">👥 Atendidos</span>
          <span class="ft-metric-value" id="atendidos${i}">0</span>
        </div>
        <div class="ft-metric">
          <span class="ft-metric-label">🚶 Desertores</span>
          <span class="ft-metric-value" id="desertores${i}">0</span>
        </div>
        <div class="ft-metric">
          <span class="ft-metric-label">⏱ Tiempo de atención (min)</span>
          <span class="ft-metric-value" id="tAtencion${i}">—</span>
        </div>
        <div class="ft-metric">
          <span class="ft-metric-label">🕐 Reloj (min)</span>
          <span class="ft-metric-value" id="reloj${i}">0</span>
        </div>
      </div>

      <!-- Queue visualization -->
      <div class="ft-queue-section">
        <div class="ft-queue-label">🧍 Cola actual: <span class="ft-queue-count" id="queueCount${i}">0</span> personas</div>
        <div class="ft-queue-visual" id="queue${i}">
          <span style="color:var(--text-muted);font-size:0.75rem">Sin datos</span>
        </div>
      </div>

      <!-- Real-time Charts -->
      <div class="ft-charts">
        <div class="ft-chart-wrap">
          <div class="ft-chart-header">
            <span class="ft-chart-label" style="color:var(--card-accent)">📈 Cola</span>
            <span class="ft-chart-cur" id="chartQueueCur${i}">0</span>
          </div>
          <canvas id="chartQueue${i}" class="ft-chart-canvas" height="72"></canvas>
        </div>
        <div class="ft-chart-wrap">
          <div class="ft-chart-header">
            <span class="ft-chart-label" style="color:var(--accent-teal)">📦 Stock</span>
            <span class="ft-chart-cur" id="chartStockCur${i}">—</span>
          </div>
          <canvas id="chartStock${i}" class="ft-chart-canvas" height="72"></canvas>
        </div>
      </div>

      <!-- Stock bar -->
      <div class="ft-stock-section">
        <div class="ft-stock-header">
          <span class="ft-stock-label">📦 Stock restante</span>
          <span class="ft-stock-value" id="stockVal${i}">—</span>
        </div>
        <div class="ft-stock-bar-track">
          <div class="ft-stock-bar-fill" id="stockBar${i}" style="width:100%"></div>
        </div>
      </div>

      <!-- Ganancia -->
      <div class="ft-ganancia-display">
        <div class="ft-ganancia-label">💰 Ganancia actual</div>
        <div class="ft-ganancia-value" id="ganancia${i}">$0</div>
      </div>

      <!-- Parameters panel (collapsible) -->
      <div class="ft-params-header" onclick="toggleLocalParams(${i})">
        <span class="ft-params-header-label">⚙️ Parámetros</span>
        <span class="ft-params-collapse-arrow" id="localArrow${i}">▶</span>
      </div>
      <div class="ft-local-params" id="localParams${i}">
        ${buildParamsGrid(i, params)}
      </div>

      <!-- Card actions -->
      <div class="ft-card-actions">
        <button class="btn btn-primary btn-sm" id="btnStart${i}" onclick="startTruck(${i})">▶ Iniciar</button>
        <button class="btn btn-secondary btn-sm" id="btnPause${i}" onclick="pauseTruck(${i})" disabled>⏸ Pausar</button>
        <button class="btn btn-danger btn-sm" id="btnReset${i}" onclick="resetTruck(${i})">↺ Reset</button>
      </div>
    `;
    grid.appendChild(card);
  }
}

// ── Card UI updates (real-time) ───────────────────────────────────────────────
function updateCardUI(i) {
  const t = trucks[i];
  const s = t.simState;
  if (!s) return;

  // Progress
  const pct = Math.min(100, (s.reloj / s.tiempoMax) * 100);
  document.getElementById(`progress${i}`).style.width = pct + '%';
  document.getElementById(`reloj${i}`).textContent = s.reloj.toFixed(1);

  // Atendidos / desertores
  document.getElementById(`atendidos${i}`).textContent = s.atendidos;
  const desEl = document.getElementById(`desertores${i}`);
  desEl.textContent = s.desertores;
  desEl.className = 'ft-metric-value' + (s.desertores > 0 ? ' warning' : '');

  // Avg service time
  document.getElementById(`tAtencion${i}`).textContent = (1 / s.mu).toFixed(2);

  // Queue dots
  updateQueueViz(i, s.cola);

  // Stock bar
  const stockPct = Math.max(0, (s.stock / t.params.stock_inicial) * 100);
  document.getElementById(`stockVal${i}`).textContent = s.stock.toFixed(0);
  const bar = document.getElementById(`stockBar${i}`);
  bar.style.width = stockPct + '%';
  bar.className = 'ft-stock-bar-fill' + (stockPct < 20 ? ' low' : '');

  // Estimated ganancia (running)
  const dotacion = t.params.empleados_base + t.params.empleados_extra;
  const ganEst = calcularBeneficio(
    s.atendidos, s.stock,
    t.params.precio_venta, t.params.costo_mercaderia,
    t.params.salario_empleado, dotacion, t.params.combos_por_cliente
  );
  const ganEl = document.getElementById(`ganancia${i}`);
  ganEl.textContent = fmtMoney(ganEst);
  ganEl.className = 'ft-ganancia-value' + (ganEst < 0 ? ' negative' : '');
  const ganContainer = ganEl.parentElement;
  if (ganContainer) {
    ganContainer.className = 'ft-ganancia-display' + (ganEst < 0 ? ' negative' : '');
  }

  // Rho
  const rhoVal = s.lam / s.mu;
  const rhoEl = document.getElementById(`rho${i}`);
  rhoEl.textContent = rhoVal.toFixed(3);
  rhoEl.className = 'ft-rho-value ' + (rhoVal >= 1 ? 'unstable' : 'stable');

  // ── Charts: sample every 2 simulated minutes ────────────────────────────────
  const SAMPLE_INTERVAL = 2; // simulated minutes between samples
  if (s.reloj - t.lastSampleReloj >= SAMPLE_INTERVAL) {
    t.lastSampleReloj = s.reloj;
    t.timeHistory.push(s.reloj);
    t.queueHistory.push(s.cola);
    t.stockHistory.push(s.stock);
    // Keep last 120 samples max
    if (t.timeHistory.length > 120) {
      t.timeHistory.shift();
      t.queueHistory.shift();
      t.stockHistory.shift();
    }
  }
  // Always redraw charts (even between samples, for smooth cursor)
  redrawCharts(i);
}

function updateQueueViz(i, cola) {
  const container = document.getElementById(`queue${i}`);
  container.innerHTML = '';
  const countEl = document.getElementById(`queueCount${i}`);
  if (countEl) countEl.textContent = cola;
  const maxDots = 20;
  const show = Math.min(cola, maxDots);
  for (let j = 0; j < show; j++) {
    const dot = document.createElement('span');
    dot.className = 'person-dot';
    container.appendChild(dot);
  }
  if (cola > maxDots) {
    const span = document.createElement('span');
    span.className = 'ft-queue-overflow';
    span.textContent = `+${cola - maxDots} más`;
    container.appendChild(span);
  }
  if (cola === 0) {
    const span = document.createElement('span');
    span.style.cssText = 'color:var(--accent-green);font-size:0.75rem;';
    span.textContent = '✓ Cola vacía';
    container.appendChild(span);
  }
}

// ── Mini line chart renderer ──────────────────────────────────────────────────
function drawMiniChart(canvas, data, maxVal, accentColor, fillColorStop) {
  const W = canvas.clientWidth || canvas.width;
  const H = canvas.height;
  canvas.width = W; // sync internal size to CSS size
  const ctx = canvas.getContext('2d');
  const n = data.length;

  // Background
  ctx.clearRect(0, 0, W, H);

  if (n < 2) {
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.font = '10px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Sin datos aún…', W / 2, H / 2 + 4);
    return;
  }

  const PAD = { top: 6, right: 6, bottom: 18, left: 28 };
  const cW = W - PAD.left - PAD.right;
  const cH = H - PAD.top - PAD.bottom;
  const yMax = Math.max(maxVal, 1);

  const xOf = (idx) => PAD.left + (idx / (n - 1)) * cW;
  const yOf = (v)   => PAD.top + cH - (v / yMax) * cH;

  // Grid lines
  ctx.strokeStyle = 'rgba(0,0,0,0.08)';
  ctx.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const gy = PAD.top + (g / 4) * cH;
    ctx.beginPath();
    ctx.moveTo(PAD.left, gy);
    ctx.lineTo(PAD.left + cW, gy);
    ctx.stroke();
  }

  // Y-axis ticks
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.font = '8px JetBrains Mono, monospace';
  ctx.textAlign = 'right';
  for (let g = 0; g <= 2; g++) {
    const val = Math.round((yMax * (1 - g / 2)));
    const gy = PAD.top + (g / 2) * cH;
    ctx.fillText(val, PAD.left - 3, gy + 3);
  }

  // X-axis labels (start / end time)
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  ctx.font = '8px JetBrains Mono, monospace';
  // (skip for brevity — time axis is implicit)

  // Filled area gradient (hex → rgba helper)
  function hexToRgba(hex, alpha) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  const gradTop = accentColor.startsWith('#') ? hexToRgba(accentColor, 0.35) : accentColor;
  const grad = ctx.createLinearGradient(0, PAD.top, 0, PAD.top + cH);
  grad.addColorStop(0, gradTop);
  grad.addColorStop(1, 'rgba(0,0,0,0)');

  ctx.beginPath();
  ctx.moveTo(xOf(0), yOf(data[0]));
  for (let k = 1; k < n; k++) ctx.lineTo(xOf(k), yOf(data[k]));
  ctx.lineTo(xOf(n - 1), PAD.top + cH);
  ctx.lineTo(xOf(0), PAD.top + cH);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Line
  ctx.beginPath();
  ctx.moveTo(xOf(0), yOf(data[0]));
  for (let k = 1; k < n; k++) {
    // Smooth with quadratic bezier for small datasets, linear otherwise
    ctx.lineTo(xOf(k), yOf(data[k]));
  }
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 1.8;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Current value dot
  const lastX = xOf(n - 1);
  const lastY = yOf(data[n - 1]);
  ctx.beginPath();
  ctx.arc(lastX, lastY, 3, 0, Math.PI * 2);
  ctx.fillStyle = accentColor;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function redrawCharts(i) {
  const t = trucks[i];
  if (t.queueHistory.length < 1) return;

  // Queue chart
  const qCanvas = document.getElementById(`chartQueue${i}`);
  if (qCanvas) {
    const maxQ = Math.max(...t.queueHistory, 5);
    drawMiniChart(qCanvas, t.queueHistory, maxQ, t.color.accent);
    const curEl = document.getElementById(`chartQueueCur${i}`);
    if (curEl) curEl.textContent = t.queueHistory[t.queueHistory.length - 1];
  }

  // Stock chart
  const sCanvas = document.getElementById(`chartStock${i}`);
  if (sCanvas) {
    drawMiniChart(sCanvas, t.stockHistory, t.params.stock_inicial, '#26d0ce');
    const curEl = document.getElementById(`chartStockCur${i}`);
    if (curEl) curEl.textContent = Math.round(t.stockHistory[t.stockHistory.length - 1]);
  }
}

function setCardRunning(i, running) {
  const card = document.getElementById(`ftCard${i}`);
  const badge = document.getElementById(`badge${i}`);
  const startBtn = document.getElementById(`btnStart${i}`);
  const pauseBtn = document.getElementById(`btnPause${i}`);
  if (running) {
    card.className = 'ft-card running';
    card.style.setProperty('--card-accent', trucks[i].color.accent);
    card.style.setProperty('--card-accent-glow', trucks[i].color.glow);
    badge.className = 'ft-status-badge running';
    badge.textContent = 'Vendiendo';
    startBtn.disabled = true;
    pauseBtn.disabled = false;
  } else {
    card.classList.remove('running');
    badge.className = 'ft-status-badge';
    badge.textContent = 'Pausado';
    startBtn.disabled = false;
    pauseBtn.disabled = true;
  }
}

function setCardFinished(i) {
  const card = document.getElementById(`ftCard${i}`);
  card.className = 'ft-card finished';
  document.getElementById(`badge${i}`).className = 'ft-status-badge finished';
  document.getElementById(`badge${i}`).textContent = 'Finalizado';
  document.getElementById(`btnStart${i}`).disabled = true;
  document.getElementById(`btnPause${i}`).disabled = true;
  document.getElementById(`progress${i}`).style.width = '100%';
}

// ── Show final simulation stats ──────────────────────────────────────────────
function showFinalStats(i, stats) {
  const ganEl = document.getElementById(`ganancia${i}`);
  ganEl.textContent = fmtMoney(stats.gananciaPromedio);
  ganEl.className = 'ft-ganancia-value' + (stats.gananciaPromedio < 0 ? ' negative' : '');
  const ganContainer = ganEl.parentElement;
  if (ganContainer) {
    ganContainer.className = 'ft-ganancia-display' + (stats.gananciaPromedio < 0 ? ' negative' : '');
  }

  const rhoEl = document.getElementById(`rho${i}`);
  rhoEl.textContent = stats.rho.toFixed(3);
  rhoEl.className = 'ft-rho-value ' + (stats.estable ? 'stable' : 'unstable');

  document.getElementById(`atendidos${i}`).textContent = stats.atendidosPromedio.toFixed(0);
  document.getElementById(`desertores${i}`).textContent = stats.desertolesPromedio.toFixed(0);
}

// ── Individual truck controls ─────────────────────────────────────────────────
function startTruck(i) {
  const t = trucks[i];
  if (t.finished) return;
  if (!t.simState) {
    t.simState = crearEstadoInicial({
      tiempoTotal:      t.params.tiempo_total,
      lambdaBase:       t.params.lambda_base,
      muBase:           t.params.mu_base,
      ubicacionElegida: t.params.ubicacion_elegida,
      empleadosBase:    t.params.empleados_base,
      empleadosExtra:   t.params.empleados_extra,
      stockInicial:     t.params.stock_inicial,
      limiteEspera:     t.params.limite_espera,
      combosPorCliente: t.params.combos_por_cliente,
    });
    t.simState.params = t.params;
  }
  t.running = true;
  setCardRunning(i, true);
  if (!globalRunning) startAnimLoop();
}

function pauseTruck(i) {
  trucks[i].running = false;
  setCardRunning(i, false);
  if (!trucks.some(t => t.running)) {
    stopAnimLoop();
    document.getElementById('btnPauseAll').disabled = true;
  }
}

function resetTruck(i) {
  const t = trucks[i];
  t.running = false;
  t.finished = false;
  t.simState = null;
  t.finalStats = null;
  // Clear chart history
  t.queueHistory = [];
  t.stockHistory = [];
  t.timeHistory = [];
  t.lastSampleReloj = -1;
  // Clear chart canvases
  ['chartQueue', 'chartStock'].forEach(prefix => {
    const c = document.getElementById(`${prefix}${i}`);
    if (c) { const ctx = c.getContext('2d'); ctx.clearRect(0, 0, c.width, c.height); }
  });
  const curQ = document.getElementById(`chartQueueCur${i}`);
  const curS = document.getElementById(`chartStockCur${i}`);
  if (curQ) curQ.textContent = '0';
  if (curS) curS.textContent = '—';

  const card = document.getElementById(`ftCard${i}`);
  card.className = 'ft-card';
  card.style.setProperty('--card-accent', t.color.accent);
  card.style.setProperty('--card-accent-glow', t.color.glow);

  document.getElementById(`badge${i}`).className = 'ft-status-badge';
  document.getElementById(`badge${i}`).textContent = 'Listo';
  document.getElementById(`progress${i}`).style.width = '0%';
  document.getElementById(`atendidos${i}`).textContent = '0';
  document.getElementById(`desertores${i}`).textContent = '0';
  document.getElementById(`tAtencion${i}`).textContent = '—';
  document.getElementById(`reloj${i}`).textContent = '0';
  document.getElementById(`stockVal${i}`).textContent = '—';
  document.getElementById(`stockBar${i}`).style.width = '100%';
  document.getElementById(`ganancia${i}`).textContent = '$0';
  document.getElementById(`rho${i}`).textContent = '—';
  document.getElementById(`btnStart${i}`).disabled = false;
  document.getElementById(`btnPause${i}`).disabled = true;
  updateQueueViz(i, 0);
  updateSummaryBar();
  updateRanking();
}

// ── Global controls ───────────────────────────────────────────────────────────
function startAllSimulations() {
  trucks.forEach((_, i) => { if (!trucks[i].finished) startTruck(i); });
  document.getElementById('btnStartAll').disabled = true;
  document.getElementById('btnPauseAll').disabled = false;
}

function pauseAllSimulations() {
  trucks.forEach((_, i) => pauseTruck(i));
  document.getElementById('btnStartAll').disabled = false;
  document.getElementById('btnPauseAll').disabled = true;
}

function resetAllSimulations() {
  stopAnimLoop();
  trucks.forEach((_, i) => resetTruck(i));
  chronoReset();
  document.getElementById('btnStartAll').disabled = false;
  document.getElementById('btnPauseAll').disabled = true;
}

// ── Animation loop ────────────────────────────────────────────────────────────
function startAnimLoop() {
  if (animFrameId) return;
  globalRunning = true;
  lastTimestamp = null;
  chronoStart();
  animFrameId = requestAnimationFrame(animLoop);
}

function stopAnimLoop() {
  if (animFrameId) cancelAnimationFrame(animFrameId);
  animFrameId = null;
  globalRunning = false;
  chronoPause();
}

function animLoop(timestamp) {
  if (!lastTimestamp) lastTimestamp = timestamp;
  const dtReal = (timestamp - lastTimestamp) / 1000; // real seconds
  lastTimestamp = timestamp;

  // At 1×: 60 real seconds = 1 simulated minute (true real-time)
  const dtSim = (dtReal / 60) * simSpeedMultiplier;
  globalSimTime = Math.min(globalSimTime + dtSim, globalParams.tiempo_total);

  let anyRunning = false;

  for (let i = 0; i < NUM_FT; i++) {
    const t = trucks[i];
    if (!t.running || !t.simState || t.finished) continue;
    anyRunning = true;

    // All trucks advance to the same unified clock
    simularJornadaTick(t.simState, globalSimTime);
    updateCardUI(i);

    if (t.simState.done) {
      t.running = false;
      t.finished = true;
      
      const s = t.simState;
      const dotacion = t.params.empleados_base + t.params.empleados_extra;
      const gananciaReal = calcularBeneficio(
        s.atendidos, s.stock,
        t.params.precio_venta, t.params.costo_mercaderia,
        t.params.salario_empleado, dotacion, t.params.combos_por_cliente
      );

      t.finalStats = {
        rho: s.lam / s.mu,
        estable: (s.lam / s.mu) < 1,
        gananciaPromedio: gananciaReal,
        atendidosPromedio: s.atendidos,
        desertolesPromedio: s.desertores
      };

      showFinalStats(i, t.finalStats);
      setCardFinished(i);
      updateSummaryBar();
      updateRanking();
    }
  }

  updateSummaryBar();
  updateChronoDisplay();
  updateRanking();

  if (anyRunning) {
    animFrameId = requestAnimationFrame(animLoop);
  } else {
    stopAnimLoop();
    document.getElementById('btnStartAll').disabled = false;
    document.getElementById('btnPauseAll').disabled = true;

    if (trucks.every(t => t.finished)) {
      setChronoStatus('done');
    }
  }
}

// ── Summary / global progress ─────────────────────────────────────────────────
function updateSummaryBar() {
  let totalPct = 0;

  trucks.forEach(t => {
    totalPct += t.simState
      ? Math.min(100, (t.simState.reloj / (t.params.tiempo_total || 240)) * 100)
      : 0;
  });

  const avgPct = totalPct / NUM_FT;
  const progressEl = document.getElementById('globalProgress');
  const pctEl = document.getElementById('globalProgressPct');
  if (progressEl) progressEl.style.width = avgPct + '%';
  if (pctEl) pctEl.textContent = avgPct.toFixed(0) + '%';
}

// ── Helper to get current profit ──────────────────────────────────────────────
function obtenerGananciaActual(t) {
  if (t.finalStats) {
    return t.finalStats.gananciaPromedio;
  }
  if (t.simState) {
    const s = t.simState;
    const dotacion = t.params.empleados_base + t.params.empleados_extra;
    return calcularBeneficio(
      s.atendidos, s.stock,
      t.params.precio_venta, t.params.costo_mercaderia,
      t.params.salario_empleado, dotacion, t.params.combos_por_cliente
    );
  }
  return 0;
}

// ── Ranking ───────────────────────────────────────────────────────────────────
function updateRanking() {
  const rankingData = trucks
    .map(t => ({ name: t.name, color: t.color, ganancia: obtenerGananciaActual(t) }))
    .sort((a, b) => b.ganancia - a.ganancia);

  const maxGan = Math.max(...rankingData.map(t => Math.abs(t.ganancia)), 1);
  const rankList = document.getElementById('rankingList');
  if (!rankList) return;
  rankList.innerHTML = '';

  const medals = ['🥇', '🥈', '🥉'];
  const medalClass = ['gold', 'silver', 'bronze'];

  rankingData.forEach((item, idx) => {
    const div = document.createElement('div');
    div.className = 'ranking-item';
    div.style.borderLeft = `3px solid ${item.color.accent}`;

    const barPct = (Math.abs(item.ganancia) / maxGan) * 100;
    const isPos = item.ganancia >= 0;

    div.innerHTML = `
      <span class="rank-pos ${medalClass[idx] || 'other'}">${medals[idx] || (idx + 1)}</span>
      <span class="rank-name" style="color:${item.color.accent}">${item.name}</span>
      <div class="rank-bar-wrap">
        <div class="rank-bar-fill" style="width:${barPct}%;background:${isPos ? item.color.accent : 'var(--accent-red)'}"></div>
      </div>
      <span class="rank-ganancia ${isPos ? 'positive' : 'negative'}">${fmtMoney(item.ganancia)}</span>
    `;
    rankList.appendChild(div);
  });
}

// ── Init ──────────────────────────────────────────────────────────────────────
renderCards();
updateRanking();
