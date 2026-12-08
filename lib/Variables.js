'use strict';

// Homey Logic variables (boolean, number, string) placed on a floor plan.
// A placed variable is stored like a device with homeyId `var:<variableId>`
// and capability `variable`; values come from the Web API's logic manager.

const PREFIX = 'var:';

function isVariableId(id) {
  return typeof id === 'string' && id.indexOf(PREFIX) === 0;
}

function variableIdOf(id) {
  return isVariableId(id) ? id.slice(PREFIX.length) : id;
}

function shape(variable) {
  return { id: variable.id, name: variable.name, type: variable.type, value: variable.value };
}

async function listVariables(app) {
  const all = await app.api.logic.getVariables();
  return Object.values(all || {}).map(shape).sort((a, b) => a.name.localeCompare(b.name));
}

async function getVariable(app, id) {
  const variable = await app.api.logic.getVariable({ id: variableIdOf(id) });
  if (!variable) throw new Error(`Variable not found: ${id}`);
  return shape(variable);
}

// One shared listener on the logic manager; each subscriber gets the updates
// of its own variable. Returns an object with destroy(), like a capability
// instance, so SubscriptionManager can clean it up the same way.
const subscribers = new Map(); // variableId -> Set of callbacks
let connecting = null;

async function ensureConnected(app) {
  if (!connecting) {
    connecting = (async () => {
      await app.api.logic.connect();
      app.api.logic.on('variable.update', variable => {
        const set = variable && subscribers.get(variable.id);
        if (set) set.forEach(cb => cb(variable.value));
      });
    })();
    connecting.catch(() => { connecting = null; });
  }
  return connecting;
}

async function listen(app, id, callback) {
  const variableId = variableIdOf(id);
  await ensureConnected(app);
  if (!subscribers.has(variableId)) subscribers.set(variableId, new Set());
  subscribers.get(variableId).add(callback);
  return {
    destroy() {
      const set = subscribers.get(variableId);
      if (!set) return;
      set.delete(callback);
      if (!set.size) subscribers.delete(variableId);
    }
  };
}

module.exports = { PREFIX, isVariableId, variableIdOf, listVariables, getVariable, listen };
