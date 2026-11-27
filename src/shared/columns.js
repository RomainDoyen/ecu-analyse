/** Colonnes ECU Talk reconnues pour le GA14DE. L'unité est celle supposée par le cahier des charges. */
export const COLUMNS = [
  { name: 'Time', key: 'time', kind: 'time' },
  { name: 'Entry', key: 'entry', kind: 'index' },
  { name: 'RPM', key: 'rpm', kind: 'num', unit: 'tr/min', label: 'Régime', color: '#F97316' },
  { name: 'Speed kph', key: 'speed', kind: 'num', unit: 'km/h', label: 'Vitesse', color: '#38BDF8' },
  { name: 'Water Temp C', key: 'water', kind: 'num', unit: '°C', label: 'Eau', color: '#F43F5E' },
  { name: 'Distance KM', key: 'distance', kind: 'num', unit: 'km', label: 'Distance', color: '#94A3B8' },
  { name: 'Battery', key: 'battery', kind: 'num', unit: 'V', label: 'Tension', color: '#FACC15' },
  { name: 'Throttle', key: 'throttle', kind: 'num', unit: 'V', label: 'Papillon', color: '#FDE68A' },
  { name: 'Timing', key: 'timing', kind: 'num', unit: '°', label: 'Avance', color: '#C4B5FD' },
  { name: 'AAC', key: 'aac', kind: 'num', unit: '%', label: 'AAC', color: '#A8A29E' },
  { name: 'Injector', key: 'injector', kind: 'num', unit: 'ms', label: 'Injection', color: '#FB7185' },
  { name: 'Duty Cycle', key: 'duty', kind: 'num', unit: '%', label: 'Duty', color: '#FDBA74' },
  { name: 'O2 Sensor', key: 'o2', kind: 'num', unit: 'V', label: 'Sonde O2', color: '#10B981' },
  { name: 'Air Flow', key: 'air', kind: 'num', unit: 'V', label: 'Débitmètre', color: '#86EFAC' },
  { name: 'Econ L/100KM', key: 'econ', kind: 'num', unit: 'L/100 km', label: 'Conso inst.', color: '#67E8F9' },
  { name: 'Fuel Used L', key: 'fuel', kind: 'num', unit: 'L', label: 'Carburant', color: '#FCD34D' },
  { name: 'Trip L/100KM', key: 'trip', kind: 'num', unit: 'L/100 km', label: 'Conso trajet', color: '#7DD3FC' },
  { name: 'A/F Alpha', key: 'alpha', kind: 'num', unit: '%', label: 'A/F Alpha', color: '#22D3EE' },
  { name: 'Clsd Throttle', key: 'closedThrottle', kind: 'flag', label: 'Papillon fermé' },
  { name: 'Start Signal', key: 'start', kind: 'flag', label: 'Démarrage' },
  { name: 'P/N Posi SW', key: 'pn', kind: 'flag', label: 'P/N' },
  { name: 'PW/ST Signal', key: 'pwst', kind: 'flag', label: 'PW/ST' },
  { name: 'Air Cond Sig', key: 'acSig', kind: 'flag', label: 'Clim demande' },
  { name: 'Load Signal', key: 'load', kind: 'flag', label: 'Charge' },
  { name: 'Cooling Fan', key: 'fan', kind: 'flag', label: 'Ventilateur' },
  { name: 'Fuel Pump S/V', key: 'pump', kind: 'flag', label: 'Pompe' },
  { name: 'Air Cond RLY', key: 'acRly', kind: 'flag', label: 'Relais clim' },
  { name: 'EGRC Sol/V', key: 'egr', kind: 'flag', label: 'EGR' },
  { name: 'F/B O2 Lean', key: 'o2Lean', kind: 'flag', label: 'O2 pauvre' },
];

export const NUMERIC = COLUMNS.filter((c) => c.kind === 'num');
export const FLAGS = COLUMNS.filter((c) => c.kind === 'flag');
export const EXPECTED_HEADER = COLUMNS.map((c) => c.name);

export const DEFAULT_TRACES = ['rpm', 'speed', 'water', 'o2', 'battery'];
export const DEFAULT_FLAGS = ['closedThrottle', 'start', 'fan', 'egr', 'load'];
