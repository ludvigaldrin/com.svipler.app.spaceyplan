// Homey Logic variable (boolean, number or text) on the floor plan: an icon
// with the value in the same pill as measure readings (so the widget's
// "size of values" setting applies). Tap shows the variable's name for a few
// seconds. Placed variables have homeyId `var:<variableId>`.
const variableRenderer = {
    id: 'variable',

    icons: { boolean: 'toggle_on', number: 'pin', string: 'text_fields' },

    isSwedish() {
        return /^(sv|nb|no|da)/i.test(navigator.language || '');
    },

    format(value, type) {
        if (value === null || value === undefined || value === '') return '–';
        if (type === 'boolean' || typeof value === 'boolean') {
            const sv = this.isSwedish();
            return value ? (sv ? 'Ja' : 'Yes') : (sv ? 'Nej' : 'No');
        }
        if (type === 'number' || typeof value === 'number') {
            const n = Number(value);
            return Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: 2 }) : String(value);
        }
        const text = String(value).trim();
        return text.length > 24 ? text.slice(0, 23) + '…' : text;
    },

    createDeviceElement(device, position) {
        const deviceEl = document.createElement('div');
        deviceEl.className = 'variable-device';
        deviceEl.style.cssText = `
            position: absolute;
            left: 0;
            top: 0;
            width: 28px;
            height: 28px;
            z-index: 300;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            transition: opacity 0.3s ease;
            opacity: 0;
            background: rgba(255, 255, 255, 0.35);
            box-shadow: 0 0 8px 1px rgba(255, 255, 255, 0.45);
            pointer-events: none;
        `;
        deviceEl.setAttribute('data-x', position.x);
        deviceEl.setAttribute('data-y', position.y);
        deviceEl.setAttribute('data-name', device.name);
        deviceEl.setAttribute('data-variable-type', device.variableType || '');
        deviceEl.setAttribute('data-capability', this.id);

        const iconWrapper = document.createElement('div');
        iconWrapper.className = 'icon-wrapper';
        const icon = document.createElement('span');
        icon.className = 'material-symbols-outlined';
        icon.textContent = this.icons[device.variableType] || 'data_object';
        icon.style.cssText = 'font-size: 20px; color: #333332; pointer-events: auto; cursor: pointer; user-select: none; -webkit-user-select: none;';
        iconWrapper.appendChild(icon);
        deviceEl.appendChild(iconWrapper);

        const label = document.createElement('div');
        label.className = 'measure-value-label';
        label.textContent = '…';
        deviceEl.appendChild(label);

        if (!document.getElementById('measureValueLabelStyles') && !document.getElementById('variableLabelStyles')) {
            const styles = document.createElement('style');
            styles.id = 'variableLabelStyles';
            styles.textContent = `
                .variable-device .measure-value-label {
                    position: absolute; top: 28px; left: 50%; transform: translateX(-50%);
                    white-space: nowrap; pointer-events: none; z-index: 301;
                }
            `;
            document.head.appendChild(styles);
        }
        return deviceEl;
    },

    paint(deviceEl, value) {
        deviceEl.setAttribute('data-value', JSON.stringify(value));
        const label = deviceEl.querySelector('.measure-value-label');
        if (!label || deviceEl._showingName) return;
        label.textContent = this.format(value, deviceEl.getAttribute('data-variable-type'));
        label.title = deviceEl.getAttribute('data-name') || '';
    },

    async initializeState(deviceEl, deviceId, widgetId) {
        const variableId = String(deviceId).replace(/^var:/, '');
        try {
            const variable = await Homey.api('GET', `/variables/${encodeURIComponent(variableId)}`);
            if (variable && variable.type) deviceEl.setAttribute('data-variable-type', variable.type);
            this.paint(deviceEl, variable ? variable.value : null);
        } catch (error) {
            const label = deviceEl.querySelector('.measure-value-label');
            if (label) { label.textContent = '!'; label.title = 'Variable unavailable: ' + (error && error.message); }
            Homey.api('POST', '/error', { message: `Variable ${variableId} unavailable: ${error && error.message}` });
            return;
        }
        try {
            await Homey.api('POST', '/subscribeToDevices', {
                widgetId: widgetId,
                devices: [{ deviceId: deviceId, capability: 'variable' }]
            });
        } catch (error) {
            Homey.api('POST', '/error', { message: `Variable ${variableId} live updates unavailable: ${error && error.message}` });
        }
    },

    initializeInteractions(deviceEl) {
        const icon = deviceEl.querySelector('.material-symbols-outlined');
        if (!icon) return;
        let handledByTouch = false;
        const show = (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.showName(deviceEl);
        };
        icon.addEventListener('touchend', (e) => { handledByTouch = true; show(e); });
        icon.addEventListener('click', (e) => {
            if (handledByTouch) { handledByTouch = false; e.preventDefault(); return; }
            show(e);
        });
    },

    // Tap: the label shows "Name: value" for 3 s, then the value again.
    showName(deviceEl) {
        const label = deviceEl.querySelector('.measure-value-label');
        if (!label) return;
        let value = null;
        try { value = JSON.parse(deviceEl.getAttribute('data-value')); } catch (e) { /* not loaded yet */ }
        deviceEl._showingName = true;
        label.textContent = (deviceEl.getAttribute('data-name') || '') + ': ' + this.format(value, deviceEl.getAttribute('data-variable-type'));
        clearTimeout(deviceEl._nameTimer);
        deviceEl._nameTimer = setTimeout(() => {
            deviceEl._showingName = false;
            this.paint(deviceEl, value === null ? null : JSON.parse(deviceEl.getAttribute('data-value')));
        }, 3000);
    },

    handleDeviceUpdate(deviceEl, value, capability) {
        if (capability !== 'variable') return;
        this.paint(deviceEl, value);
    }
};

window.capabilityRenderers = window.capabilityRenderers || {};
window.capabilityRenderers.variable = variableRenderer;
