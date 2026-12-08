// True for measure_* and meter_* capabilities, including sub-capabilities
// such as "meter_power.daily" or "measure_power.grid_active_power".
function escapeVarHTML(text) {
    return String(text === undefined || text === null ? '' : text)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function isMeasureCapability(cap) {
    return typeof cap === 'string' && (cap.indexOf('measure_') === 0 || cap.indexOf('meter_') === 0);
}

// Cameras and doorbells with a picture or video can be placed as a camera
// marker (tap shows the picture). Many have no capabilities at all.
function isCameraDevice(device) {
    const cls = device.virtualClass || device.class;
    if (cls !== 'camera' && cls !== 'doorbell') return false;
    const hasImage = (device.images || []).some(i => i && i.imageObj && i.imageObj.url);
    const videos = Array.isArray(device.video) ? device.video : (Array.isArray(device.videos) ? device.videos : []);
    return hasImage || videos.length > 0;
}

const deviceManager = {
    Homey: null,
    currentFloorId: null,
    supportedCapabilities: ['onoff', 'dim', 'alarm_motion', 'alarm_contact', 'alarm_smoke', 'alarm_co', 'alarm_water', 'alarm_heat', 'alarm_tamper', 'alarm_presence', 'alarm_intrusion', 'alarm_generic', 'measure_temperature', 'measure_humidity', 'locked', 'windowcoverings_set', 'speaker_playing', 'target_temperature', 'homealarm_state', 'ajax_security_mode', 'ajax_hub_chime_enabled', 'ajax_chime_status', 'washer_status', 'dryer_status', 'mower_status'],
    devices: [], // Cache for devices
    variables: [], // Homey Logic variables, placeable like devices
    variablesError: null,

    async initialize() {
        try {
            // Fetch devices once and cache them
            const devicesObj = await this.Homey.api('GET', '/devices');
            this.devices = Object.values(devicesObj).sort((a, b) => {
                // Sort by device name only
                const nameA = (a.name || '').toLowerCase();
                const nameB = (b.name || '').toLowerCase();
                return nameA.localeCompare(nameB);
            });
        } catch (err) {
            window.logError('Failed to initialize device manager:', err);
        }
        try {
            this.variables = await this.Homey.api('GET', '/variables');
        } catch (err) {
            this.variablesError = err.message || String(err);
            window.logError('Failed to load Homey variables:', err);
        }
    },

    // Logic variables matching the search, as a section below the devices.
    variablesSectionHTML(searchTerm) {
        if (this.variablesError) {
            return `<div class="variables-section"><div class="variables-head">Homey variables</div>
                <div class="error-state">Could not load variables: ${escapeVarHTML(this.variablesError)}</div></div>`;
        }
        const term = (searchTerm || '').toLowerCase();
        const list = (this.variables || []).filter(v => !term || (v.name || '').toLowerCase().includes(term));
        if (!list.length) return '';
        const typeName = { boolean: 'Yes/No', number: 'Number', string: 'Text' };
        return `<div class="variables-section"><div class="variables-head">Homey variables</div>${list.map(v => {
            const added = this.isVariableAdded(v.id);
            return `<div class="device-item variable-item">
                <div class="device-header">
                    <div class="device-icon"><span class="material-symbols-outlined">data_object</span></div>
                    <div class="device-name">${escapeVarHTML(v.name)}</div>
                </div>
                <div class="capabilities-section"><div class="capability-row">
                    <span class="capability-name">Variable (${typeName[v.type] || v.type})</span>
                    <button class="add-variable-btn ${added ? 'added' : ''}" data-variable-id="${escapeVarHTML(v.id)}" ${added ? 'disabled' : ''}>${added ? 'Added' : 'Add'}</button>
                </div></div>
            </div>`;
        }).join('')}</div>`;
    },

    isVariableAdded(variableId) {
        const floor = floorManager.floors.find(f => f.id === this.currentFloorId);
        return !!(floor && floor.devices && floor.devices.some(d => d.id === `var-${variableId}`));
    },

    setupVariableButtonHandlers() {
        document.querySelectorAll('.add-variable-btn').forEach(button => {
            if (button.disabled) return;
            button.addEventListener('click', async (e) => {
                e.stopPropagation();
                const variable = (this.variables || []).find(v => v.id === button.dataset.variableId);
                if (!variable) return;
                button.disabled = true;
                button.textContent = 'Adding...';
                try {
                    await this.addVariableToFloor(variable);
                    button.textContent = 'Added';
                    button.classList.add('added');
                } catch (err) {
                    window.logError('Failed to add variable:', err);
                    this.Homey.alert(err.message || 'Failed to add variable');
                    button.disabled = false;
                    button.textContent = 'Add';
                }
            });
        });
    },

    async addVariableToFloor(variable) {
        const floor = floorManager.floors.find(f => f.id === this.currentFloorId);
        if (!floor) throw new Error('Current floor not found');
        floor.devices.push({
            id: `var-${variable.id}`,
            homeyId: `var:${variable.id}`,
            name: variable.name,
            capability: 'variable',
            variableId: variable.id,
            variableType: variable.type,
            position: { x: 50, y: 50 },
            rules: [],
            iconOverride: null
        });
        await this.Homey.set('floors', floorManager.floors);
        floorManager.renderDevicesList(floor.devices);
        floorManager.renderFloorPlanDevices(floor);
    },

    setupDeviceDialog() {
        const addDeviceBtn = document.getElementById('addDevice');
        const deviceDialog = document.getElementById('deviceDialog');
        const closeButton = deviceDialog.querySelector('.modal-close-button');
        const cancelButton = document.getElementById('cancelDeviceDialog');
        const searchInput = document.getElementById('deviceSearch');
        const searchResults = document.getElementById('searchResults');

        // Initialize search input
        if (searchInput) {
            searchInput.addEventListener('input', debounce(async (e) => {
                const searchTerm = e.target.value.toLowerCase();

                try {
                    // Clear previous results
                    searchResults.innerHTML = '';

                    // Show all devices when search is empty
                    if (searchTerm.length === 0) {
                        // Show all devices when no search term is entered
                        this.updateSearchResults('', this.devices);
                        return;
                    }

                    // Show loading state
                    searchResults.innerHTML = '<div class="loading-state">Searching...</div>';

                    // Filter cached devices
                    const filteredDevices = this.devices.filter(device => {
                        const deviceName = (device.name || '').toLowerCase();
                        return deviceName.includes(searchTerm);
                    });

                    this.updateSearchResults(searchTerm, filteredDevices);

                } catch (err) {
                    window.logError('Search error:', err);
                    searchResults.innerHTML = '<div class="error-state">Error searching devices: ' + err.message + '</div>';
                }
            }, 300));
        }

        // Setup dialog open/close
        if (addDeviceBtn) {
            addDeviceBtn.addEventListener('click', () => {
                deviceDialog.style.display = 'flex';
                if (searchInput) {
                    searchInput.value = '';
                    // Show all devices initially
                    this.updateSearchResults('', this.devices);
                }
            });
        }

        if (closeButton) {
            closeButton.addEventListener('click', () => {
                deviceDialog.style.display = 'none';
            });
        }

        if (cancelButton) {
            cancelButton.addEventListener('click', () => {
                deviceDialog.style.display = 'none';
            });
        }
    },

    updateSearchResults(searchTerm, filteredDevices) {
        const resultsContainer = document.getElementById('searchResults');
        
        // Sort devices alphabetically to make finding easier
        const sortedDevices = [...filteredDevices].sort((a, b) => {
            const nameA = (a.name || '').toLowerCase();
            const nameB = (b.name || '').toLowerCase();
            return nameA.localeCompare(nameB);
        });

        const html = sortedDevices.map(device => {
            const deviceCapabilities = device.capabilities || [];
            
            // Filter supported capabilities with special handling for dim/onoff.
            // Any measure_* or alarm_* capability is supported generically, in
            // addition to the fixed whitelist (onoff, dim, locks, covers, etc.)
            let supported = deviceCapabilities.filter(cap =>
                this.supportedCapabilities.includes(cap) ||
                isMeasureCapability(cap) ||
                cap.indexOf('alarm_') === 0
            );
            
            // If device has both 'dim' and 'onoff', hide the 'onoff' capability
            // since 'dim' already includes 'onoff' functionality
            if (supported.includes('dim') && supported.includes('onoff')) {
                supported = supported.filter(cap => cap !== 'onoff');
            }
            
            // Special handling for temperature and humidity
            const hasTemperature = supported.includes('measure_temperature');
            const hasHumidity = supported.includes('measure_humidity');
            
            // If device has both temperature and humidity, offer the combined option
            // first, followed by temperature-only and humidity-only entries
            let displayCapabilities = [...supported];
            
            if (hasTemperature && hasHumidity) {
                displayCapabilities = displayCapabilities.filter(cap => 
                    cap !== 'measure_temperature' && cap !== 'measure_humidity'
                );
                displayCapabilities.push('measure_combined', 'measure_temperature', 'measure_humidity');
            }

            if (isCameraDevice(device)) displayCapabilities.unshift('camera');
            
            // Get unsupported capabilities
            const unsupported = deviceCapabilities.filter(cap =>
                !this.supportedCapabilities.includes(cap) &&
                !isMeasureCapability(cap) &&
                cap.indexOf('alarm_') !== 0
            );

            // Skip devices with no capabilities at all
            if (deviceCapabilities.length === 0 && !isCameraDevice(device)) return '';
            
            // Don't skip devices with no supported capabilities
            // if (supported.length === 0) return '';

            // Get icon source - we don't have base64 yet at this stage
            let iconSrc = device.iconObj ? device.iconObj.url : '';

            // Check if there's an iconOverride property and it's not null
            if (device.hasOwnProperty('iconOverride') && device.iconOverride) {
                // Use our API endpoint instead of direct URL
                iconSrc = `https://my.homey.app/img/devices/${device.iconOverride}.svg`;
            }

            const deviceInfo = document.createElement('div');
            deviceInfo.className = 'device-item';
            
            // Create unique ID for this device's unsupported section
            const unsupportedSectionId = `unsupported-${device.id}`;

            // Show device zone when showing all devices (no search term)
            const zoneInfo = device.zone && !searchTerm ? 
                `<div class="device-zone">${device.zone.name || ''}</div>` : '';

            deviceInfo.innerHTML = `
                <div class="device-header">
                    <div class="device-icon">
                        <img src="${iconSrc}" alt="${device.name}" onerror="this.style.display='none'">
                    </div>
                    <div class="device-name">${device.name}</div>
                    ${zoneInfo}
                </div>
                <div class="capabilities-section">
                    ${displayCapabilities.map(capability => {
                const displayName = this.getCapabilityDisplayName(capability);
                
                // For the combined capability, we need special handling for the isAdded check
                const isAdded = capability === 'measure_combined' ?
                    this.isDeviceCapabilityAdded(device.id, 'measure_combined') :
                    this.isDeviceCapabilityAdded(device.id, capability);
                
                return `
                            <div class="capability-row">
                                <span class="capability-name">${displayName}</span>
                                <button class="add-capability-btn ${isAdded ? 'added' : ''}" 
                                        data-device-id="${device.id}" 
                                        data-capability="${capability}"
                                        ${isAdded ? 'disabled' : ''}>
                                    ${isAdded ? 'Added' : 'Add'}
                                </button>
                            </div>`;
            }).join('')}
                    ${unsupported.length > 0 ? 
                    `<div class="show-unsupported">
                        <button class="toggle-unsupported-btn" data-target="${unsupportedSectionId}">
                            Show all capabilities (${unsupported.length})
                        </button>
                    </div>
                    <div id="${unsupportedSectionId}" class="unsupported-section" style="display: none;">
                        ${unsupported.map(capability => {
                            return `
                                <div class="capability-row unsupported">
                                    <span class="capability-name">${capability}</span>
                                    <span class="unsupported-badge">Unsupported</span>
                                </div>`;
                        }).join('')}
                    </div>` : ''}
                </div>
            `;

            deviceInfo.addEventListener('click', async (e) => {
                // Skip if clicking on a toggle button or inside unsupported section
                if (e.target.classList.contains('toggle-unsupported-btn') || 
                    e.target.closest('.unsupported-section')) {
                    return;
                }
                
                const deviceId = device.id;
                const capability = displayCapabilities[0]; // Assuming the first supported capability is selected

                try {
                    // Disable button and show loading state
                    const addButton = document.querySelector(`.add-capability-btn[data-device-id="${deviceId}"][data-capability="${capability}"]`);
                    if (addButton) {
                        addButton.textContent = 'Adding...';
                        addButton.disabled = true;
                    }

                    await this.addDeviceToFloor(device, capability);

                    // Update button state
                    if (addButton) {
                        addButton.textContent = 'Added';
                        addButton.classList.add('added');
                    }

                } catch (err) {
                    window.logError('Failed to add device:', err);
                    this.Homey.alert(err.message || 'Failed to add device');

                    // Reset button state on error
                    if (addButton) {
                        addButton.disabled = false;
                        addButton.textContent = 'Add';
                    }
                }
            });

            return deviceInfo.outerHTML;
        }).join('');

        const variablesHTML = this.variablesSectionHTML(searchTerm);

        // If no supported devices or variables found after filtering
        if (!html.trim() && !variablesHTML) {
            resultsContainer.innerHTML = '<div class="no-results">No supported devices or variables found</div>';
            return;
        }

        resultsContainer.innerHTML = html + variablesHTML;
        this.setupCapabilityButtonHandlers(filteredDevices);
        this.setupUnsupportedToggles();
        this.setupVariableButtonHandlers();
    },

    getCapabilityDisplayName(capabilityId) {
        const displayNames = {
            'camera': 'Camera (Picture)',
            'dim': 'Dim (with On/Off)',
            'onoff': 'On/Off',
            'alarm_contact': 'Sensor (Contact)',
            'alarm_motion': 'Sensor (Motion)',
            'alarm_smoke': 'Sensor (Smoke)',
            'alarm_co': 'Sensor (CO)',
            'alarm_water': 'Sensor (Water)',
            'alarm_heat': 'Sensor (Heat)',
            'alarm_tamper': 'Sensor (Tamper)',
            'alarm_presence': 'Sensor (Presence)',
            'alarm_intrusion': 'Sensor (Intrusion)',
            'alarm_generic': 'Sensor (Generic Alarm)',
            'measure_temperature': 'Temperature',
            'measure_humidity': 'Humidity',
            'measure_combined': 'Temperature & Humidity',
            'locked': 'Lock (Locked/Unlocked)',
            'windowcoverings_set': 'Cover (Position)',
            'speaker_playing': 'Speaker (Play/Volume)',
            'target_temperature': 'Thermostat (Setpoint)',
            'homealarm_state': 'Alarm (Scharf/Unscharf)',
            'ajax_security_mode': 'Ajax Sicherheitsmodus',
            'ajax_hub_chime_enabled': 'Ajax Türgong (Ein/Aus)',
            'ajax_chime_status': 'Ajax Türgong-Status',
            'washer_status': 'Waschmaschine (Status)',
            'dryer_status': 'Trockner (Status)',
            'mower_status': 'Rasenmäher (Status/Steuerung)'
        };
        if (displayNames[capabilityId]) {
            return displayNames[capabilityId];
        }

        // Generic fallback for any other measure_* capability Homey exposes
        // (power, luminance, co2, pressure, wind, rain, pm25, ...) so new
        // sensor types work without needing an explicit entry above.
        if (isMeasureCapability(capabilityId)) {
            return this.humanizeMeasureType(capabilityId);
        }

        // Same idea for alarm_* types not in the fixed list above (e.g. a
        // mold alarm from a community driver: "alarm_mold" -> "Sensor (Mold)")
        if (capabilityId.indexOf('alarm_') === 0) {
            const words = capabilityId.replace('alarm_', '').split('_');
            const humanized = words.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
            return `Sensor (${humanized})`;
        }

        return capabilityId;
    },

    // Turns e.g. "measure_co2" into "CO2", "measure_wind_strength" into
    // "Wind Strength". A small override list covers common abbreviations
    // that a naive capitalize-each-word pass would get wrong.
    humanizeMeasureType(capabilityId) {
        const overrides = {
            'measure_co2': 'CO2',
            'measure_co': 'CO',
            'measure_pm25': 'PM2.5',
            'measure_uv': 'UV Index',
            'measure_voc': 'VOC',
            'measure_ph': 'pH',
            'measure_rain': 'Rain',
            'meter_power': 'Energy (kWh)',
            'meter_gas': 'Gas (m³)',
            'meter_water': 'Water (m³)'
        };
        const humanize = (text) => text.split('_').filter(Boolean)
            .map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
            .replace(/\bPv(\d)\b/g, 'PV$1');

        // Sub-capabilities ("meter_power.daily") are shown as "<base> (<sub>)"
        const dot = capabilityId.indexOf('.');
        const base = dot === -1 ? capabilityId : capabilityId.slice(0, dot);
        const sub = dot === -1 ? '' : capabilityId.slice(dot + 1);

        const baseLabel = overrides[base] || humanize(base.replace(/^(measure|meter)_/, ''));
        return sub ? `${baseLabel} - ${humanize(sub)}` : baseLabel;
    },

    isDeviceCapabilityAdded(deviceId, capability) {
        const floor = floorManager.floors.find(f => f.id === this.currentFloorId);
        if (!floor || !floor.devices) return false;

        // For any alarm capability, check sensor-specific IDs
        if (capability.indexOf('alarm_') === 0) {
            return floor.devices.some(d => d.id === `${deviceId}-sensor-${capability}`);
        }

        // For combined temperature & humidity (must precede the generic check,
        // since 'measure_combined' also starts with 'measure_')
        if (capability === 'measure_combined') {
            return floor.devices.some(d => d.id === `${deviceId}-measure-combined`);
        }

        // For any other measure_* capability, check the generic measure ID
        if (isMeasureCapability(capability)) {
            return floor.devices.some(d => d.id === `${deviceId}-measure-${capability}`);
        }

        if (capability === 'camera') {
            return floor.devices.some(d => d.id === `${deviceId}-camera`);
        }

        // For onoff and dim, check the respective IDs
        if (capability === 'onoff') {
            // Check for both onoff and dim (since dim includes onoff)
            return floor.devices.some(d => 
                d.id === `${deviceId}-onoff` || d.id === `${deviceId}-dim`
            );
        }

        if (capability === 'dim') {
            return floor.devices.some(d => d.id === `${deviceId}-dim`);
        }

        // For locks
        if (capability === 'locked') {
            return floor.devices.some(d => d.id === `${deviceId}-lock`);
        }

        // For window coverings
        if (capability === 'windowcoverings_set') {
            return floor.devices.some(d => d.id === `${deviceId}-cover`);
        }

        // For speakers
        if (capability === 'speaker_playing') {
            return floor.devices.some(d => d.id === `${deviceId}-speaker`);
        }

        // For thermostats
        if (capability === 'target_temperature') {
            return floor.devices.some(d => d.id === `${deviceId}-thermostat`);
        }

        // For Ajax/alarm enum & toggle capabilities
        if (capability === 'homealarm_state') {
            return floor.devices.some(d => d.id === `${deviceId}-homealarm`);
        }
        if (capability === 'ajax_security_mode') {
            return floor.devices.some(d => d.id === `${deviceId}-ajaxsecurity`);
        }
        if (capability === 'ajax_hub_chime_enabled') {
            return floor.devices.some(d => d.id === `${deviceId}-ajaxchime`);
        }
        if (capability === 'ajax_chime_status') {
            return floor.devices.some(d => d.id === `${deviceId}-ajaxchimestatus`);
        }
        if (capability === 'washer_status') {
            return floor.devices.some(d => d.id === `${deviceId}-washer`);
        }
        if (capability === 'dryer_status') {
            return floor.devices.some(d => d.id === `${deviceId}-dryer`);
        }
        if (capability === 'mower_status') {
            return floor.devices.some(d => d.id === `${deviceId}-lawnmower`);
        }

        // For other capabilities
        return floor.devices.some(d => d.id === deviceId);
    },

    async addDeviceToFloor(device, capability) {
        const floor = floorManager.floors.find(f => f.id === this.currentFloorId);
        if (!floor) {
            throw new Error('Current floor not found');
        }

        // Determine device ID based on capability
        let deviceId;
        let deviceCapability = capability;

        if (capability === 'dim') {
            deviceId = `${device.id}-dim`;
        } else if (capability === 'camera') {
            deviceId = `${device.id}-camera`;
        } else if (capability === 'onoff') {
            deviceId = `${device.id}-onoff`;
        } else if (capability.indexOf('alarm_') === 0) {
            deviceId = `${device.id}-sensor-${capability}`;
            deviceCapability = 'sensor';
        } else if (capability === 'measure_combined') {
            deviceId = `${device.id}-measure-combined`;
            deviceCapability = 'measure';
        } else if (isMeasureCapability(capability)) {
            deviceId = `${device.id}-measure-${capability}`;
            deviceCapability = 'measure';
        } else if (capability === 'locked') {
            deviceId = `${device.id}-lock`;
            deviceCapability = 'lock';
        } else if (capability === 'windowcoverings_set') {
            deviceId = `${device.id}-cover`;
            deviceCapability = 'windowcovering';
        } else if (capability === 'speaker_playing') {
            deviceId = `${device.id}-speaker`;
            deviceCapability = 'speaker';
        } else if (capability === 'target_temperature') {
            deviceId = `${device.id}-thermostat`;
            deviceCapability = 'thermostat';
        } else if (capability === 'homealarm_state') {
            deviceId = `${device.id}-homealarm`;
            deviceCapability = 'homealarmstate';
        } else if (capability === 'ajax_security_mode') {
            deviceId = `${device.id}-ajaxsecurity`;
            deviceCapability = 'ajaxsecuritymode';
        } else if (capability === 'ajax_hub_chime_enabled') {
            deviceId = `${device.id}-ajaxchime`;
            deviceCapability = 'ajaxhubchime';
        } else if (capability === 'ajax_chime_status') {
            deviceId = `${device.id}-ajaxchimestatus`;
            deviceCapability = 'ajaxchimestatus';
        } else if (capability === 'washer_status') {
            deviceId = `${device.id}-washer`;
            deviceCapability = 'washer';
        } else if (capability === 'dryer_status') {
            deviceId = `${device.id}-dryer`;
            deviceCapability = 'dryer';
        } else if (capability === 'mower_status') {
            deviceId = `${device.id}-lawnmower`;
            deviceCapability = 'lawnmower';
        } else {
            deviceId = device.id;
        }

        // Create new device object with base structure
        const newDevice = {
            id: deviceId,
            homeyId: device.id,
            name: device.name,
            capability: deviceCapability,
            position: { x: 85, y: 85 },  // Center of the floor plan
            rules: [],
            iconOverride: device.hasOwnProperty('iconOverride') ? device.iconOverride : null  // Always copy the iconOverride property
        };

        // Add special type info for sensors and measures
        if (capability.indexOf('alarm_') === 0) {
            newDevice.sensorType = capability;
        } else if (capability === 'measure_combined') {
            // For combined capability, mark it as combined and store both types
            newDevice.measureType = 'combined';
            newDevice.measureTypes = ['measure_temperature', 'measure_humidity'];
        } else if (isMeasureCapability(capability)) {
            newDevice.measureType = capability;
        }

        // Process icon if available
        try {
            // Show loading state
            const addButton = document.querySelector(`.add-capability-btn[data-device-id="${device.id}"][data-capability="${capability}"]`);
            if (addButton) {
                addButton.textContent = 'Processing icon...';
            }

            // Check if there's an iconOverride property and it's not null
            if (device.hasOwnProperty('iconOverride') && device.iconOverride) {
                // Use our API endpoint to get the icon
                const response = await this.Homey.api('GET', '/icons/' + device.iconOverride);
                if (!response.dataUrl) {
                    throw new Error(`Failed to fetch icon: ${response.status}`);
                }

                const data = response;
                // The base64 data URL is returned directly from our API
                newDevice.iconObj = {
                    ...(device.iconObj || {}),
                    base64: data.dataUrl
                };
            } else if (device.iconObj && device.iconObj.url) {
                // For regular icons, use the existing method
                const iconBase64 = await this.fetchImageAsBase64(device.iconObj.url);
                newDevice.iconObj = {
                    ...device.iconObj,
                    base64: iconBase64
                };
            } else {
                // No icon available
                newDevice.iconObj = device.iconObj;
            }
        } catch (err) {
            console.error('Failed to process icon:', err);
            // Fall back to original iconObj if conversion fails
            newDevice.iconObj = device.iconObj;
        }

        // Add default color rule for onoff and dim capabilities
        if (capability === 'onoff' || capability === 'dim') {
            newDevice.rules.push({
                id: generateUUID(),
                name: 'On/Off - Color Switcher',
                type: 'onOffColor',
                config: {
                    // On state settings
                    showIconOn: true,
                    iconColorOn: '#ffeb3b',
                    showCloudOn: true,
                    cloudColorOn: '#ffeb3b',

                    // Off state settings
                    showIconOff: true,
                    iconColorOff: '#333332',
                    showCloudOff: true,
                    cloudColorOff: '#ffffff'
                }
            });
        }

        // Add default color rule for locks: green = locked, red = unlocked
        if (capability === 'locked') {
            newDevice.rules.push({
                id: generateUUID(),
                name: 'On/Off - Color Switcher',
                type: 'onOffColor',
                config: {
                    // Locked state settings
                    showIconOn: true,
                    iconColorOn: '#ffffff',
                    showCloudOn: true,
                    cloudColorOn: '#2ecc71',

                    // Unlocked state settings
                    showIconOff: true,
                    iconColorOff: '#ffffff',
                    showCloudOff: true,
                    cloudColorOff: '#e74c3c'
                }
            });
        }

        // Add default color rule for window coverings: blue = open, grey = closed
        if (capability === 'windowcoverings_set') {
            newDevice.rules.push({
                id: generateUUID(),
                name: 'On/Off - Color Switcher',
                type: 'onOffColor',
                config: {
                    // Open state settings (position > 0)
                    showIconOn: true,
                    iconColorOn: '#ffffff',
                    showCloudOn: true,
                    cloudColorOn: '#3498db',

                    // Closed state settings (position === 0)
                    showIconOff: true,
                    iconColorOff: '#333332',
                    showCloudOff: true,
                    cloudColorOff: '#dcdcdc'
                }
            });
            // Flow-trigger button in the long-press window, on by default so it
            // doesn't have to be re-added by hand (can be removed per device).
            newDevice.rules.push({
                id: generateUUID(),
                name: 'Flow Trigger',
                type: 'flowTrigger',
                config: {
                    buttonLabel: 'Run Flow'
                }
            });
        }

        // Add default color rule for speakers: purple = playing, neutral = paused
        if (capability === 'speaker_playing') {
            newDevice.rules.push({
                id: generateUUID(),
                name: 'On/Off - Color Switcher',
                type: 'onOffColor',
                config: {
                    // Playing state settings
                    showIconOn: true,
                    iconColorOn: '#ffffff',
                    showCloudOn: true,
                    cloudColorOn: '#8e44ad',

                    // Paused state settings
                    showIconOff: true,
                    iconColorOff: '#333332',
                    showCloudOff: false,
                    cloudColorOff: '#ffffff'
                }
            });
            // Flow-trigger button in the long-press window, on by default so it
            // doesn't have to be re-added by hand (can be removed per device).
            newDevice.rules.push({
                id: generateUUID(),
                name: 'Flow Trigger',
                type: 'flowTrigger',
                config: {
                    buttonLabel: 'Run Flow'
                }
            });
        }

        // Add default color rule for all alarm capabilities
        if (capability.indexOf('alarm_') === 0) {
            newDevice.rules.push({
                id: generateUUID(),
                name: 'Alarm - Color Switcher',
                type: 'alarmColor',
                config: {
                    // On state settings (Alarm Yes)
                    showIconOn: true,
                    iconColorOn: '#ff0000',
                    showCloudOn: true,
                    cloudColorOn: '#ff0000',

                    // Off state settings (Alarm No)
                    showIconOff: true,
                    iconColorOff: '#333332',
                    showCloudOff: false,
                    cloudColorOff: '#FFFFFF'
                }
            });
        }

        // For measure_temperature and measure_humidity capabilities
        if (capability === 'measure_temperature' || capability === 'measure_humidity' || capability === 'measure_combined') {
            // Add the Measure - Display Settings rule with correct defaults
            const displayRuleConfig = {
                // Default display behavior based on device capability:
                // - Temperature-only devices: Show temperature ON by default
                // - Humidity-only devices: Show humidity ON by default
                // - Combined devices: Show temperature ON, humidity OFF by default
                showTemperature: capability === 'measure_temperature' || capability === 'measure_combined',
                showHumidity: capability === 'measure_humidity' && capability !== 'measure_combined',
                
                // Default colors for text display
                temperatureColor: '#0000FF',
                humidityColor: '#0000FF'
            };
            
            newDevice.rules.push({
                id: generateUUID(),
                name: 'Measure - Display Settings',
                type: 'measureDisplay',
                config: displayRuleConfig
            });
            
            // Add All - Color Select rule with default settings off
            const colorRuleConfig = {
                showIcon: true,
                iconColor: '#333332', 
                showCloud: false,
                cloudColor: '#FFFFFF' 
            };
            
            newDevice.rules.push({
                id: generateUUID(),
                name: 'All - Color Select',
                type: 'allColor',
                config: colorRuleConfig
            });
        } else if (isMeasureCapability(capability)) {
            // Generic measure type: only one value to show, so no
            // measureDisplay toggle needed — just the same subtle default
            // icon styling used for temperature/humidity devices.
            newDevice.rules.push({
                id: generateUUID(),
                name: 'All - Color Select',
                type: 'allColor',
                config: {
                    showIcon: true,
                    iconColor: '#333332',
                    showCloud: false,
                    cloudColor: '#FFFFFF'
                }
            });
        }

        // Cameras: white icon on a blue glow, so they stand out on the plan
        if (capability === 'camera') {
            newDevice.rules.push({
                id: generateUUID(),
                name: 'All - Color Select',
                type: 'allColor',
                config: {
                    showIcon: true,
                    iconColor: '#ffffff',
                    showCloud: true,
                    cloudColor: '#2f80ed'
                }
            });
        }

        // For thermostats: same subtle default icon styling as generic
        // measure types (no on/off state to color against)
        if (capability === 'target_temperature') {
            newDevice.rules.push({
                id: generateUUID(),
                name: 'All - Color Select',
                type: 'allColor',
                config: {
                    showIcon: true,
                    iconColor: '#e67e22',
                    showCloud: false,
                    cloudColor: '#FFFFFF'
                }
            });
        }

        // Add new device to floor's devices array
        floor.devices.push(newDevice);

        try {
            // Save to Homey
            await this.Homey.set('floors', floorManager.floors);

            // Let floorManager handle UI updates with all devices
            floorManager.renderDevicesList(floor.devices);
            floorManager.renderFloorPlanDevices(floor);
        } catch (err) {
            window.logError('Failed to save device:', err);
            throw new Error('Failed to save device: ' + err.message);
        }
    },

    setupCapabilityButtonHandlers(filteredDevices) {
        document.querySelectorAll('.add-capability-btn').forEach(button => {
            if (!button.disabled) {
                button.addEventListener('click', async (e) => {
                    const deviceId = button.dataset.deviceId;
                    const capability = button.dataset.capability;
                    const device = filteredDevices.find(d => d.id === deviceId);

                    if (!device) {
                        window.logError('Device not found:', deviceId);
                        return;
                    }

                    try {
                        // Disable button and show loading state
                        button.disabled = true;
                        const originalText = button.textContent;
                        button.textContent = 'Adding...';

                        await this.addDeviceToFloor(device, capability);

                        // Update button state
                        button.textContent = 'Added';
                        button.classList.add('added');

                    } catch (err) {
                        window.logError('Failed to add device:', err);
                        this.Homey.alert(err.message || 'Failed to add device');

                        // Reset button state on error
                        button.disabled = false;
                        button.textContent = 'Add';
                    }
                });
            }
        });
    },

    // Helper function to fetch an image and convert it to base64
    async fetchImageAsBase64(url) {
        try {
            // Make sure URL is absolute
            if (url.startsWith('/')) {
                url = window.location.origin + url;
            }

            // Fetch the image
            const response = await fetch(url);
            if (!response.ok) {
                throw new Error(`Failed to fetch image: ${response.status}`);
            }

            // Get the blob
            const blob = await response.blob();

            // Convert to base64
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.onerror = reject;
                reader.readAsDataURL(blob);
            });
        } catch (err) {
            window.logError('Error converting image to base64:', err);
            throw err;
        }
    },

    setupUnsupportedToggles() {
        document.querySelectorAll('.toggle-unsupported-btn').forEach(button => {
            button.addEventListener('click', (e) => {
                e.stopPropagation(); // Prevent triggering parent click events
                const targetId = button.dataset.target;
                const targetSection = document.getElementById(targetId);
                
                if (targetSection) {
                    const isVisible = targetSection.style.display !== 'none';
                    targetSection.style.display = isVisible ? 'none' : 'block';
                    button.textContent = isVisible ? 
                        `Show all capabilities (${targetSection.querySelectorAll('.capability-row').length})` : 
                        'Hide additional capabilities';
                }
            });
        });
    }
};

// Export for global access
window.deviceManager = deviceManager; 