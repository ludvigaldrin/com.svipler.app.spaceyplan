'use strict';

// Data model for External Dashboards: dashboards -> pages -> blocks.
// Pure functions only (no homey access) so they can be tested in isolation.
// Floors stay the source of truth for floor plans; a `floorplan` block only
// points at a floor by id.

const BLOCK_TYPES = ['floorplan', 'buttons', 'room', 'devices', 'heading', 'spacer', 'link',
  'hero', 'weather', 'climate', 'lighting', 'music', 'quick', 'camera', 'transit', 'tabata'];
const STYLES = ['standard', 'evening'];
const LANGUAGES = ['auto', 'en', 'sv'];

// Default dashboard with one page per floor, each holding one floorplan block.
// Ids are derived from the floor id so repeated migrations give the same result.
function buildDefaultDashboards(floors) {
  if (!Array.isArray(floors) || floors.length === 0) return [];

  return [{
    id: 'default',
    name: 'Default',
    pages: floors.map(floor => ({
      id: `p_${floor.id}`,
      name: floor.name || 'Unnamed Floor',
      blocks: [{ id: `b_${floor.id}`, type: 'floorplan', floorId: floor.id }]
    }))
  }];
}

function assertString(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
}

function assertUniqueIds(items, label) {
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.id)) throw new Error(`Duplicate ${label} id: ${item.id}`);
    seen.add(item.id);
  }
}

