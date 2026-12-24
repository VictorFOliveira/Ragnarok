// Goal-driven QA policies: actions are selected from the current observation,
// not entered into production accounts or sent to a real game.
const action = (type, extra = {}, expectedCode = 'OK') => ({ action: { type, ...extra }, expectedCode });
const attempted = (h, code) => h.some(x => x.code === code);
const completed = h => h.some(x => x.action.type === 'disconnect' && x.accepted);

export function choose(profile, s, history) {
  if (completed(history)) return null;
  if (!s.online) return action('connect');
  const go = target => action('move', { target });
  if (profile === 'explorer') {
    if (!s.visits.includes('field')) return s.zone === 'base' ? go('field') : go('base');
    if (s.zone === 'field' && !attempted(history, 'INVALID_ROUTE')) return action('move', { target: 'market' }, 'INVALID_ROUTE');
    if (!s.visits.includes('market')) return s.zone === 'base' ? go('market') : go('base');
    if (s.zone !== 'base') return go('base');
  } else if (profile === 'collector') {
    if (s.gathered < 2) {
      if (s.zone !== 'field') return go('field');
      return action('gather');
    }
    if (!attempted(history, 'WRONG_ZONE') && s.zone === 'field') return action('deposit', {}, 'WRONG_ZONE');
    if (s.zone !== 'base') return go('base');
    if (s.items) return action('deposit');
  } else if (profile === 'merchant') {
    if (s.trades < 2) {
      if (s.zone !== 'market') return go('market');
      if (!attempted(history, 'INSUFFICIENT_CREDITS')) return action('buy', { qty: 20 }, 'INSUFFICIENT_CREDITS');
      if (!s.trades) return action('buy', { qty: 2 });
      return action('sell', { qty: 1 });
    }
    if (s.zone !== 'base') return go('base');
  } else {
    throw new Error('Perfil desconhecido');
  }
  return action('disconnect');
}

function equal(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function requireCheck(condition, message) { if (!condition) throw new Error(message); }

export function checkStep(before, choice, result) {
  const a = choice.action;
  const after = result.state;
  requireCheck(result.code === choice.expectedCode, `Esperava ${choice.expectedCode}, recebeu ${result.code}`);
  requireCheck(result.accepted === (choice.expectedCode === 'OK'), 'Aceitação inconsistente');
  requireCheck(after && ['base', 'field', 'market'].includes(after.zone), 'Zona inválida');
  requireCheck([after.energy, after.credits, after.items, after.stored].every(x => Number.isInteger(x) && x >= 0), 'Economia ou recursos negativos');
  requireCheck(after.energy <= 100 && after.items <= 10, 'Limite de recursos violado');
  if (!result.accepted) {
    requireCheck(equal(before, after), 'Ação rejeitada modificou o estado');
  } else {
    switch (a.type) {
      case 'connect': requireCheck(after.online === true, 'Sessão não iniciada'); break;
      case 'disconnect': requireCheck(after.online === false, 'Sessão não encerrada'); break;
      case 'move': requireCheck(after.zone === a.target, 'Destino incorreto'); break;
      case 'gather': requireCheck(after.energy === before.energy - 10 && after.items === before.items + 1 && after.gathered === before.gathered + 1, 'Coleta inconsistente'); break;
      case 'deposit': requireCheck(after.items === 0 && after.stored === before.stored + before.items, 'Depósito inconsistente'); break;
      case 'buy': requireCheck(after.credits === before.credits - a.qty * 5 && after.items === before.items + a.qty, 'Compra inconsistente'); break;
      case 'sell': requireCheck(after.credits === before.credits + a.qty * 3 && after.items === before.items - a.qty, 'Venda inconsistente'); break;
      default: throw new Error('Ação não reconhecida na asserção');
    }
  }
}

export function checkGoal(profile, state, history) {
  requireCheck(!state.online && state.zone === 'base', 'Agente não concluiu a sessão na base');
  if (profile === 'explorer') requireCheck(state.visits.includes('field') && state.visits.includes('market') && attempted(history, 'INVALID_ROUTE'), 'Exploração incompleta');
  if (profile === 'collector') requireCheck(state.stored === 2 && state.items === 0 && state.gathered === 2 && state.energy === 80 && attempted(history, 'WRONG_ZONE'), 'Coleta ou depósito incompletos');
  if (profile === 'merchant') requireCheck(state.trades === 2 && state.credits === 13 && state.items === 1 && attempted(history, 'INSUFFICIENT_CREDITS'), 'Comércio incompleto');
}
