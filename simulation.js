/**
 * simulation.js — Core Monte Carlo engine (JS port of the Python notebook)
 * Implements the M/M/1 queue simulation with discrete-event logic.
 */

// ── Helpers ────────────────────────────────────────────────────────────────

function expRandom(rate) {
  // Exponential distribution via inverse-transform
  return -Math.log(1 - Math.random()) / rate;
}

const UBICACION_MULT = { frente: 1.20, cerca: 1.15, central: 1.00, banos: 0.85 };
const EFICIENCIA_EXTRA = { 4: 0.50, 3: 0.35, 2: 0.20, 1: 0.10, 0: 0.00, '-1': -0.15, '-2': -0.30, '-3': -0.45, '-4': -0.60 };

// ── Benefit calculator ──────────────────────────────────────────────────────

function calcularBeneficio(atendidos, stockFinal, precioVenta, costoMercaderia, salarioEmpleado, dotacionPersonal, combosPorCliente) {
  const ingresos = atendidos * precioVenta * combosPorCliente;
  const costoVentas = atendidos * costoMercaderia * combosPorCliente;
  const costoSobrante = stockFinal * costoMercaderia;
  const costosFijos = dotacionPersonal * salarioEmpleado;
  return ingresos - costoVentas - costoSobrante - costosFijos;
}

// ── Single run simulation ───────────────────────────────────────────────────

function simularJornada(lam, mu, servidores, tiempoMax, stockInicial, limiteEspera, combosPorCliente) {
  let reloj = 0;
  let cola = 0;
  let atendidos = 0;
  let desertores = 0;
  let stock = stockInicial;

  let proxLlegada = expRandom(lam);
  const finServicio = new Array(servidores).fill(Infinity);

  while (reloj < tiempoMax) {
    const proxEvento = Math.min(proxLlegada, ...finServicio);
    if (proxEvento > tiempoMax) break;

    reloj = proxEvento;

    if (reloj === proxLlegada) {
      // Arrival event
      const esperaEstimada = cola / mu;
      if (esperaEstimada > limiteEspera) {
        desertores++;
      } else {
        cola++;
      }
      proxLlegada = reloj + expRandom(lam);
    } else {
      // Service completion event
      const sId = finServicio.indexOf(reloj);
      if (stock >= combosPorCliente) {
        cola = Math.max(0, cola - 1);
        atendidos++;
        stock -= combosPorCliente;
        finServicio[sId] = Infinity;
      } else {
        break; // stockout
      }
    }

    // Start next service if server free and queue non-empty
    const freeIdx = finServicio.indexOf(Infinity);
    if (freeIdx !== -1 && cola > 0) {
      finServicio[freeIdx] = reloj + expRandom(mu);
    }
  }

  return { atendidos, desertores, stockFinal: Math.max(stock, 0) };
}

// ── Streaming simulation (step-by-step for real-time UI) ───────────────────

/**
 * Runs one "tick" of the simulation, processing up to maxEvents events or
 * until reloj > targetTime. Returns updated state.
 */
function simularJornadaTick(state, targetReloj) {
  let { reloj, cola, atendidos, desertores, stock, proxLlegada, finServicio,
        lam, mu, servidores, tiempoMax, limiteEspera, combosPorCliente } = state;

  let events = 0;
  const MAX_EVENTS_PER_TICK = 50;

  while (reloj < targetReloj && reloj < tiempoMax && events < MAX_EVENTS_PER_TICK) {
    const proxEvento = Math.min(proxLlegada, ...finServicio);
    if (proxEvento > tiempoMax || proxEvento > targetReloj) break;

    reloj = proxEvento;
    events++;

    if (reloj === proxLlegada) {
      const esperaEstimada = cola / mu;
      if (esperaEstimada > limiteEspera) {
        desertores++;
      } else {
        cola++;
      }
      proxLlegada = reloj + expRandom(lam);
    } else {
      const sId = finServicio.indexOf(reloj);
      if (stock >= combosPorCliente) {
        cola = Math.max(0, cola - 1);
        atendidos++;
        stock -= combosPorCliente;
        finServicio[sId] = Infinity;
      } else {
        // stockout — end early
        state.done = true;
        break;
      }
    }

    const freeIdx = finServicio.indexOf(Infinity);
    if (freeIdx !== -1 && cola > 0) {
      finServicio[freeIdx] = reloj + expRandom(mu);
    }
  }

  if (!state.done && events < MAX_EVENTS_PER_TICK) {
    reloj = Math.min(targetReloj, tiempoMax);
  }

  if (reloj >= tiempoMax) state.done = true;

  return Object.assign(state, { reloj, cola, atendidos, desertores, stock, proxLlegada, finServicio });
}

