// Original synthetic QA world. It never communicates with a game server.
export const PROFILES = Object.freeze([
  { id: 'explorer', name: 'Explorador', description: 'Navegação e restrições de caminho', intervalMs: 60000 },
  { id: 'collector', name: 'Coletor', description: 'Coleta, energia e depósito', intervalMs: 60000 },
  { id: 'merchant', name: 'Comerciante', description: 'Compra, venda e saldo', intervalMs: 60000 }
]);

const LINKS = { base: ['field', 'market'], field: ['base'], market: ['base'] };
export function initialState() {
  return { online: false, zone: 'base', energy: 100, credits: 20, items: 0, stored: 0, visits: [], gathered: 0, trades: 0 };
}

export function applyAction(previous, action) {
  const state = structuredClone(previous);
  const reject = code => ({ accepted: false, code, state: structuredClone(previous) });
  const accept = () => ({ accepted: true, code: 'OK', state });
  if (action.type === 'connect') {
    if (state.online) return reject('ALREADY_CONNECTED');
    state.online = true;
    return accept();
  }
  if (!state.online) return reject('NOT_CONNECTED');
  switch (action.type) {
    case 'move':
      if (!LINKS[state.zone]?.includes(action.target)) return reject('INVALID_ROUTE');
      state.zone = action.target;
      if (!state.visits.includes(action.target)) state.visits.push(action.target);
      return accept();
    case 'gather':
      if (state.zone !== 'field') return reject('WRONG_ZONE');
      if (state.energy < 10) return reject('LOW_ENERGY');
      if (state.items >= 10) return reject('INVENTORY_FULL');
      state.energy -= 10; state.items += 1; state.gathered += 1;
      return accept();
    case 'deposit':
      if (state.zone !== 'base') return reject('WRONG_ZONE');
      if (!state.items) return reject('EMPTY_INVENTORY');
      state.stored += state.items; state.items = 0;
      return accept();
    case 'buy':
    case 'sell': {
      if (state.zone !== 'market') return reject('WRONG_ZONE');
      const qty = action.qty;
      if (!Number.isInteger(qty) || qty < 1 || qty > 20) return reject('INVALID_QUANTITY');
      if (action.type === 'buy') {
        if (state.credits < qty * 5) return reject('INSUFFICIENT_CREDITS');
        if (state.items + qty > 10) return reject('INVENTORY_FULL');
        state.credits -= qty * 5; state.items += qty;
      } else {
        if (state.items < qty) return reject('INSUFFICIENT_ITEMS');
        state.credits += qty * 3; state.items -= qty;
      }
      state.trades += 1;
      return accept();
    }
    case 'disconnect':
      state.online = false;
      return accept();
    default: return reject('UNKNOWN_ACTION');
  }
}