// Throws on the first problem. Returns the input unchanged when valid.
function validateDashboards(dashboards) {
  if (!Array.isArray(dashboards)) throw new Error('dashboards must be an array');

  for (const dashboard of dashboards) {
    if (!dashboard || typeof dashboard !== 'object') throw new Error('Dashboard must be an object');
    assertString(dashboard.id, 'Dashboard id');
    assertString(dashboard.name, `Dashboard "${dashboard.id}" name`);
    if (!Array.isArray(dashboard.pages)) throw new Error(`Dashboard "${dashboard.id}" pages must be an array`);
    if (dashboard.style !== undefined && !STYLES.includes(dashboard.style)) {
      throw new Error(`Dashboard "${dashboard.id}" style must be one of ${STYLES.join(', ')}`);
    }
    if (dashboard.returnHomeSeconds !== undefined &&
      !(Number.isInteger(dashboard.returnHomeSeconds) && dashboard.returnHomeSeconds >= 0 && dashboard.returnHomeSeconds <= 3600)) {
      throw new Error(`Dashboard "${dashboard.id}" returnHomeSeconds must be a whole number from 0 to 3600`);
    }
    if (dashboard.planLabelSize !== undefined && !['normal', 'large', 'xlarge'].includes(dashboard.planLabelSize)) {
      throw new Error(`Dashboard "${dashboard.id}" planLabelSize must be normal, large or xlarge`);
    }
    if (dashboard.language !== undefined && !LANGUAGES.includes(dashboard.language)) {
      throw new Error(`Dashboard "${dashboard.id}" language must be one of ${LANGUAGES.join(', ')}`);
    }

    for (const page of dashboard.pages) {
      if (!page || typeof page !== 'object') throw new Error('Page must be an object');
      assertString(page.id, 'Page id');
      assertString(page.name, `Page "${page.id}" name`);
      if (!Array.isArray(page.blocks)) throw new Error(`Page "${page.id}" blocks must be an array`);

      for (const block of page.blocks) {
        if (!block || typeof block !== 'object') throw new Error('Block must be an object');
        assertString(block.id, 'Block id');
        if (!BLOCK_TYPES.includes(block.type)) {
          throw new Error(`Block "${block.id}" has unknown type "${block.type}"`);
        }
        for (const item of block.type === 'buttons' ? (block.items || []) : []) {
          if (item.kind === 'device' && item.action !== undefined && !['toggle', 'on', 'off'].includes(item.action)) {
            throw new Error(`Button "${item.id}" action must be toggle, on or off`);
          }
          if (item.flowId !== undefined && item.flowId !== null && typeof item.flowId !== 'string') {
            throw new Error(`Button "${item.id}" flowId must be a string`);
          }
          if (item.flowType !== undefined && !['flow', 'advanced'].includes(item.flowType)) {
            throw new Error(`Button "${item.id}" flowType must be flow or advanced`);
          }
          if (item.when !== undefined || item.alt !== undefined) {
            const { when, alt } = item;
            if (!when || typeof when !== 'object' || typeof when.variableId !== 'string' || !when.variableId) {
              throw new Error(`Button "${item.id}" needs a variable for its second state`);
            }
            if (!['is', 'not'].includes(when.op)) throw new Error(`Button "${item.id}" condition must be is or not`);
            if (typeof when.value !== 'string') throw new Error(`Button "${item.id}" condition value must be text`);
            if (!alt || typeof alt !== 'object' || typeof alt.id !== 'string' || !alt.id || alt.id === item.id) {
              throw new Error(`Button "${item.id}" second state needs its own id`);
            }
            if (alt.flowId !== undefined && alt.flowId !== null && typeof alt.flowId !== 'string') {
              throw new Error(`Button "${item.id}" second state flowId must be a string`);
            }
            if (alt.flowType !== undefined && !['flow', 'advanced'].includes(alt.flowType)) {
              throw new Error(`Button "${item.id}" second state flowType must be flow or advanced`);
            }
            if (alt.tone !== undefined && !['red', 'green', 'accent', 'plain'].includes(alt.tone)) {
              throw new Error(`Button "${item.id}" second state colour must be red, green, accent or plain`);
            }
          }
        }
        if (block.span !== undefined && !(Number.isInteger(block.span) && block.span >= 1 && block.span <= 12)) {
          throw new Error(`Block "${block.id}" span must be a whole number from 1 to 12`);
        }
        if (block.type === 'buttons' && block.columns !== undefined &&
          !(Number.isInteger(block.columns) && block.columns >= 1 && block.columns <= 8)) {
          throw new Error(`Block "${block.id}" buttons per row must be a whole number from 1 to 8`);
        }
        if (block.type === 'buttons' && block.buttonHeight !== undefined &&
          !['small', 'medium', 'large'].includes(block.buttonHeight)) {
          throw new Error(`Block "${block.id}" buttonHeight must be small, medium or large`);
        }
        if (block.type === 'hero' && block.layout !== undefined && block.layout !== 'background') {
          throw new Error(`Block "${block.id}" layout must be background or left out`);
        }
        if (block.type === 'hero' && block.place !== undefined && !['top', 'center', 'spread', 'end'].includes(block.place)) {
          throw new Error(`Block "${block.id}" place must be top, center, spread or end`);
        }
        if (block.type === 'quick' && block.columns !== undefined &&
          !(Number.isInteger(block.columns) && block.columns >= 1 && block.columns <= 8)) {
          throw new Error(`Block "${block.id}" buttons per row must be a whole number from 1 to 8`);
        }
        if (block.type === 'transit' && block.minMinutes !== undefined &&
          !(Number.isInteger(block.minMinutes) && block.minMinutes >= 1 && block.minMinutes <= 60)) {
          throw new Error(`Block "${block.id}" minMinutes must be a whole number from 1 to 60`);
        }
        if (block.type === 'transit' && block.count !== undefined &&
          !(Number.isInteger(block.count) && block.count >= 1 && block.count <= 10)) {
          throw new Error(`Block "${block.id}" count must be a whole number from 1 to 10`);
        }
        if (block.visibleOn !== undefined && !['all', 'small', 'large'].includes(block.visibleOn)) {
          throw new Error(`Block "${block.id}" visibleOn must be all, small or large`);
        }
      }
      assertUniqueIds(page.blocks, 'block');
    }
    assertUniqueIds(dashboard.pages, 'page');
  }
  assertUniqueIds(dashboards, 'dashboard');

  return dashboards;
}

module.exports = { BLOCK_TYPES, buildDefaultDashboards, validateDashboards };