// ── Full Monte Carlo (for final summary stats) ──────────────────────────────

function ejecutarMonteCarloCompleto(params) {
  const {
    tiempoTotal, lambdaBase, muBase, ubicacionElegida,
    empleadosBase, empleadosExtra, stockInicial,
    limiteEspera, combosPorCliente, precioVenta,
    costoMercaderia, salarioEmpleado, nReplicas
  } = params;

  const multUbic = UBICACION_MULT[ubicacionElegida] ?? 1.0;
  const lambdaSim = lambdaBase * multUbic;
  const efic = EFICIENCIA_EXTRA[String(empleadosExtra)] ?? 0;
  const muSim = muBase * (1 + efic);
  const dotacion = empleadosBase + empleadosExtra;

  const resultados = [];
  for (let i = 0; i < nReplicas; i++) {
    const { atendidos, desertores, stockFinal } = simularJornada(
      lambdaSim, muSim, 1, tiempoTotal, stockInicial, limiteEspera, combosPorCliente
    );
    const ganancia = calcularBeneficio(atendidos, stockFinal, precioVenta, costoMercaderia, salarioEmpleado, dotacion, combosPorCliente);
    resultados.push({ atendidos, desertores, stockFinal, ganancia, stockout: stockFinal <= 0 ? 1 : 0 });
  }

  const n = resultados.length;
  const avg = (key) => resultados.reduce((s, r) => s + r[key], 0) / n;
  const avgAt = avg('atendidos');
  const avgGan = avg('ganancia');

  return {
    rho: lambdaSim / muSim,
    estable: (lambdaSim / muSim) < 1,
    gananciaPromedio: avgGan,
    desvioEstandar: Math.sqrt(resultados.reduce((s, r) => s + Math.pow(r.ganancia - avgGan, 2), 0) / n),
    atendidosPromedio: avgAt,
    desertolesPromedio: avg('desertores'),
    stockSobrantePromedio: avg('stockFinal'),
    probStockout: avg('stockout'),
    gananciaPorCliente: avgAt > 0 ? avgGan / avgAt : 0
  };
}

// ── State factory ────────────────────────────────────────────────────────────

function crearEstadoInicial(params) {
  const { tiempoTotal, lambdaBase, muBase, ubicacionElegida,
          empleadosBase, empleadosExtra, stockInicial,
          limiteEspera, combosPorCliente } = params;

  const multUbic = UBICACION_MULT[ubicacionElegida] ?? 1.0;
  const lambdaSim = lambdaBase * multUbic;
  const efic = EFICIENCIA_EXTRA[String(empleadosExtra)] ?? 0;
  const muSim = muBase * (1 + efic);

  return {
    reloj: 0,
    cola: 0,
    atendidos: 0,
    desertores: 0,
    stock: stockInicial,
    proxLlegada: expRandom(lambdaSim),
    finServicio: [Infinity],
    lam: lambdaSim,
    mu: muSim,
    servidores: 1,
    tiempoMax: tiempoTotal,
    limiteEspera,
    combosPorCliente,
    done: false,
    params
  };
}
